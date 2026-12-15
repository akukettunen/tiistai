import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ClaudeRequest } from "../../src/lib/claude";
import type { Db, TicketJob, TicketPatch } from "./db";
import type { JobDeps } from "./jobs";
import { Previews } from "./previews";
import { Runner, type Jobs, type RunnerHooks, toolEnvDefaults } from "./runner";

type Pending = { id: string; request: ClaudeRequest; paused_until?: string | null };

function setup(o: { runLimit?: number; pending?: Pending[]; stale?: string[]; lose?: string[]; blockers?: Record<string, string[]> } = {}) {
  const blockers: Record<string, string[]> = { ...(o.blockers ?? {}) };
  const errors: Record<string, string> = {};
  let clock = new Date(2026, 11, 14, 10, 0);
  const pending: Pending[] = [...(o.pending ?? [])];
  const patches: Record<string, TicketPatch[]> = {};
  const failedRuns: string[] = [];
  const claims: string[] = [];
  const cleared = { count: 0 };
  const db = {
    async pendingRequests(): Promise<TicketJob[]> {
      return pending.map((p, i) => ({
        id: p.id,
        project_id: "p1",
        claude_state: "queued",
        claude_request: p.request,
        claude_requested_at: new Date(2026, 0, 1, 0, i).toISOString(),
        claude_paused_until: p.paused_until ?? null,
        claude_error: errors[p.id] ?? "",
      }));
    },
    async blockingParents(id: string) {
      return blockers[id] ?? [];
    },
    async claim(id: string, request: ClaudeRequest, next: string | null) {
      if (o.lose?.includes(id)) return false;
      const i = pending.findIndex((p) => p.id === id && p.request === request);
      if (i < 0) return false;
      pending.splice(i, 1);
      claims.push(`${id}:${request}:${next}`);
      return true;
    },
    async setTicket(id: string, patch: TicketPatch) {
      (patches[id] ??= []).push(patch);
      if (patch.claude_error !== undefined) errors[id] = patch.claude_error;
    },
    async staleTickets(): Promise<TicketJob[]> {
      return (o.stale ?? []).map((id) => ({ id, project_id: "p1", claude_state: "running" }) as TicketJob);
    },
    async failOpenRuns(id: string) {
      failedRuns.push(id);
    },
    heartbeat: async () => {},
    async clearPreviewPorts() {
      cleared.count++;
    },
  } as unknown as Db;

  const started: { id: string; kind: string; signal?: AbortSignal; done: () => void }[] = [];
  const job =
    (kind: string) =>
    (_deps: JobDeps, id: string, signal?: AbortSignal) =>
      new Promise<void>((done) => started.push({ id, kind, signal, done }));
  const jobs: Jobs = {
    build: job("build"),
    applyMigration: job("apply"),
    merge: job("merge"),
    reject: job("reject"),
    preview: job("preview"),
  };
  const cfg = { supabaseUrl: "", secretKey: "", ownerId: "", home: "/tmp", runLimit: o.runLimit ?? 6, previewLimit: 4, portRange: [3100, 3101] as [number, number] };
  const deps = { db, cfg, claude: async () => ({}) as never, previews: new Previews(cfg), now: () => clock, selfDir: "" } as JobDeps;
  const runner = new Runner(deps, jobs);
  return {
    runner,
    pending,
    patches,
    failedRuns,
    claims,
    cleared,
    started,
    blockers,
    setClock: (d: Date) => (clock = d),
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

describe("Runner", () => {
  it("does not start a ticket whose parent tickets are not ready, and says why once", async () => {
    const t = setup({ pending: [{ id: "a", request: "run" }], blockers: { a: ["SUP-2", "SUP-5 (julkaisu kesken)"] } });
    await t.runner.tick();
    await t.runner.tick();
    expect(t.started).toEqual([]);
    expect(t.patches.a).toEqual([{ claude_error: "Odottaa: SUP-2, SUP-5 (julkaisu kesken)" }]);
    t.blockers.a = [];
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["a"]);
    expect(t.patches.a.at(-1)).toEqual({ claude_error: "" });
  });

  it("sweeps stale runs to failed", async () => {
    const t = setup({ stale: ["a", "b"] });
    await t.runner.tick();
    expect(t.failedRuns).toEqual(["a", "b"]);
    expect(t.patches.a[0]).toMatchObject({ claude_state: "failed", claude_error: "Ajuri pysähtyi" });
    // Only on the first tick.
    await t.runner.tick();
    expect(t.failedRuns).toEqual(["a", "b"]);
  });

  it("clears stored preview ports at start (no preview survives a restart)", async () => {
    const t = setup();
    await t.runner.tick();
    await t.runner.tick();
    expect(t.cleared.count).toBe(1);
  });

  it("never runs more than runLimit at once", async () => {
    const t = setup({ runLimit: 2, pending: ["a", "b", "c"].map((id) => ({ id, request: "run" as const })) });
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["a", "b"]);
    expect(t.claims).toEqual(["a:run:running", "b:run:running"]);
    await t.runner.tick();
    expect(t.started).toHaveLength(2);
    t.started[0].done();
    await t.flush();
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });

  it("merges, rejects and previews do not count against the run limit", async () => {
    const t = setup({
      runLimit: 1,
      pending: [
        { id: "a", request: "run" },
        { id: "b", request: "merge" },
        { id: "c", request: "preview" },
        { id: "d", request: "reject" },
      ],
    });
    await t.runner.tick();
    expect(t.started.map((s) => `${s.id}:${s.kind}`)).toEqual(["a:build", "b:merge", "c:preview", "d:reject"]);
    expect(t.claims).toContain("b:merge:null");
  });

  it("a lost claim is skipped", async () => {
    const t = setup({ pending: [{ id: "a", request: "run" }, { id: "b", request: "run" }], lose: ["a"] });
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["b"]);
  });

  it("cancel aborts the running job's signal", async () => {
    const t = setup({ pending: [{ id: "a", request: "run" }] });
    await t.runner.tick();
    expect(t.started[0].signal?.aborted).toBe(false);
    t.pending.push({ id: "a", request: "cancel" });
    await t.runner.tick();
    expect(t.started[0].signal?.aborted).toBe(true);
    expect(t.claims).toContain("a:cancel:null");
  });

  it("cancel for a ticket not running here marks it cancelled", async () => {
    const t = setup({ pending: [{ id: "a", request: "cancel" }] });
    await t.runner.tick();
    expect(t.claims).toEqual(["a:cancel:cancelled"]);
    expect(t.started).toEqual([]);
  });

  it("pauses the queue on usage limit", async () => {
    const until = new Date(2026, 11, 14, 15, 45);
    const t = setup({
      pending: [
        { id: "a", request: "run", paused_until: until.toISOString() },
        { id: "b", request: "run" },
        { id: "c", request: "merge" },
      ],
    });
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["c"]);
    t.setClock(new Date(2026, 11, 14, 15, 46));
    await t.runner.tick();
    expect(t.started.map((s) => s.id)).toEqual(["c", "a", "b"]);
  });

  it("apply_migration claims like a run", async () => {
    const t = setup({ pending: [{ id: "a", request: "apply_migration" }] });
    await t.runner.tick();
    expect(t.started[0]).toMatchObject({ id: "a", kind: "apply" });
    expect(t.claims).toEqual(["a:apply_migration:running"]);
  });

  it("stop aborts running jobs as a shutdown", async () => {
    const t = setup({ pending: [{ id: "a", request: "run" }] });
    await t.runner.tick();
    const stopping = t.runner.stop(50);
    expect(t.started[0].signal?.reason).toBe("shutdown");
    t.started[0].done();
    await stopping;
  });
});

