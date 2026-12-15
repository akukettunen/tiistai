import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MIGRATION_APPLIED,
  NO_CLAUDE,
  REPO_DEFAULTS,
  RUNNER_DEFAULTS,
  budgetSpent,
  DEPLOY_WATCHING,
  type ClaudeReport,
  type RunnerSettings,
  type TicketMessage,
} from "../../src/lib/claude";
import type { ClaudeResult, ParsedReport, RunClaude } from "./claude-cli";
import type { RunnerConfig } from "./config";
import type { Db, TicketContext, TicketRow } from "./db";
import {
  NOT_A_REPO,
  applyMigrationJob,
  buildJob,
  mergeJob,
  migrationLocks,
  previewJob,
  rejectJob,
  type JobDeps,
} from "./jobs";
import type { DeployWatch } from "./deploys";
import { Previews } from "./previews";
import { advanceMain, commitFile, git, lastSubject, makeRepoFolder, makeRepos } from "./test-repos";

const SELF = resolve(__dirname, "../..");
const SERVER = `node -e "require('http').createServer((q,s)=>s.end(String(process.env.SECRET))).listen(Number(process.argv[1]),'127.0.0.1')" {port}`;

// ---------------------------------------------------------------------------
// In-memory database
// ---------------------------------------------------------------------------

type Run = {
  id: string;
  ticket_id: string;
  kind: string;
  model: string;
  state: string;
  cost_usd: number;
  started_at: string;
  session_id?: string | null;
  error?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
};

function fakeDb(settings: () => RunnerSettings) {
  const tickets = new Map<string, TicketRow>();
  const messages: TicketMessage[] = [];
  const runs: Run[] = [];
  const uploads: string[] = [];
  let n = 0;

  function addTicket(id: string, number: number, title = "Lihavoi numero") {
    tickets.set(id, {
      ...NO_CLAUDE,
      id,
      number,
      title,
      project_id: "p1",
      description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Tee se." }] }] },
      checklist: [],
      feature_id: null,
      branch: null,
      claude_state: "running",
      claude_model: "claude-haiku-5-5",
      claude_cost_cap: 10,
      claude_session_id: null,
      claude_requested_at: null,
      claude_heartbeat_at: null,
    } as unknown as TicketRow);
  }

  const db: Db = {
    pendingRequests: async () => [],
    blockingParents: async () => [],
    claim: async () => true,
    async setTicket(id, patch) {
      Object.assign(tickets.get(id)!, patch);
    },
    async loadTicketContext(id): Promise<TicketContext> {
      const ticket = tickets.get(id)!;
      return {
        ticket: { ...ticket },
        key: `SUP-${ticket.number}`,
        project: { id: "p1", key: "SUP", name: "Superpörssi", description: "" },
        settings: settings(),
        feature: null,
        checklist: [],
        messages: messages.filter((m) => m.ticket_id === id),
        spent: budgetSpent(
          runs.filter((r) => r.ticket_id === id),
          messages.filter((m) => m.ticket_id === id),
        ),
        runCosts: runs
          .filter((r) => r.ticket_id === id)
          .map((r) => ({
            session_id: r.session_id ?? null,
            cost_usd: r.cost_usd,
            input_tokens: r.input_tokens ?? 0,
            output_tokens: r.output_tokens ?? 0,
            cache_read_tokens: r.cache_read_tokens ?? 0,
            cache_write_tokens: r.cache_write_tokens ?? 0,
          })),
        parents: [],
      };
    },
    async startRun(ticketId, kind, model) {
      const id = `run${++n}`;
      runs.push({ id, ticket_id: ticketId, kind, model, state: "running", cost_usd: 0, started_at: new Date(Date.now() + ++n).toISOString() });
      return id;
    },
    async finishRun(runId, patch) {
      Object.assign(runs.find((r) => r.id === runId)!, patch);
    },
    heartbeat: async () => {},
    async addMessage(ticketId, author, body, report) {
      messages.push({
        id: `m${++n}`,
        ticket_id: ticketId,
        author,
        body,
        report: report ?? null,
        created_at: new Date(Date.now() + n).toISOString(),
      });
    },
    async uploadImage(localPath) {
      uploads.push(localPath);
      return `owner/claude/${uploads.length}.png`;
    },
    async downloadImage(_path, dest) {
      writeFileSync(dest, "png");
    },
    staleTickets: async () => [],
    failOpenRuns: async () => {},
    ownerEmail: async () => "dev@example.com",
    clearPreviewPorts: async () => {},
    pendingQueries: async () => [],
    answerQuery: async () => {},
    deleteOldQueries: async () => {},
  };

  const developerSays = (ticketId: string, body: string) =>
    messages.push({ id: `m${++n}`, ticket_id: ticketId, author: "developer", body, report: null, created_at: new Date().toISOString() });

  return { db, tickets, messages, runs, uploads, addTicket, developerSays };
}

