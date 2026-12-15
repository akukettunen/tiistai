/**
 * The runner: a long-lived process (launchd) that polls Supabase for Claude
 * requests on tickets and runs them. `npm run runner` or install.sh.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NO_PREVIEWS, previewFields, WAITING_FOR, type ClaudeRequest } from "../../src/lib/claude";
import { runClaude } from "./claude-cli";
import { loadConfig } from "./config";
import { createDb, type TicketJob } from "./db";
import { Deploys, listAmplifyJobs } from "./deploys";
import { listFolders } from "./folders";
import { applyMigrationJob, buildJob, mergeJob, previewJob, rejectJob, type JobDeps } from "./jobs";
import { Previews } from "./previews";

export type Jobs = {
  build: (deps: JobDeps, ticketId: string, signal: AbortSignal) => Promise<void>;
  applyMigration: (deps: JobDeps, ticketId: string, signal: AbortSignal) => Promise<void>;
  merge: (deps: JobDeps, ticketId: string) => Promise<void>;
  reject: (deps: JobDeps, ticketId: string) => Promise<void>;
  preview: (deps: JobDeps, ticketId: string) => Promise<void>;
};

const JOBS: Jobs = {
  build: buildJob,
  applyMigration: applyMigrationJob,
  merge: mergeJob,
  reject: rejectJob,
  preview: previewJob,
};

type Active = { kind: "claude" | "other"; controller: AbortController; done: Promise<void> };

export type RunnerHooks = {
  /** Called when idle after a merge; resolves true when the runner should exit to restart on new code. */
  selfUpdate?: () => Promise<boolean>;
  log?: (line: string) => void;
  /** The folder picker browses under this folder; default the user's home. */
  foldersHome?: string;
  listFolders?: typeof listFolders;
  /** A listing that takes longer is answered with an error (a stuck iCloud or network folder). */
  queryTimeoutMs?: number;
  /** Merged commits whose deploy is followed; polled every 30 s. */
  deploys?: { poll: () => Promise<void> };
};

const QUERY_MAX_AGE_MS = 60_000;
const QUERY_KEEP_MS = 3_600_000;

export class Runner {
  private active = new Map<string, Active>();
  private swept = false;
  private mergedSinceCheck = false;
  private timer: NodeJS.Timeout | null = null;
  private beat: NodeJS.Timeout | null = null;
  private ticking = false;
  private querying = false;
  private queryTimer: NodeJS.Timeout | null = null;
  private cleanedAt = 0;
  private deployTimer: NodeJS.Timeout | null = null;

  constructor(
    private deps: JobDeps,
    private jobs: Jobs = JOBS,
    private hooks: RunnerHooks = {},
  ) {}

  private log(line: string) {
    this.hooks.log?.(line);
  }

  private claudeRuns(): number {
    return [...this.active.values()].filter((a) => a.kind === "claude").length;
  }

  private launch(ticketId: string, kind: Active["kind"], body: (signal: AbortSignal) => Promise<void>, after?: () => void) {
    const controller = new AbortController();
    const done = body(controller.signal)
      .catch((error) => this.log(`Virhe tiketissä ${ticketId}: ${(error as Error).message}`))
      .finally(() => {
        this.active.delete(ticketId);
        after?.();
      });
    this.active.set(ticketId, { kind, controller, done });
  }

  /** Orphaned running/merging tickets (crash, sleep through a kill) become failed. */
  private async sweep() {
    const stale = await this.deps.db.staleTickets(this.deps.now());
    for (const t of stale) {
      if (this.active.has(t.id)) continue;
      await this.deps.db.failOpenRuns(t.id, "Ajuri pysähtyi");
      await this.deps.db.setTicket(t.id, { claude_state: "failed", claude_error: "Ajuri pysähtyi", ...NO_PREVIEWS });
      this.log(`Pysähtynyt ajo merkitty epäonnistuneeksi: ${t.id}`);
    }
  }