describe("Runner folder queries", () => {
  function querySetup(
    queries: { id: string; path: string }[],
    listFolders?: RunnerHooks["listFolders"],
    queryTimeoutMs?: number,
  ) {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "runner-q-")));
    mkdirSync(join(home, "proj"));
    const clock = new Date(2026, 11, 15, 10, 0);
    const answers = new Map<string, unknown>();
    const asked: Date[] = [];
    const deleted: Date[] = [];
    const db = {
      async pendingQueries(since: Date) {
        asked.push(since);
        return queries.filter((q) => !answers.has(q.id));
      },
      async answerQuery(id: string, answer: unknown) {
        answers.set(id, answer);
      },
      async deleteOldQueries(before: Date) {
        deleted.push(before);
      },
    } as unknown as Db;
    const deps = { db, now: () => clock } as unknown as JobDeps;
    const runner = new Runner(deps, {} as Jobs, { foldersHome: home, listFolders, queryTimeoutMs });
    return { runner, home, answers, asked, deleted, clock };
  }

  it("answers a pending folder query with the listing", async () => {
    const t = querySetup([{ id: "q1", path: "" }]);
    await t.runner.answerQueries();
    expect(t.answers.get("q1")).toMatchObject({ result: { path: t.home, folders: [{ name: "proj" }] } });
  });

  it("answers with the error when listing fails", async () => {
    const t = querySetup([{ id: "q1", path: "/" }]);
    await t.runner.answerQueries();
    expect(t.answers.get("q1")).toEqual({ error: "Kansio ei ole kotikansiossa" });
  });

  it("asks only for queries from the last minute", async () => {
    const t = querySetup([]);
    await t.runner.answerQueries();
    expect(t.asked[0].getTime()).toBe(t.clock.getTime() - 60_000);
  });

  it("does not start a new query pass while one is running", async () => {
    let release = () => {};
    const calls: string[] = [];
    const slow: RunnerHooks["listFolders"] = (_home, path) => {
      calls.push(path);
      return new Promise((r) => (release = () => r({ home: path, path, parent: null, folders: [] })));
    };
    const t = querySetup([{ id: "q1", path: "" }], slow);
    const first = t.runner.answerQueries();
    await new Promise((r) => setTimeout(r, 0));
    await t.runner.answerQueries();
    expect(calls).toHaveLength(1);
    release();
    await first;
    expect(t.answers.has("q1")).toBe(true);
  });

  it("a listing that hangs is answered with an error and does not block later queries", async () => {
    const queries = [{ id: "q1", path: "/stuck" }];
    const hang: RunnerHooks["listFolders"] = (_home, path) =>
      path === "/stuck" ? new Promise(() => {}) : Promise.resolve({ home: "/h", path, parent: null, folders: [] });
    const t = querySetup(queries, hang, 30);
    await t.runner.answerQueries();
    expect(t.answers.get("q1")).toEqual({ error: "Kansion lukeminen kesti liian kauan" });
    queries.push({ id: "q2", path: "" });
    await t.runner.answerQueries();
    expect(t.answers.get("q2")).toMatchObject({ result: { path: "" } });
  });

  it("deletes queries older than an hour, at most once a minute", async () => {
    const t = querySetup([]);
    await t.runner.answerQueries();
    await t.runner.answerQueries();
    expect(t.deleted).toHaveLength(1);
    expect(t.deleted[0].getTime()).toBe(t.clock.getTime() - 3_600_000);
  });
});

describe("toolEnvDefaults", () => {
  it("switches off corepack's compile cache, which crashes pnpm 11 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING)", () => {
    const env = {} as NodeJS.ProcessEnv;
    toolEnvDefaults(env);
    expect(env.DISABLE_V8_COMPILE_CACHE).toBe("1");
  });
  it("keeps a value the developer set", () => {
    const env = { DISABLE_V8_COMPILE_CACHE: "0" } as unknown as NodeJS.ProcessEnv;
    toolEnvDefaults(env);
    expect(env.DISABLE_V8_COMPILE_CACHE).toBe("0");
  });
});

