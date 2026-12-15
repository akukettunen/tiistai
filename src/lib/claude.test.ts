import { describe, expect, it } from "vitest";
import {
  previewStarting,
  REJECTED,
  REPO_DEFAULTS,
  RUNNER_DEFAULTS,
  budgetSpent,
  parentBlock,
  DEPLOY_WATCHING,
  DEPLOYED,
  DEPLOY_FAILED,
  runnerForSave,
  isMultiRepo,
  repoUnits,
  allowedRequests,
  branchName,
  docToMarkdown,
  mergeClaudeFields,
  parseRunnerSettings,
  runnerSettingsProblem,
  statusForClaudeState,
  usagePill,
  usageTotals,
  MIGRATION_APPLIED,
  appliedMigrations,
  latestReport,
  previewUrl,
  previewOpenUrl,
  type ClaudeReport,
  type TicketMessage,
} from "./claude";
import type { Ticket } from "./projects";

describe("previewStarting", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  const t = (o: Partial<Ticket>) => ({ claude_request: null, preview_requested_at: null, preview_ports: {}, ...o }) as Ticket;
  it("asked and not yet picked up by the runner", () => {
    expect(previewStarting(t({ claude_request: "preview" }), now)).toBe(true);
  });
  it("picked up, no preview up yet: still starting (a build takes minutes)", () => {
    expect(previewStarting(t({ preview_requested_at: "2026-12-15T09:56:00Z" }), now)).toBe(true);
  });
  it("one is up: not starting, its button shows", () => {
    expect(previewStarting(t({ preview_requested_at: "2026-12-15T09:56:00Z", preview_ports: { web: 3103 } }), now)).toBe(false);
  });
  it("an old request that never came up is not shown as starting forever", () => {
    expect(previewStarting(t({ preview_requested_at: "2026-12-15T09:40:00Z" }), now)).toBe(false);
  });
});

describe("safeNextPath", () => {
  it("keeps same-site paths and rejects the rest", async () => {
    const { safeNextPath } = await import("./claude");
    expect(safeNextPath("/projects?x=1")).toBe("/projects?x=1");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
  });
});

describe("claude states", () => {
  it("maps claude states to ticket statuses", () => {
    expect(statusForClaudeState("queued")).toBe("in_progress");
    expect(statusForClaudeState("running")).toBe("in_progress");
    for (const s of ["needs_input", "review", "merging", "failed"] as const)
      expect(statusForClaudeState(s)).toBe("in_review");
    expect(statusForClaudeState("merged")).toBe("done");
    expect(statusForClaudeState("cancelled")).toBeNull();
  });

  it("allows requests per state", () => {
    expect(allowedRequests({ claude_state: null, claude_input_kind: null })).toEqual(["run"]);
    expect(allowedRequests({ claude_state: "queued", claude_input_kind: null })).toEqual(["cancel"]);
    expect(allowedRequests({ claude_state: "running", claude_input_kind: null })).toEqual(["cancel"]);
    expect(allowedRequests({ claude_state: "review", claude_input_kind: null }).sort()).toEqual([
      "merge",
      "preview",
      "reject",
      "run",
    ]);
    expect(allowedRequests({ claude_state: "needs_input", claude_input_kind: "migration" }).sort()).toEqual([
      "apply_migration",
      "reject",
      "run",
    ]);
    expect(allowedRequests({ claude_state: "needs_input", claude_input_kind: "question" }).sort()).toEqual([
      "reject",
      "run",
    ]);
    expect(allowedRequests({ claude_state: "merging", claude_input_kind: null })).toEqual([]);
    expect(allowedRequests({ claude_state: "merged", claude_input_kind: null })).toEqual([]);
    expect(allowedRequests({ claude_state: "failed", claude_input_kind: null }).sort()).toEqual(["reject", "run"]);
    expect(allowedRequests({ claude_state: "cancelled", claude_input_kind: null })).toEqual(["run"]);
  });
});

describe("runner settings", () => {
  it("fills runner settings with defaults and survives junk", () => {
    expect(parseRunnerSettings(null)).toEqual(RUNNER_DEFAULTS);
    expect(parseRunnerSettings({ local_folder: "/x", default_cost_cap: "lots" }).default_cost_cap).toBe(10);
    expect(parseRunnerSettings({ local_folder: "/x", default_cost_cap: "lots" }).local_folder).toBe("/x");
    expect(RUNNER_DEFAULTS).toMatchObject({
      base_branch: "main",
      default_model: "claude-sonnet-5-5",
      default_cost_cap: 10,
      migrations_folder: "",
      preview_sign_in: "off",
      local_folder: "",
    });
  });
});