// ---------------------------------------------------------------------------
// Fake Claude: a queue of scripted turns
// ---------------------------------------------------------------------------

type Call = { cwd: string; args: string[]; prompt: string; env: Record<string, string> };
type Turn = (call: Call) => Partial<ClaudeResult> | void;

const REPORT: ParsedReport = {
  brief: "Tehty.",
  problems: [],
  how_to_test: ["Avaa kortti"],
  screenshots: [],
  question: null,
  destructive: [],
};

function fakeClaude() {
  const turns: Turn[] = [];
  const calls: Call[] = [];
  const claude: RunClaude = async (o) => {
    const call = { cwd: o.cwd, args: o.args, prompt: o.prompt, env: o.env };
    calls.push(call);
    const turn = turns.shift();
    const extra = turn?.(call) ?? {};
    return {
      ok: true,
      sessionId: "sess-1",
      report: REPORT,
      usage: { input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.5 },
      stop: "done",
      resetsAt: null,
      error: "",
      ...extra,
    } as ClaudeResult;
  };
  return { claude, calls, turns };
}

const commits = (files: Record<string, string>): Turn => (call) => {
  for (const [file, content] of Object.entries(files)) commitFile(call.cwd, file, content);
};

// ---------------------------------------------------------------------------

describe("jobs", () => {
  let repos: ReturnType<typeof makeRepos>;
  let home: string;
  let applyLog: string;
  let settings: RunnerSettings;
  let fake: ReturnType<typeof fakeDb>;
  let ai: ReturnType<typeof fakeClaude>;
  let deps: JobDeps;
  const signal = new AbortController().signal;

  beforeEach(() => {
    repos = makeRepos();
    home = mkdtempSync(join(repos.root, "home-"));
    applyLog = join(repos.root, "applied.log");
    writeFileSync(join(repos.source, ".env.local"), "PUBLIC=1\nSECRET=s3cret\n");
    settings = {
      ...RUNNER_DEFAULTS,
      local_folder: repos.source,
      check_commands: ["true"],
      preview_command: SERVER,
      preview_path: "/projects",
      migrations_folder: "supabase/migrations",
      migration_apply_command: `echo start {file} >> ${applyLog}; sleep 0.3; echo end {file} >> ${applyLog}`,
      secrets_file: ".env.local",
      secret_vars: ["SECRET"],
    };
    fake = fakeDb(() => settings);
    fake.addTicket("t1", 1);
    ai = fakeClaude();
    const cfg: RunnerConfig = {
      supabaseUrl: "x",
      secretKey: "x",
      ownerId: "o",
      home,
      runLimit: 6,
      previewLimit: 4,
      portRange: [3150, 3159],
    };
    deps = {
      db: fake.db,
      cfg,
      claude: ai.claude,
      previews: new Previews(cfg),
      now: () => new Date(2026, 11, 14, 10, 0),
      selfDir: SELF,
    };
  });
  afterEach(() => deps.previews.stopAll());

  const ticket = (id = "t1") => fake.tickets.get(id)!;
  const worktree = (n = 1) => join(home, "worktrees", "SUP", `SUP-${n}`);
  const lastReport = (id = "t1"): ClaudeReport =>
    fake.messages.filter((m) => m.ticket_id === id && m.report).at(-1)!.report!;

  it("first run ends in review with report, checks and preview port", async () => {
    ai.turns.push((call) => {
      commitFile(call.cwd, "src/card.ts", "bold");
      mkdirSync(join(call.cwd, ".claude-shots"), { recursive: true });
      writeFileSync(join(call.cwd, ".claude-shots", "card.png"), "png");
      return { report: { ...REPORT, screenshots: [{ file: ".claude-shots/card.png", caption: "Kortti" }] } };
    });
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("review");
    expect(ticket().branch).toBe("claude/SUP-1-lihavoi-numero");
    expect(ticket().claude_session_id).toBe("sess-1");
    const report = lastReport();
    expect(report.checks).toEqual([{ command: "true", ok: true, output_tail: "" }]);
    expect(report.screenshots).toEqual([{ path: "owner/claude/1.png", caption: "Kortti" }]);
    expect(report.preview_path).toBe("/projects");
    expect(report.migration_sql).toBeNull();
    expect(ticket().preview_port).toBeGreaterThanOrEqual(3150);
    expect(fake.runs[0]).toMatchObject({ kind: "build", state: "succeeded", cost_usd: 0.5 });
    // Budget passed to Claude is cap − spent.
    expect(ai.calls[0].args.join(" ")).toContain("--max-budget-usd 10.00");
    expect(ai.calls[0].prompt).toContain("SUP-1");
  });

  it("report with a question → needs_input/question, preview stopped", async () => {
    ai.turns.push(() => ({ report: { ...REPORT, question: "Kumpi väri?" } }));
    await buildJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "question", preview_port: null });
    expect(deps.previews.running()).toEqual([]);
  });

  it("new migration file → needs_input/migration with its SQL", async () => {
    ai.turns.push(commits({ "supabase/migrations/002_add.sql": "alter table a add column b int;\n" }));
    await buildJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "migration" });
    expect(lastReport().migration_sql).toContain("alter table a add column b int;");
    expect(lastReport().migration_sql).toContain("002_add.sql");
    expect(deps.previews.running()).toEqual([]);
  });

  it("skips the migration gate when the project has no migrations folder", async () => {
    settings.migrations_folder = "";
    ai.turns.push(commits({ "supabase/migrations/002_add.sql": "x" }));
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("review");
  });

  it("worktree env file has no secret vars; preview env has them", async () => {
    await buildJob(deps, "t1", signal);
    const envFile = readFileSync(join(worktree(), ".env.local"), "utf8");
    expect(envFile).toContain("PUBLIC");
    expect(envFile).not.toContain("SECRET");
    expect(ai.calls[0].env.SECRET).toBeUndefined();
    expect(JSON.stringify(ai.calls[0].env)).not.toContain("s3cret");
    const res = await fetch(`http://localhost:${ticket().preview_port}/`);
    expect(await res.text()).toBe("s3cret");
  });

  it("usage limit → queued with paused_until, run finished, not failed", async () => {
    const resetsAt = new Date(2026, 11, 14, 15, 45);
    ai.turns.push(() => ({ ok: false, stop: "usage_limit", resetsAt, report: null }));
    await buildJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "queued", claude_request: "run" });
    expect(ticket().claude_paused_until).toBe(resetsAt.toISOString());
    expect(fake.runs[0].state).not.toBe("running");
    expect(fake.runs[0].state).not.toBe("failed");
  });

  it("cancel → cancelled; a shutdown abort requeues instead", async () => {
    ai.turns.push(() => ({ ok: false, stop: "cancelled", report: null }));
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("cancelled");

    fake.addTicket("t2", 2, "Toinen");
    const shutdown = new AbortController();
    shutdown.abort("shutdown");
    ai.turns.push(() => ({ ok: false, stop: "cancelled", report: null }));
    await buildJob(deps, "t2", shutdown.signal);
    expect(ticket("t2")).toMatchObject({ claude_state: "queued", claude_request: "run" });
  });

  it("budget hit → failed 'Kustannusraja täyttyi', branch kept", async () => {
    ai.turns.push(() => ({ ok: false, stop: "budget", report: null, error: "Kustannusraja täyttyi" }));
    await buildJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "failed", claude_error: "Kustannusraja täyttyi" });
    expect(git(repos.source, "branch", "--list", "claude/SUP-1-lihavoi-numero")).not.toBe("");
    expect(fake.runs[0].state).toBe("failed");
  });

  it("after a rejection a new run gets the whole cost cap again", async () => {
    ai.turns.push(() => ({ usage: { input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 4 } }));
    await buildJob(deps, "t1", signal);
    await rejectJob(deps, "t1");
    await buildJob(deps, "t1", signal);
    expect(ai.calls[1].args.join(" ")).toContain("--max-budget-usd 10.00");
  });

  it("does not start Claude when the cap is already spent", async () => {
    ai.turns.push(() => ({ usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 10 } }));
    await buildJob(deps, "t1", signal);
    fake.developerSays("t1", "Lisää");
    await buildJob(deps, "t1", signal);
    expect(ai.calls).toHaveLength(1);
    expect(ticket()).toMatchObject({ claude_state: "failed", claude_error: "Kustannusraja täyttyi" });
  });

  it("reply resumes with the stored session id", async () => {
    await buildJob(deps, "t1", signal);
    fake.developerSays("t1", "Tee siitä punainen");
    // A resumed session reports its cumulative cost; the run records only its share.
    // Measured on the real CLI: modelUsage tokens and total_cost_usd both accumulate over a resumed session.
    ai.turns.push(() => ({ usage: { input_tokens: 25, output_tokens: 12, cache_read_tokens: 100, cache_write_tokens: 7, cost_usd: 1.25 } }));
    await buildJob(deps, "t1", signal);
    expect(fake.runs[1].cost_usd).toBeCloseTo(0.75);
    expect(fake.runs[1]).toMatchObject({ input_tokens: 15, output_tokens: 7, cache_read_tokens: 100, cache_write_tokens: 7 });
    expect(ai.calls[1].args.join(" ")).toContain("--resume sess-1");
    expect(ai.calls[1].prompt).toContain("Tee siitä punainen");
    expect(fake.runs[1].kind).toBe("followup");
    expect(ai.calls[1].args.join(" ")).toContain("--max-budget-usd 9.50");
  });

  it("applies only the ticket's own migration file", async () => {
    fake.addTicket("t2", 2, "Toinen");
    ai.turns.push(commits({ "supabase/migrations/002_one.sql": "one" }));
    await buildJob(deps, "t1", signal);
    ai.turns.push(commits({ "supabase/migrations/003_two.sql": "two" }));
    await buildJob(deps, "t2", signal);
    await applyMigrationJob(deps, "t1", signal);
    const log = readFileSync(applyLog, "utf8");
    expect(log).toContain(join(worktree(1), "supabase/migrations/002_one.sql"));
    expect(log).not.toContain("003_two.sql");
    expect(log).not.toContain("001_init.sql");
    expect(fake.messages.some((m) => m.ticket_id === "t1" && m.body === `${MIGRATION_APPLIED}supabase/migrations/002_one.sql`)).toBe(true);
  });

  it("serialises migration approvals per project", async () => {
    fake.addTicket("t2", 2, "Toinen");
    ai.turns.push(commits({ "supabase/migrations/002_one.sql": "one" }));
    await buildJob(deps, "t1", signal);
    ai.turns.push(commits({ "supabase/migrations/003_two.sql": "two" }));
    await buildJob(deps, "t2", signal);
    await Promise.all([applyMigrationJob(deps, "t1", signal), applyMigrationJob(deps, "t2", signal)]);
    const lines = readFileSync(applyLog, "utf8").trim().split("\n").map((l) => l.split(" ")[0]);
    expect(lines).toEqual(["start", "end", "start", "end"]);
    expect(migrationLocks.size).toBe(0);
  });

  it("after migration → follow-up run → review", async () => {
    ai.turns.push(commits({ "supabase/migrations/002_one.sql": "one" }));
    await buildJob(deps, "t1", signal);
    await applyMigrationJob(deps, "t1", signal);
    expect(ai.calls[1].prompt).toMatch(/migration .*applied/i);
    expect(ai.calls[1].args.join(" ")).toContain("--resume sess-1");
    expect(ticket().claude_state).toBe("review");
    expect(lastReport().migration_sql).toContain("one");
  });

  it("a failing apply command → needs_input/migration with the output", async () => {
    settings.migration_apply_command = "echo nope >&2; exit 1";
    ai.turns.push(commits({ "supabase/migrations/002_one.sql": "one" }));
    await buildJob(deps, "t1", signal);
    await applyMigrationJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "migration" });
    expect(fake.messages.at(-1)!.body).toContain("nope");
    expect(ai.calls).toHaveLength(1);
  });

  it("merge: rebases, rechecks, pushes, removes worktree, state merged", async () => {
    ai.turns.push(commits({ "src/card.ts": "bold" }));
    await buildJob(deps, "t1", signal);
    advanceMain(repos, "other.txt", "x"); // main moved on, no conflict
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "merged", preview_port: null });
    expect(git(repos.origin, "show", "main:src/card.ts")).toBe("bold");
    expect(git(repos.origin, "show", "main:other.txt")).toBe("x");
    expect(existsSync(worktree())).toBe(false);
    expect(git(repos.source, "branch", "--list", "claude/*")).toBe("");
    expect(fake.messages.at(-1)!.body).toMatch(/^Yhdistetty mainiin [0-9a-f]+/);
    // The developer's checkout is untouched.
    expect(git(repos.source, "branch", "--show-current")).toBe("my-work");
  });

  it("conflict → merge_conflict, nothing pushed", async () => {
    ai.turns.push(commits({ "README.md": "from claude\n" }));
    await buildJob(deps, "t1", signal);
    advanceMain(repos, "README.md", "from main\n");
    const before = git(repos.origin, "rev-parse", "main");
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "merge_conflict" });
    expect(git(repos.origin, "rev-parse", "main")).toBe(before);
    expect(fake.messages.at(-1)!.body).toContain("README.md");
    expect(existsSync(worktree())).toBe(true);
  });

  it("failing check → checks_failed, nothing pushed", async () => {
    ai.turns.push(commits({ "src/card.ts": "bold" }));
    await buildJob(deps, "t1", signal);
    settings.check_commands = ["echo broken; exit 1"];
    const before = git(repos.origin, "rev-parse", "main");
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "checks_failed" });
    expect(git(repos.origin, "rev-parse", "main")).toBe(before);
    expect(fake.messages.at(-1)!.body).toContain("broken");
  });

  it("reject removes worktree and branch, state cancelled", async () => {
    await buildJob(deps, "t1", signal);
    await rejectJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "cancelled", preview_port: null });
    expect(existsSync(worktree())).toBe(false);
    expect(git(repos.source, "branch", "--list", "claude/*")).toBe("");
    expect(deps.previews.running()).toEqual([]);
  });

  it("a repo with no GitHub connection (no origin) is told in plain words", async () => {
    spawnSync("git", ["remote", "remove", "origin"], { cwd: repos.source });
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("failed");
    expect(ticket().claude_error).toMatch(/^Repolla ei ole GitHub-yhteyttä \(originia\)/);
    expect(ai.calls).toHaveLength(0);
  });

  it("preview request restarts the preview for a ticket in review", async () => {
    await buildJob(deps, "t1", signal);
    deps.previews.stopAll();
    await fake.db.setTicket("t1", { preview_port: null });
    await previewJob(deps, "t1");
    expect(ticket().preview_port).not.toBeNull();
    expect(await (await fetch(`http://localhost:${ticket().preview_port}/`)).text()).toBe("s3cret");
  });
  it("Claude's git cannot push: the push URL points nowhere", async () => {
    ai.turns.push(commits({ "src/card.ts": "bold" }));
    await buildJob(deps, "t1", signal);
    const env = ai.calls[0].env;
    expect(env.GIT_CONFIG_KEY_0).toBe("remote.origin.pushurl");
    const push = spawnSync("git", ["push", "origin", "HEAD:refs/heads/main"], { cwd: worktree(), env: env as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(push.status).not.toBe(0);
    expect(git(repos.origin, "log", "-1", "--format=%s", "main")).toBe("supabase/migrations/001_init.sql");
  });

  it("reject clears the session and Claude's branch so a new run starts fresh", async () => {
    await buildJob(deps, "t1", signal);
    await rejectJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_session_id: null, branch: "" });
    await buildJob(deps, "t1", signal);
    expect(ai.calls[1].args).not.toContain("--resume");
    expect(ai.calls[1].prompt).toContain("# Ticket SUP-1");
  });

  it("a branch typed on the ticket is never used or deleted", async () => {
    git(repos.source, "branch", "feature/x", "main");
    await fake.db.setTicket("t1", { branch: "feature/x" });
    await buildJob(deps, "t1", signal);
    expect(git(worktree(), "branch", "--show-current")).toBe("claude/SUP-1-lihavoi-numero");
    expect(ticket().branch).toBe("feature/x");
    await rejectJob(deps, "t1");
    expect(git(repos.source, "branch", "--list", "feature/x")).not.toBe("");
    expect(ticket().branch).toBe("feature/x");
  });

  it("a cancel that lands before Claude starts stops the build", async () => {
    const cancel = new AbortController();
    cancel.abort("cancel");
    await buildJob(deps, "t1", cancel.signal);
    expect(ai.calls).toHaveLength(0);
    expect(ticket().claude_state).toBe("cancelled");
    expect(deps.previews.running()).toEqual([]);
  });

  it("a reply after a merge conflict tells Claude what failed", async () => {
    ai.turns.push(commits({ "README.md": "from claude\n" }));
    await buildJob(deps, "t1", signal);
    advanceMain(repos, "README.md", "from main\n");
    await mergeJob(deps, "t1");
    fake.developerSays("t1", "korjaa");
    await buildJob(deps, "t1", signal);
    expect(ai.calls[1].prompt).toContain("README.md");
    expect(ai.calls[1].prompt).toContain("korjaa");
    expect(ai.calls[1].prompt).toContain("origin/main");
    expect(ai.calls[1].prompt).not.toContain("<base>");
  });

  it("a push rejected because main moved reruns the checks before pushing", async () => {
    ai.turns.push(commits({ "src/card.ts": "bold" }));
    await buildJob(deps, "t1", signal);
    const marker = join(repos.root, "moved");
    const log = join(repos.root, "checks.log");
    const mover = join(repos.root, "mover");
    settings.check_commands = [
      `echo run >> ${log}; if [ ! -f ${marker} ]; then touch ${marker}; git clone -q ${repos.origin} ${mover} && git -C ${mover} -c user.name=t -c user.email=t@t commit -q --allow-empty -m moved && git -C ${mover} push -q ${repos.origin} HEAD:main; fi`,
    ];
    await mergeJob(deps, "t1");
    expect(ticket().claude_state).toBe("merged");
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["run", "run"]);
    expect(git(repos.origin, "log", "-1", "--format=%s", "main")).toBe("src/card.ts");
  });

  it("merges in one project run one at a time", async () => {
    fake.addTicket("t2", 2, "Toinen");
    ai.turns.push(commits({ "a.txt": "a" }));
    await buildJob(deps, "t1", signal);
    ai.turns.push(commits({ "b.txt": "b" }));
    await buildJob(deps, "t2", signal);
    const log = join(repos.root, "merge.log");
    settings.check_commands = [`echo start >> ${log}; sleep 0.3; echo end >> ${log}`];
    await Promise.all([mergeJob(deps, "t1"), mergeJob(deps, "t2")]);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["start", "end", "start", "end"]);
    expect(ticket("t1").claude_state).toBe("merged");
    expect(ticket("t2").claude_state).toBe("merged");
  });
});