  private pausedUntil(pending: TicketJob[]): Date | null {
    const now = this.deps.now().getTime();
    const pauses = pending
      .map((p) => (p.claude_paused_until ? new Date(p.claude_paused_until).getTime() : 0))
      .filter((t) => t > now);
    return pauses.length ? new Date(Math.max(...pauses)) : null;
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.step();
    } finally {
      this.ticking = false;
    }
  }

  private async step() {
    const { db } = this.deps;
    if (!this.swept) {
      await db.clearPreviewPorts();
      await this.sweep();
      this.swept = true;
    }

    if (this.mergedSinceCheck && this.active.size === 0 && this.hooks.selfUpdate) {
      this.mergedSinceCheck = false;
      if (await this.hooks.selfUpdate()) return;
    }

    const pending = await db.pendingRequests();
    const paused = this.pausedUntil(pending);

    for (const job of pending) {
      const request = job.claude_request as ClaudeRequest | null;
      if (!request) continue;
      const running = this.active.get(job.id);

      if (request === "cancel") {
        if (running) {
          if (await db.claim(job.id, "cancel", null)) running.controller.abort("cancel");
        } else {
          await db.claim(job.id, "cancel", "cancelled");
        }
        continue;
      }
      if (running) continue;

      if (request === "run" || request === "apply_migration") {
        if (request === "run") {
          // A ticket waits for the tickets it depends on; the ticket shows what it waits for.
          const blocked = await db.blockingParents(job.id);
          if (blocked.length) {
            const note = `${WAITING_FOR}${blocked.join(", ")}`;
            if (job.claude_error !== note) await db.setTicket(job.id, { claude_error: note });
            continue;
          }
        }
        if (paused || this.claudeRuns() >= this.deps.cfg.runLimit) continue;
        if (!(await db.claim(job.id, request, "running"))) continue;
        if (job.claude_error?.startsWith(WAITING_FOR)) await db.setTicket(job.id, { claude_error: "" });
        const work = request === "run" ? this.jobs.build : this.jobs.applyMigration;
        this.log(`${request === "run" ? "Aloitetaan" : "Ajetaan migraatio"}: ${job.id}`);
        this.launch(job.id, "claude", (signal) => work(this.deps, job.id, signal));
        continue;
      }

      if (!(await db.claim(job.id, request, null))) continue;
      if (request === "merge") {
        this.log(`Yhdistetään: ${job.id}`);
        this.launch(job.id, "other", () => this.jobs.merge(this.deps, job.id), () => (this.mergedSinceCheck = true));
      } else if (request === "reject") {
        this.launch(job.id, "other", () => this.jobs.reject(this.deps, job.id));
      } else if (request === "preview") {
        this.launch(job.id, "other", () => this.jobs.preview(this.deps, job.id));
      }
    }
  }

  /** Answers the app's folder-picker queries; one pass at a time. */
  async answerQueries(): Promise<void> {
    if (this.querying) return;
    this.querying = true;
    try {
      const { db, now } = this.deps;
      const at = now().getTime();
      if (at - this.cleanedAt >= QUERY_MAX_AGE_MS) {
        this.cleanedAt = at;
        await db.deleteOldQueries(new Date(at - QUERY_KEEP_MS));
      }
      const list = this.hooks.listFolders ?? listFolders;
      const home = this.hooks.foldersHome ?? homedir();
      for (const query of await db.pendingQueries(new Date(at - QUERY_MAX_AGE_MS))) {
        try {
          const limit = this.hooks.queryTimeoutMs ?? 5000;
          let timer: NodeJS.Timeout | undefined;
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("Kansion lukeminen kesti liian kauan")), limit);
          });
          try {
            await db.answerQuery(query.id, { result: await Promise.race([list(home, query.path), timeout]) });
          } finally {
            clearTimeout(timer);
          }
        } catch (error) {
          await db.answerQuery(query.id, { error: (error as Error).message });
        }
      }
    } finally {
      this.querying = false;
    }
  }

  start(intervalMs = 3000, queryMs = 1000) {
    const loop = async () => {
      try {
        await this.tick();
      } catch (error) {
        this.log(`Kierros epäonnistui: ${(error as Error).message}`);
      }
      this.timer = setTimeout(loop, intervalMs);
    };
    void loop();
    const queries = async () => {
      try {
        await this.answerQueries();
      } catch (error) {
        this.log(`Kansiokysely epäonnistui: ${(error as Error).message}`);
      }
      this.queryTimer = setTimeout(queries, queryMs);
    };
    void queries();
    const deploys = this.hooks.deploys;
    if (deploys) {
      this.deployTimer = setInterval(() => {
        void deploys.poll().catch((error) => this.log(`Julkaisun seuranta epäonnistui: ${(error as Error).message}`));
      }, 30_000);
    }
    this.beat = setInterval(() => {
      const ids = [...this.active.keys()];
      void this.deps.db.heartbeat(ids).catch(() => {});
    }, 30_000);
  }

  /** Stops polling, aborts Claude runs as a shutdown (they requeue), stops previews. */
  async stop(waitMs = 20_000): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.queryTimer) clearTimeout(this.queryTimer);
    if (this.beat) clearInterval(this.beat);
    if (this.deployTimer) clearInterval(this.deployTimer);
    for (const a of this.active.values()) if (a.kind === "claude") a.controller.abort("shutdown");
    const all = Promise.all([...this.active.values()].map((a) => a.done));
    await Promise.race([all, new Promise((r) => setTimeout(r, waitMs))]);
    this.deps.previews.stopAll();
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const exec = promisify(execFile);