describe("budgetSpent", () => {
  const msg = (body: string, created_at: string, author: TicketMessage["author"] = "runner") =>
    ({ id: created_at, ticket_id: "t", author, body, report: null, created_at }) as TicketMessage;
  const runs = [
    { cost_usd: 1, started_at: "2026-12-15T09:00:00Z" },
    { cost_usd: 2, started_at: "2026-12-15T11:00:00Z" },
  ];

  it("counts every run when nothing was rejected", () => {
    expect(budgetSpent(runs, [msg("Yhdistetty mainiin abc", "2026-12-15T10:00:00Z")])).toBe(3);
  });

  it("counts only runs after the latest rejection", () => {
    expect(budgetSpent(runs, [msg(`${REJECTED}haara ja työkopio poistettu.`, "2026-12-15T10:00:00Z")])).toBe(2);
    expect(budgetSpent(runs, [msg(`${REJECTED}x`, "2026-12-15T12:00:00Z")])).toBe(0);
  });

  it("a developer message that looks like a rejection does not reset it", () => {
    expect(budgetSpent(runs, [msg(`${REJECTED}x`, "2026-12-15T12:00:00Z", "developer")])).toBe(3);
  });
});

describe("repos of a project", () => {
  const multi = parseRunnerSettings({
    local_folder: "/Users/a/sp",
    repos: [
      { name: "backend", base_branch: "prod", migrations_folder: "supabase/migrations" },
      { name: "app", enabled: false },
      { name: "web-app", check_commands: ["npm run lint"] },
      { base_branch: "main" },
      "junk",
    ],
  });

  it("parse to defaults; entries without a name are dropped", () => {
    expect(parseRunnerSettings(null).repos).toEqual([]);
    expect(multi.repos.map((r) => r.name)).toEqual(["backend", "app", "web-app"]);
    expect(multi.repos[2]).toEqual({ ...REPO_DEFAULTS, name: "web-app", check_commands: ["npm run lint"] });
    expect(multi.repos[1].enabled).toBe(false);
  });

  it("a single-repo project is one unit: the folder itself, with the top-level settings", () => {
    const s = { ...RUNNER_DEFAULTS, local_folder: "/Users/a/app", base_branch: "dev", check_commands: ["npm test"] };
    expect(isMultiRepo(s)).toBe(false);
    expect(repoUnits(s)).toEqual([expect.objectContaining({ name: "", dir: "/Users/a/app", base_branch: "dev", check_commands: ["npm test"], enabled: true })]);
  });

  it("a multi-repo project is its enabled repos, in order, inside the folder", () => {
    expect(isMultiRepo(multi)).toBe(true);
    expect(repoUnits(multi).map((u) => [u.name, u.dir, u.base_branch])).toEqual([
      ["backend", "/Users/a/sp/backend", "prod"],
      ["web-app", "/Users/a/sp/web-app", "main"],
    ]);
  });

  it("the runner ignores repo names that are not a plain folder name, and duplicates", () => {
    const s = parseRunnerSettings({
      local_folder: "/Users/a/sp",
      repos: [{ name: ".." }, { name: "a/b" }, { name: ".hidden" }, { name: "web" }, { name: "web", base_branch: "x" }],
    });
    expect(s.repos.map((r) => [r.name, r.base_branch])).toEqual([["web", "main"]]);
  });

  it("a multi-repo project without a folder has no repos to work on", () => {
    expect(repoUnits({ ...multi, local_folder: "" })).toEqual([]);
  });

  it("settings problems name the repo", () => {
    expect(
      runnerSettingsProblem({ ...multi, repos: [{ ...REPO_DEFAULTS, name: "backend", preview_command: "npm run dev" }] }),
    ).toMatch(/^backend: .*\{port\}/);
    expect(runnerSettingsProblem({ ...multi, repos: [{ ...REPO_DEFAULTS, name: "../x" }] })).toMatch(/repo/i);
  });
});

