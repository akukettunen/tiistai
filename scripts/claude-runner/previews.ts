/**
 * Preview servers: one per ticket in review, on a free localhost port. At most
 * `previewLimit` run at once; the oldest stops first.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import type { RunnerConfig } from "./config";

type Preview = { ticketId: string; repo: string; port: number; child: ChildProcess; startedAt: number };

export type PreviewStart = {
  cwd: string;
  command: string;
  env: Record<string, string>;
  /** Refuse a server other devices on the network can reach (it runs with full secrets and sign-in). */
  loopbackOnly?: boolean;
  /** Which repo's app, in a multi-repo ticket; "" (default) for a single repo. */
  repo?: string;
};

/** launchd starts the runner with 256 open files; a dev server watching a project needs far more. */
const RAISE_FILE_LIMIT = "ulimit -n 65536 2>/dev/null || ulimit -n 10240 2>/dev/null; ";

const keyOf = (ticketId: string, repo = "") => (repo ? `${ticketId}/${repo}` : ticketId);

/** True when something accepts connections on this port at one of the Mac's network addresses. */
async function reachableFromNetwork(port: number): Promise<boolean> {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal && !a.address.startsWith("fe80"))
    .map((a) => a!.address);
  const tries = addresses.map(
    (host) =>
      new Promise<boolean>((resolve) => {
        const socket = connect({ host, port, timeout: 1000 });
        socket.once("connect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.once("timeout", () => {
          socket.destroy();
          resolve(false);
        });
        socket.once("error", () => resolve(false));
      }),
  );
  return (await Promise.all(tries)).some(Boolean);
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });
}

async function answers(port: number): Promise<boolean> {
  try {
    await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(2000), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

function killTree(child: ChildProcess) {
  // Started detached: kill the whole group (npm → next dev → workers).
  if (child.pid && child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

export class Previews {
  private previews = new Map<string, Preview>();
  private readyTimeoutMs: number;
  private onStopped: (ticketId: string) => void;

  constructor(
    private cfg: Pick<RunnerConfig, "previewLimit" | "portRange">,
    opts: { readyTimeoutMs?: number; onStopped?: (ticketId: string) => void } = {},
  ) {
    // A preview may build the app first (a Nuxt build takes minutes).
    this.readyTimeoutMs = opts.readyTimeoutMs ?? 300_000;
    this.onStopped = opts.onStopped ?? (() => {});
  }

  running(): string[] {
    return [...this.previews.keys()];
  }

  /** The ticket's first preview port (a single-repo ticket's only one). */
  port(ticketId: string): number | null {
    return Object.values(this.ports(ticketId))[0] ?? null;
  }

  /** The ticket's running previews: repo name ("" for a single repo) → port. */
  ports(ticketId: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const p of this.previews.values()) if (p.ticketId === ticketId) out[p.repo] = p.port;
    return out;
  }

  private async freePort(): Promise<number> {
    const used = new Set([...this.previews.values()].map((p) => p.port));
    for (let port = this.cfg.portRange[0]; port <= this.cfg.portRange[1]; port++) {
      if (!used.has(port) && (await portFree(port))) return port;
    }
    throw new Error("Esikatselulle ei löytynyt vapaata porttia");
  }

  /** Starts (or returns) the ticket's preview; resolves with its port once it answers HTTP. */
  async start(ticketId: string, o: PreviewStart): Promise<number> {
    const repo = o.repo ?? "";
    const key = keyOf(ticketId, repo);
    const existing = this.previews.get(key);
    if (existing && existing.child.exitCode === null) return existing.port;
    if (existing) this.previews.delete(key);

    while (this.previews.size >= this.cfg.previewLimit) {
      const oldest = [...this.previews.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt)[0];
      await this.stopKey(oldest[0]);
    }

    const port = await this.freePort();
    const child = spawn("sh", ["-c", RAISE_FILE_LIMIT + o.command.replaceAll("{port}", String(port))], {
      cwd: o.cwd,
      env: { ...process.env, ...o.env, PORT: String(port) },
      detached: true,
      stdio: "ignore",
    });
    const preview: Preview = { ticketId, repo, port, child, startedAt: Date.now() };
    this.previews.set(key, preview);
    // A preview that dies on its own: forget it and report it, so no link points at a dead or reused port.
    child.once("exit", () => {
      if (this.previews.get(key) !== preview) return;
      this.previews.delete(key);
      this.onStopped(ticketId);
    });

    const deadline = Date.now() + this.readyTimeoutMs;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      if (await answers(port)) {
        if (o.loopbackOnly && (await reachableFromNetwork(port))) {
          await this.stopKey(key);
          throw new Error("Esikatselu näkyy koko verkkoon: kuuntele vain osoitteessa 127.0.0.1 (esim. next dev -H 127.0.0.1).");
        }
        return port;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    await this.stopKey(key);
    throw new Error("Esikatselu ei käynnistynyt");
  }

  /** Stops every preview of the ticket. */
  async stop(ticketId: string): Promise<void> {
    for (const [key, p] of [...this.previews.entries()]) if (p.ticketId === ticketId) await this.stopKey(key);
  }

  private async stopKey(key: string): Promise<void> {
    const preview = this.previews.get(key);
    if (!preview) return;
    this.previews.delete(key);
    killTree(preview.child);
    this.onStopped(preview.ticketId);
    // Wait briefly for the port to be released.
    for (let i = 0; i < 20 && !(await portFree(preview.port)); i++) await new Promise((r) => setTimeout(r, 100));
  }

  stopAll(): void {
    for (const preview of this.previews.values()) killTree(preview.child);
    this.previews.clear();
  }
}