/** Brings ~/.tiistai-runner/self to origin/main; true when it moved (then exit to restart). */
async function selfUpdate(selfDir: string, log: (l: string) => void): Promise<boolean> {
  const git = (...args: string[]) => exec("git", ["-C", selfDir, ...args]).then((r) => r.stdout.trim());
  try {
    await git("fetch", "--quiet", "origin", "main");
    const [head, main] = [await git("rev-parse", "HEAD"), await git("rev-parse", "origin/main")];
    if (head === main) return false;
    // Never move onto a main that does not have the runner yet.
    await git("cat-file", "-e", `${main}:scripts/claude-runner/runner.ts`);
    const lockChanged = (await git("diff", "--name-only", head, main, "--", "package-lock.json")) !== "";
    await git("checkout", "--quiet", "--detach", "origin/main");
    if (lockChanged) await exec("npm", ["ci", "--silent"], { cwd: selfDir });
    log(`Päivitetty ${main.slice(0, 7)}: käynnistetään uudelleen.`);
    return true;
  } catch (error) {
    log(`Itsepäivitys epäonnistui: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Environment every tool the runner starts inherits. Corepack's bundled
 * compile cache breaks ESM package managers such as pnpm 11
 * (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING); its own switch turns it off.
 */
export function toolEnvDefaults(env: NodeJS.ProcessEnv): void {
  env.DISABLE_V8_COMPILE_CACHE ??= "1";
}

async function main() {
  toolEnvDefaults(process.env);
  const cfg = loadConfig();
  // `claude setup-token` output, if the developer stored it in config.env: the CLI
  // then uses the subscription without depending on the interactive login.
  if (cfg.oauthToken) process.env.CLAUDE_CODE_OAUTH_TOKEN = cfg.oauthToken;
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const db = createDb(cfg);
  const previews = new Previews(cfg, {
    // Evicted, crashed or stopped: the ticket must not keep a link to that port.
    // A ticket keeps links only to the previews still running.
    onStopped: (ticketId) => void db.setTicket(ticketId, previewFields(previews.ports(ticketId))).catch(() => {}),
  });
  const deps: JobDeps = {
    db,
    cfg,
    claude: runClaude,
    previews,
    now: () => new Date(),
    selfDir: join(cfg.home, "self"),
  };
  const deploys = new Deploys({
    file: join(cfg.home, "deploys.json"),
    list: listAmplifyJobs,
    post: (ticketId, body) => db.addMessage(ticketId, "runner", body),
    now: () => new Date(),
    log,
  });
  deps.deploys = deploys;
  const runner: Runner = new Runner(deps, JOBS, {
    log,
    deploys,
    selfUpdate: async () => {
      if (!(await selfUpdate(deps.selfDir, log))) return false;
      await runner.stop();
      process.exit(0);
    },
  });
  const shutdown = async () => {
    log("Pysäytetään…");
    await runner.stop();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  log(`Ajuri käynnissä (enintään ${cfg.runLimit} ajoa, ${cfg.previewLimit} esikatselua).`);
  runner.start();
}

if (process.argv[1]?.endsWith("runner.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