describe("parentBlock", () => {
  const msg = (body: string, created_at: string) => ({ body, created_at });
  it("a parent that is not done blocks", () => {
    expect(parentBlock({ key: "SUP-2", status: "in_review" }, [])).toBe("SUP-2");
  });
  it("a done parent without a followed deploy is ready", () => {
    expect(parentBlock({ key: "SUP-2", status: "done" }, [msg("Yhdistetty mainiin abc", "2026-12-15T10:00:00Z")])).toBeNull();
  });
  it("a done parent waits until every followed deploy succeeded", () => {
    const watching = msg(`${DEPLOY_WATCHING}web → main, api → prod (Amplify)`, "2026-12-15T10:00:00Z");
    const webOk = msg(`${DEPLOYED}web → main (Amplify, 3 min)`, "2026-12-15T10:03:00Z");
    expect(parentBlock({ key: "SUP-2", status: "done" }, [watching])).toBe("SUP-2 (julkaisu kesken)");
    expect(parentBlock({ key: "SUP-2", status: "done" }, [watching, webOk])).toBe("SUP-2 (julkaisu kesken)");
    const apiFailed = msg(`${DEPLOY_FAILED}api → prod: Amplify-ajo 4 päättyi tilaan FAILED.`, "2026-12-15T10:04:00Z");
    expect(parentBlock({ key: "SUP-2", status: "done" }, [watching, webOk, apiFailed])).toBe("SUP-2 (julkaisu epäonnistui)");
    const apiOk = msg(`${DEPLOYED}api → prod (Amplify, 5 min)`, "2026-12-15T10:05:00Z");
    expect(parentBlock({ key: "SUP-2", status: "done" }, [watching, webOk, apiFailed, apiOk])).toBeNull();
  });
  it("a single-repo deploy is followed the same way", () => {
    const watching = msg(`${DEPLOY_WATCHING}main (Amplify)`, "2026-12-15T10:00:00Z");
    expect(parentBlock({ key: "TII-2", status: "done" }, [watching])).toBe("TII-2 (julkaisu kesken)");
    expect(parentBlock({ key: "TII-2", status: "done" }, [watching, msg(`${DEPLOYED}main (Amplify, 2 min)`, "2026-12-15T10:02:00Z")])).toBeNull();
  });
});

describe("runnerForSave", () => {
  it("keeps keys a newer build saved, and overwrites the ones this build knows", () => {
    const saved = { local_folder: "/old", future_setting: { a: 1 } };
    const next = { ...RUNNER_DEFAULTS, local_folder: "/new" };
    expect(runnerForSave(saved, next)).toEqual({ ...next, future_setting: { a: 1 } });
  });
  it("works when nothing was saved", () => {
    expect(runnerForSave(null, RUNNER_DEFAULTS)).toEqual(RUNNER_DEFAULTS);
    expect(runnerForSave([1], RUNNER_DEFAULTS)).toEqual(RUNNER_DEFAULTS);
  });
});

describe("deploy_watch", () => {
  it("is kept per repo and for a single repo, empty by default", () => {
    const multi = parseRunnerSettings({ local_folder: "/a", repos: [{ name: "web", deploy_watch: "d2z1tjxxgrp5h" }, { name: "api" }] });
    expect(repoUnits(multi).map((u) => u.deploy_watch)).toEqual(["d2z1tjxxgrp5h", ""]);
    expect(repoUnits(parseRunnerSettings({ local_folder: "/a", deploy_watch: "abc123" }))[0].deploy_watch).toBe("abc123");
  });
  it("must be an Amplify app id", () => {
    const ok = { ...RUNNER_DEFAULTS, local_folder: "/a" };
    expect(runnerSettingsProblem({ ...ok, deploy_watch: "d2z1tjxxgrp5h" })).toBeNull();
    expect(runnerSettingsProblem({ ...ok, deploy_watch: "--profile x" })).toMatch(/Amplify/);
  });
});

describe("runnerSettingsProblem", () => {
  const ok = { ...RUNNER_DEFAULTS, local_folder: "/Users/a/app" };
  it("accepts empty and complete settings", () => {
    expect(runnerSettingsProblem(RUNNER_DEFAULTS)).toBeNull();
    expect(runnerSettingsProblem({ ...ok, preview_command: "npm run dev -- -p {port}", migration_apply_command: "psql -v ON_ERROR_STOP=1 -f {file}" })).toBeNull();
  });
  it("needs an absolute folder", () => {
    expect(runnerSettingsProblem({ ...ok, local_folder: "~/app" })).toMatch(/kansio/i);
  });
  it("needs {port} in the preview command and {file} in the apply command", () => {
    expect(runnerSettingsProblem({ ...ok, preview_command: "npm run dev" })).toMatch(/\{port\}/);
    expect(runnerSettingsProblem({ ...ok, migration_apply_command: "supabase db push" })).toMatch(/\{file\}/);
  });
  it("needs an apply command when a migrations folder is set", () => {
    expect(runnerSettingsProblem({ ...ok, migrations_folder: "supabase/migrations" })).toMatch(/migraat/i);
  });
});