describe("jobs in a folder of repos", () => {
  let product: ReturnType<typeof makeRepoFolder>;
  let home: string;
  let applyLog: string;
  let settings: RunnerSettings;
  let fake: ReturnType<typeof fakeDb>;
  let ai: ReturnType<typeof fakeClaude>;
  let deps: JobDeps;
  const signal = new AbortController().signal;

  beforeEach(() => {
    product = makeRepoFolder(["backend", "web", "app"]);
    home = mkdtempSync(join(product.root, "home-"));
    applyLog = join(product.root, "applied.log");
    settings = {
      ...RUNNER_DEFAULTS,
      local_folder: product.folder,
      repos: [
        {
          ...REPO_DEFAULTS,
          name: "web",
          check_commands: ["test -f README.md"],
          preview_command: SERVER,
          preview_path: "/cards",
        },
        {
          ...REPO_DEFAULTS,
          name: "backend",
          check_commands: ["true"],
          migrations_folder: "supabase/migrations",
          migration_apply_command: `echo {file} >> ${applyLog}`,
        },
        { ...REPO_DEFAULTS, name: "app", enabled: false },
      ],
    };
    fake = fakeDb(() => settings);
    fake.addTicket("t1", 3, "Mainokset pois");
    ai = fakeClaude();
    const cfg: RunnerConfig = {
      supabaseUrl: "x",
      secretKey: "x",
      ownerId: "o",
      home,
      runLimit: 6,
      previewLimit: 4,
      portRange: [3160, 3169],
    };
    deps = {
      db: fake.db,
      cfg,
      claude: ai.claude,
      previews: new Previews(cfg),
      now: () => new Date(2026, 11, 15, 10, 0),
      selfDir: SELF,
    };
  });
  afterEach(() => deps.previews.stopAll());

  const ticket = () => fake.tickets.get("t1")!;
  const ticketDir = () => join(home, "worktrees", "SUP", "SUP-3");
  const lastReport = (): ClaudeReport => fake.messages.filter((m) => m.report).at(-1)!.report!;
  const runnerSaid = () => fake.messages.filter((m) => m.author === "runner").map((m) => m.body);

  it("Claude works in one folder with a worktree of every enabled repo; the report covers the changed ones", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads");
    });
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("review");
    expect(ai.calls[0].cwd).toBe(ticketDir());
    for (const name of ["web", "backend"]) {
      expect(git(join(ticketDir(), name), "branch", "--show-current")).toBe("claude/SUP-3-mainokset-pois");
    }
    expect(existsSync(join(ticketDir(), "app"))).toBe(false);
    const report = lastReport();
    expect(report.changed_repos).toEqual([{ name: "web", base_branch: "main" }]);
    expect(report.checks).toEqual([{ repo: "web", command: "test -f README.md", ok: true, output_tail: "" }]);
    expect(report.preview_path).toBe("/cards");
    expect(ticket().preview_port).toBeGreaterThanOrEqual(3160);
    expect(ai.calls[0].prompt).toContain("backend/ (main)");
    expect(ai.calls[0].prompt).toContain("web/ (main)");
    expect(ai.calls[0].prompt).not.toContain("app/");
  });

  it("merge pushes every changed repo, the migrations repo first, and removes the ticket's folder", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    await mergeJob(deps, "t1");
    expect(ticket().claude_state).toBe("merged");
    expect(lastSubject(product.origins.web)).toBe("web: no ads");
    expect(lastSubject(product.origins.backend)).toBe("backend: ads off");
    expect(runnerSaid().at(-1)).toMatch(/^Yhdistetty: backend → main [0-9a-f]+, web → main [0-9a-f]+$/);
    expect(existsSync(ticketDir())).toBe(false);
    expect(git(join(product.folder, "web"), "branch", "--list", "claude/*")).toBe("");
  });

  it("after the merge the runner follows the deploy of each repo that has an Amplify app", async () => {
    const watched: DeployWatch[] = [];
    deps.deploys = { add: (w) => void watched.push(w) };
    settings.repos.find((r) => r.name === "web")!.deploy_watch = "d2z1";
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    await mergeJob(deps, "t1");
    expect(watched).toEqual([
      {
        ticketId: "t1",
        repo: "web",
        appId: "d2z1",
        branch: "main",
        sha: git(product.origins.web, "rev-parse", "--short", "main"),
        since: new Date(2026, 11, 15, 10, 0).toISOString(),
      },
    ]);
    expect(runnerSaid().at(-1)).toBe(`${DEPLOY_WATCHING}web → main (Amplify)`);
  });

  it("every changed app with a preview command gets its own preview", async () => {
    settings.repos.find((r) => r.name === "backend")!.preview_command = SERVER;
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    const ports = ticket().preview_ports as Record<string, number>;
    expect(Object.keys(ports).sort()).toEqual(["backend", "web"]);
    expect(ports.web).not.toBe(ports.backend);
    expect(ticket().preview_port).toBe(ports.web);
    for (const port of Object.values(ports)) expect((await fetch(`http://localhost:${port}/`)).ok).toBe(true);

    await deps.previews.stop("t1");
    await fake.db.setTicket("t1", { preview_port: null, preview_ports: {} });
    await previewJob(deps, "t1");
    expect(Object.keys(ticket().preview_ports as Record<string, number>).sort()).toEqual(["backend", "web"]);

    await rejectJob(deps, "t1");
    expect(ticket()).toMatchObject({ preview_port: null, preview_ports: {} });
  });

  it("a preview that is ready shows at once, without waiting for a slow one (a Nuxt build)", async () => {
    settings.repos.find((r) => r.name === "backend")!.preview_command = `sleep 4; ${SERVER}`;
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    await deps.previews.stop("t1");
    await fake.db.setTicket("t1", { preview_port: null, preview_ports: {} });

    const job = previewJob(deps, "t1");
    const ports = () => ticket().preview_ports as Record<string, number>;
    const until = Date.now() + 3000;
    while (!ports().web && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    expect(Object.keys(ports())).toEqual(["web"]);
    await job;
    expect(Object.keys(ports()).sort()).toEqual(["backend", "web"]);
  }, 30_000);

  it("the review's previews are started fresh after Claude's work (a built app shows the final code)", async () => {
    const out = join(home, "starts.txt");
    settings.repos.find((r) => r.name === "web")!.preview_command = `echo start >> ${out}; ${SERVER}`;
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
    });
    await buildJob(deps, "t1", signal);
    expect(readFileSync(out, "utf8").trim().split("\n")).toHaveLength(2);
    expect((await fetch(`http://localhost:${ticket().preview_port}/`)).ok).toBe(true);
  });

  it("a deploy branch origin does not have is named in plain words, with the branches it does have", async () => {
    settings.repos.find((r) => r.name === "web")!.base_branch = "newplan";
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("failed");
    expect(ticket().claude_error).toMatch(/^web: julkaisuhaaraa newplan ei ole originissa/);
    expect(ticket().claude_error).toContain("main");
    expect(ai.calls).toHaveLength(0);
  });

  it("asking for a preview when no repo has a preview command says so instead of doing nothing", async () => {
    for (const r of settings.repos) r.preview_command = "";
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
    });
    await buildJob(deps, "t1", signal);
    await previewJob(deps, "t1");
    expect(ticket().preview_port).toBeNull();
    expect(runnerSaid().at(-1)).toMatch(/esikatselukomento/i);
  });

  it("a failing check in one repo stops the merge before anything is pushed", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    settings.repos[0].check_commands = ["false"];
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "checks_failed" });
    expect(runnerSaid().at(-1)).toContain("web");
    expect(lastSubject(product.origins.web)).toBe("README.md");
    expect(lastSubject(product.origins.backend)).toBe("README.md");
  });

  it("a migration in one repo is approved and applied from that repo, recorded with the repo's name", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "backend"), "supabase/migrations/002_ads.sql", "alter table a add column ad bool;");
    });
    await buildJob(deps, "t1", signal);
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "migration" });
    expect(lastReport().migration_sql).toContain("-- backend/supabase/migrations/002_ads.sql");
    await applyMigrationJob(deps, "t1", signal);
    expect(readFileSync(applyLog, "utf8").trim()).toBe(join(ticketDir(), "backend", "supabase/migrations/002_ads.sql"));
    expect(runnerSaid()).toContain(`${MIGRATION_APPLIED}backend/supabase/migrations/002_ads.sql`);
    expect(ticket().claude_state).toBe("review");
  });

  it("reject removes every repo's worktree and branch", async () => {
    ai.turns.push((call) => commitFile(join(call.cwd, "web"), "a.txt", "a"));
    await buildJob(deps, "t1", signal);
    await rejectJob(deps, "t1");
    expect(ticket().claude_state).toBe("cancelled");
    expect(existsSync(ticketDir())).toBe(false);
    expect(git(join(product.folder, "backend"), "branch", "--list", "claude/*")).toBe("");
  });

  it("with no repo enabled, the run fails saying so", async () => {
    settings.repos = settings.repos.map((r) => ({ ...r, enabled: false }));
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("failed");
    expect(ticket().claude_error).toMatch(/Yhtään repoa/);
  });

  it("a single-repo folder that is not a git repo fails in words", async () => {
    settings = { ...RUNNER_DEFAULTS, local_folder: product.folder };
    await buildJob(deps, "t1", signal);
    expect(ticket().claude_state).toBe("failed");
    expect(ticket().claude_error).toBe(NOT_A_REPO);
  });

  it("a push refused for another reason than a moved branch stops at once and says what is already merged", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    const hookLog = join(product.root, "hook.log");
    const hook = join(product.origins.web, "hooks", "pre-receive");
    writeFileSync(hook, `#!/bin/sh\necho refused >> ${hookLog}\necho "protected branch" >&2\nexit 1\n`);
    chmodSync(hook, 0o755);
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "checks_failed" });
    const said = runnerSaid().at(-1)!;
    expect(said).toContain("Jo yhdistetty: backend → main");
    expect(said).toContain("web");
    expect(said).toContain("protected branch");
    expect(readFileSync(hookLog, "utf8").trim().split("\n")).toEqual(["refused"]);
  });

  it("a push that cannot even reach origin is found before anything is pushed", async () => {
    ai.turns.push((call) => {
      commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads");
      commitFile(join(call.cwd, "backend"), "src/ads.ts", "off", "backend: ads off");
    });
    await buildJob(deps, "t1", signal);
    git(join(ticketDir(), "web"), "config", "remote.origin.pushurl", join(product.root, "nowhere.git"));
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "checks_failed" });
    expect(runnerSaid().at(-1)).toContain("web");
    expect(lastSubject(product.origins.backend)).toBe("README.md");
  });

  it("files only install wrote do not make a repo changed", async () => {
    settings.repos[1].install_command = "echo lock > package-lock.json";
    ai.turns.push((call) => commitFile(join(call.cwd, "web"), "src/card.ts", "no ads"));
    await buildJob(deps, "t1", signal);
    expect(lastReport().changed_repos).toEqual([{ name: "web", base_branch: "main" }]);
    expect(git(join(ticketDir(), "backend"), "log", "-1", "--format=%s")).toBe("README.md");
  });

  it("a repo switched off after Claude changed it blocks the merge; reject still cleans it up", async () => {
    ai.turns.push((call) => commitFile(join(call.cwd, "web"), "src/card.ts", "no ads", "web: no ads"));
    await buildJob(deps, "t1", signal);
    settings.repos[0].enabled = false;
    await mergeJob(deps, "t1");
    expect(ticket()).toMatchObject({ claude_state: "needs_input", claude_input_kind: "checks_failed" });
    expect(runnerSaid().at(-1)).toContain("web");
    expect(lastSubject(product.origins.web)).toBe("README.md");
    await rejectJob(deps, "t1");
    expect(git(join(product.folder, "web"), "branch", "--list", "claude/*")).toBe("");
    expect(git(join(product.folder, "web"), "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("after a failed merge Claude is told which repo to fix and on which branch", async () => {
    settings.repos[1].base_branch = "main";
    ai.turns.push((call) => commitFile(join(call.cwd, "web"), "src/card.ts", "no ads"));
    await buildJob(deps, "t1", signal);
    settings.repos[0].check_commands = ["false"];
    await mergeJob(deps, "t1");
    fake.developerSays("t1", "korjaa");
    await buildJob(deps, "t1", signal);
    expect(ai.calls[1].prompt).toContain("web/");
    expect(ai.calls[1].prompt).toContain("cd into");
  });
});
