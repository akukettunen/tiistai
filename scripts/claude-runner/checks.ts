/**
 * The project's checks, run by the runner itself after Claude finishes, so the
 * ticket shows real results rather than Claude's word for them.
 */
import { spawn } from "node:child_process";
import type { ClaudeCheck } from "../../src/lib/claude";

const TAIL_LINES = 40;

export function tail(text: string, lines = TAIL_LINES): string {
  return text.replace(/\s+$/, "").split("\n").slice(-lines).join("\n");
}

/** Runs a shell command; resolves with exit code and combined output. */
export function sh(
  cwd: string,
  command: string,
  env: Record<string, string>,
  timeoutMs = 15 * 60_000,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn("sh", ["-c", command], { cwd, env: { ...process.env, ...env } });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\n(aikakatkaisu ${Math.round(timeoutMs / 60000)} min)`;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
  });
}

/** Runs every command in order (a failure does not stop the rest). */
export async function runChecks(cwd: string, commands: string[], env: Record<string, string>): Promise<ClaudeCheck[]> {
  const results: ClaudeCheck[] = [];
  for (const command of commands) {
    const { code, output } = await sh(cwd, command, env);
    results.push({ command, ok: code === 0, output_tail: tail(output) });
  }
  return results;
}
