/**
 * Runs the `claude` CLI headless on the developer's subscription
 * (CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`, or the CLI's own login).
 * Never an API key, never --bare (bare mode skips hooks and the OAuth token).
 *
 * Result message fields per https://code.claude.com/docs/en/headless.md and
 * the SDK result type: session_id, total_cost_usd (estimate; cumulative over a
 * resumed session), modelUsage (whole tree), structured_output, subtype.
 */
import { spawn } from "node:child_process";
import type { ClaudeModel, RunUsage } from "../../src/lib/claude";
import { REPORT_SCHEMA } from "./prompt";

export type ParsedReport = {
  brief: string;
  problems: string[];
  how_to_test: string[];
  screenshots: { file: string; caption: string }[];
  question: string | null;
  destructive: string[];
};

export type ClaudeStop = "done" | "budget" | "usage_limit" | "cancelled" | "error";

export type ClaudeResult = {
  ok: boolean;
  sessionId: string | null;
  report: ParsedReport | null;
  usage: RunUsage;
  stop: ClaudeStop;
  resetsAt: Date | null;
  error: string;
};

const ZERO: RunUsage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0 };

// ---------------------------------------------------------------------------
// Usage limit text, e.g. "You've hit your session limit · resets 3:45pm"
// ---------------------------------------------------------------------------

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function detectUsageLimit(text: string, now: Date): { limited: boolean; resetsAt: Date | null } {
  if (!/hit your (\w+ )?limit|usage limit reached/i.test(text)) return { limited: false, resetsAt: null };
  const fallback = new Date(now.getTime() + 30 * 60_000);
  const m = /resets\s+(?:(sun|mon|tue|wed|thu|fri|sat)\w*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (!m) return { limited: true, resetsAt: fallback };
  const [, day, h, min, ampm] = m;
  let hour = Number(h) % 12;
  if (ampm.toLowerCase() === "pm") hour += 12;
  const at = new Date(now);
  at.setHours(hour, Number(min ?? 0), 0, 0);
  if (day) {
    const target = DAYS.indexOf(day.toLowerCase());
    let add = (target - now.getDay() + 7) % 7;
    if (add === 0 && at <= now) add = 7;
    at.setDate(at.getDate() + add);
  } else if (at <= now) {
    at.setDate(at.getDate() + 1);
  }
  return { limited: true, resetsAt: at };
}

// ---------------------------------------------------------------------------
// Stream parsing
// ---------------------------------------------------------------------------

type ModelUsage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
};

type ResultMessage = {
  type: "result";
  subtype?: string;
  is_error?: boolean;
  session_id?: string;
  total_cost_usd?: number;
  result?: string;
  errors?: string[];
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  modelUsage?: Record<string, ModelUsage>;
  structured_output?: unknown;
};

function usageOf(r: ResultMessage): RunUsage {
  const models = Object.values(r.modelUsage ?? {});
  const fromModels = models.length > 0;
  const sum = (pick: (m: ModelUsage) => number | undefined) => models.reduce((n, m) => n + (pick(m) ?? 0), 0);
  return {
    input_tokens: fromModels ? sum((m) => m.inputTokens) : (r.usage?.input_tokens ?? 0),
    output_tokens: fromModels ? sum((m) => m.outputTokens) : (r.usage?.output_tokens ?? 0),
    cache_read_tokens: fromModels ? sum((m) => m.cacheReadInputTokens) : (r.usage?.cache_read_input_tokens ?? 0),
    cache_write_tokens: fromModels ? sum((m) => m.cacheCreationInputTokens) : (r.usage?.cache_creation_input_tokens ?? 0),
    cost_usd: Number(r.total_cost_usd ?? 0),
  };
}

function asReport(value: unknown): ParsedReport | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  if (typeof v.brief !== "string") return null;
  return {
    brief: v.brief,
    problems: strings(v.problems),
    how_to_test: strings(v.how_to_test),
    screenshots: Array.isArray(v.screenshots)
      ? v.screenshots
          .filter((s): s is { file: string; caption?: string } => typeof s?.file === "string")
          .map((s) => ({ file: s.file, caption: String(s.caption ?? "") }))
      : [],
    question: typeof v.question === "string" && v.question.trim() ? v.question : null,
    destructive: strings(v.destructive),
  };
}

