import { describe, expect, it } from "vitest";
import type { ClaudeRequest } from "../../src/lib/claude";
import type { Db, TicketJob, TicketPatch } from "./db";
import type { JobDeps } from "./jobs";
import { Previews } from "./previews";
import { Runner, type Jobs } from "./runner";

type Pending = { id: string; request: ClaudeRequest; paused_until?: string | null };

function setup(o: { runLimit?: number; pending?: Pending[]; stale?: string[]; lose?: string[] } = {}) {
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
      }));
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
    setClock: (d: Date) => (clock = d),
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

describe("Runner", () => {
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