describe("usage", () => {
  it("totals usage over runs and formats the pill", () => {
    const t = usageTotals([
      { input_tokens: 100_000, output_tokens: 12_000, cache_read_tokens: 300_000, cache_write_tokens: 0, cost_usd: 1.5 },
      { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 2.7 },
    ]);
    expect(t.runs).toBe(2);
    expect(t.tokens).toBe(412_000);
    expect(usagePill(t)).toBe("412k tokenia · ≈ $4.20");
  });
});

describe("branch names", () => {
  it("makes branch names", () => {
    expect(branchName("TII-42", "Lisää ääkköset & muuta!")).toBe("claude/TII-42-lisaa-aakkoset-muuta");
    expect(branchName("TII-1", "x".repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe("mergeClaudeFields", () => {
  const base = {
    id: "t1",
    title: "Muokattu paikallisesti",
    status: "todo",
    completed_at: null,
    branch: "",
    claude_state: null,
    claude_input_kind: null,
    claude_request: null,
    claude_model: null,
    claude_cost_cap: null,
    claude_paused_until: null,
    claude_error: "",
    preview_port: null,
    preview_requested_at: null,
  } as unknown as Ticket;

  it("merges only claude fields", () => {
    const fresh = { ...base, title: "Vanha otsikko", claude_state: "running", status: "in_progress", branch: "claude/X-1-a" };
    const [merged] = mergeClaudeFields([base], [fresh as unknown as Ticket]);
    expect(merged.title).toBe("Muokattu paikallisesti");
    expect(merged.claude_state).toBe("running");
    expect(merged.status).toBe("in_progress");
    expect(merged.branch).toBe("claude/X-1-a");
  });

  it("returns the same array when nothing changed", () => {
    const list = [base];
    expect(mergeClaudeFields(list, [{ ...base, title: "x" } as Ticket])).toBe(list);
  });
});

describe("thread helpers", () => {
  const msg = (author: TicketMessage["author"], body: string, report: Partial<ClaudeReport> | null = null) =>
    ({ id: body, ticket_id: "t", author, body, report, created_at: "" }) as TicketMessage;

  it("finds the latest Claude report", () => {
    const messages = [msg("claude", "a", { brief: "eka" }), msg("developer", "b"), msg("claude", "c", { brief: "toka" }), msg("runner", "d")];
    expect(latestReport(messages)?.brief).toBe("toka");
    expect(latestReport([msg("developer", "x")])).toBeNull();
  });

  it("lists migration files the runner applied", () => {
    const messages = [msg("runner", `${MIGRATION_APPLIED}a.sql`), msg("runner", "Yhdistetty"), msg("runner", `${MIGRATION_APPLIED}b.sql`)];
    expect(appliedMigrations(messages)).toEqual(["a.sql", "b.sql"]);
  });

  it("builds the preview url", () => {
    expect(previewUrl(3104, "/projects")).toBe("http://localhost:3104/projects");
    expect(previewUrl(3104, "projects")).toBe("http://localhost:3104/projects");
  });

  it("goes through the sign-in route when the project signs previews in", () => {
    expect(previewOpenUrl(3104, "/projects?x=1", "off")).toBe("http://localhost:3104/projects?x=1");
    expect(previewOpenUrl(3104, "/projects?x=1", "supabase")).toBe(
      "http://localhost:3104/dev/preview-login?next=%2Fprojects%3Fx%3D1",
    );
  });
});

describe("docToMarkdown", () => {
  it("turns a ticket doc into markdown with images", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Tavoite" }] },
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] }],
        },
        { type: "ticketImage", attrs: { path: "owner/abc.png" } },
      ],
    };
    expect(docToMarkdown(doc, (p) => `images/${p.split("/")[1]}`)).toBe("## Tavoite\n\n- a\n\n![](images/abc.png)");
  });
});

describe("runnerSettingsProblem: psql", () => {
  it("asks for ON_ERROR_STOP so a failing migration is not recorded as applied", async () => {
    const { runnerSettingsProblem, RUNNER_DEFAULTS } = await import("./claude");
    const base = { ...RUNNER_DEFAULTS, migrations_folder: "supabase/migrations" };
    expect(runnerSettingsProblem({ ...base, migration_apply_command: 'psql "$DATABASE_URL" -f {file}' })).toMatch(/ON_ERROR_STOP/);
    expect(
      runnerSettingsProblem({ ...base, migration_apply_command: 'psql -v ON_ERROR_STOP=1 --single-transaction "$DATABASE_URL" -f {file}' }),
    ).toBeNull();
  });
});