export function parseStream(lines: string[], now: Date): ClaudeResult {
  let sessionId: string | null = null;
  let result: ResultMessage | null = null;
  for (const line of lines) {
    if (!line.trim().startsWith("{")) continue;
    let msg: { type?: string; session_id?: string };
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.session_id) sessionId = msg.session_id;
    // The last result wins: a later message can start another turn.
    if (msg.type === "result") result = msg as ResultMessage;
  }
  const base = { sessionId, report: null, resetsAt: null, error: "" };
  if (!result) return { ...base, ok: false, usage: ZERO, stop: "error", error: "Claude ei antanut tulosta" };

  const usage = usageOf(result);
  const text = [result.result ?? "", ...(result.errors ?? [])].join("\n");
  if (result.subtype === "error_max_budget_usd") return { ...base, ok: false, usage, stop: "budget", error: "Kustannusraja täyttyi" };
  const limit = detectUsageLimit(text, now);
  if (limit.limited) return { ...base, ok: false, usage, stop: "usage_limit", resetsAt: limit.resetsAt, error: text };
  if (result.is_error || result.subtype !== "success") {
    return { ...base, ok: false, usage, stop: "error", error: text.trim() || result.subtype || "Tuntematon virhe" };
  }
  const report = asReport(result.structured_output);
  if (!report) return { ...base, ok: false, usage, stop: "error", error: "Claude ei palauttanut raporttia" };
  return { ...base, ok: true, report, usage, stop: "done" };
}

// ---------------------------------------------------------------------------
// Running the CLI
// ---------------------------------------------------------------------------

export function claudeArgs(o: { model: ClaudeModel; budgetUsd: number; sessionId: string | null; settingsPath: string }): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    o.model,
    "--max-budget-usd",
    o.budgetUsd.toFixed(2),
    "--json-schema",
    JSON.stringify(REPORT_SCHEMA),
    "--settings",
    o.settingsPath,
    "--permission-mode",
    "bypassPermissions",
  ];
  if (o.sessionId) args.push("--resume", o.sessionId);
  return args;
}

/** The environment for the CLI: no API keys or providers, so the subscription is used. */
export function claudeEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key === "ANTHROPIC_API_KEY" || key === "ANTHROPIC_AUTH_TOKEN" || key.startsWith("CLAUDE_CODE_USE_")) continue;
    if (key === "ANTHROPIC_PROFILE" || key.startsWith("ANTHROPIC_FEDERATION") || key === "ANTHROPIC_ORGANIZATION_ID") continue;
    out[key] = value;
  }
  return out;
}

export type RunClaude = (o: {
  cwd: string;
  args: string[];
  prompt: string;
  env: Record<string, string>;
  signal: AbortSignal;
  onLine?: (line: string) => void;
}) => Promise<ClaudeResult>;

export const runClaude: RunClaude = (o) =>
  new Promise((resolve) => {
    // An abort listener never fires for a signal that is already aborted.
    if (o.signal.aborted) {
      return resolve({ ok: false, sessionId: null, report: null, usage: ZERO, stop: "cancelled", resetsAt: null, error: "Peruttu" });
    }
    const child = spawn("claude", o.args, { cwd: o.cwd, env: claudeEnv(o.env) as NodeJS.ProcessEnv });
    const lines: string[] = [];
    let buffer = "";
    let stderr = "";
    let cancelled = false;
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        lines.push(line);
        o.onLine?.(line);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()).slice(-4000));
    const onAbort = () => {
      cancelled = true;
      child.kill("SIGTERM");
    };
    o.signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", (error) => {
      o.signal.removeEventListener("abort", onAbort);
      resolve({ ok: false, sessionId: null, report: null, usage: ZERO, stop: "error", resetsAt: null, error: error.message });
    });
    child.on("close", () => {
      o.signal.removeEventListener("abort", onAbort);
      if (buffer) lines.push(buffer);
      const parsed = parseStream(lines, new Date());
      if (cancelled) return resolve({ ...parsed, ok: false, stop: "cancelled", error: "Peruttu" });
      if (parsed.stop === "error" && stderr.trim() && parsed.error === "Claude ei antanut tulosta") {
        return resolve({ ...parsed, error: stderr.trim().slice(-1000) });
      }
      resolve(parsed);
    });
    child.stdin.end(o.prompt);
  });
