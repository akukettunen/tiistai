/**
 * Preview servers: one per ticket in review, on a free localhost port. At most
 * `previewLimit` run at once; the oldest stops first.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import type { RunnerConfig } from "./config";

type Preview = { port: number; child: ChildProcess; startedAt: number };

export type PreviewStart = { cwd: string; command: string; env: Record<string, string> };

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

  constructor(
    private cfg: Pick<RunnerConfig, "previewLimit" | "portRange">,
    opts: { readyTimeoutMs?: number } = {},
  ) {
    this.readyTimeoutMs = opts.readyTimeoutMs ?? 120_000;
  }

  running(): string[] {
    return [...this.previews.keys()];
  }

  port(ticketId: string): number | null {
    return this.previews.get(ticketId)?.port ?? null;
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
    const existing = this.previews.get(ticketId);
    if (existing && existing.child.exitCode === null) return existing.port;
    if (existing) this.previews.delete(ticketId);

    while (this.previews.size >= this.cfg.previewLimit) {
      const oldest = [...this.previews.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt)[0];
      await this.stop(oldest[0]);
    }

    const port = await this.freePort();
    const child = spawn("sh", ["-c", o.command.replaceAll("{port}", String(port))], {
      cwd: o.cwd,
      env: { ...process.env, ...o.env, PORT: String(port) },
      detached: true,
      stdio: "ignore",
    });
    this.previews.set(ticketId, { port, child, startedAt: Date.now() });

    const deadline = Date.now() + this.readyTimeoutMs;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      if (await answers(port)) return port;
      await new Promise((r) => setTimeout(r, 500));
    }
    await this.stop(ticketId);
    throw new Error("Esikatselu ei käynnistynyt");
  }

  async stop(ticketId: string): Promise<void> {
    const preview = this.previews.get(ticketId);
    if (!preview) return;
    this.previews.delete(ticketId);
    killTree(preview.child);
    // Wait briefly for the port to be released.
    for (let i = 0; i < 20 && !(await portFree(preview.port)); i++) await new Promise((r) => setTimeout(r, 100));
  }

  stopAll(): void {
    for (const preview of this.previews.values()) killTree(preview.child);
    this.previews.clear();
  }
}
