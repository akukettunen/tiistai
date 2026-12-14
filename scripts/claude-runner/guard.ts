/**
 * The rules Claude cannot break, checked before every tool call by a
 * PreToolUse hook (guard-hook.ts). Best effort for shell commands: it stops
 * the obvious paths (push, base branch, migrations, database, outside files);
 * the real line is that Claude's environment has no production secrets.
 */
import { homedir } from "node:os";
import { isAbsolute, normalize, resolve } from "node:path";

export type GuardContext = {
  worktree: string;
  /** Paths Claude must not touch: the project's own folder, the runner's config. */
  forbiddenPaths: string[];
  /** Every repo's migration apply command (with {file}). */
  applyCommands: string[];
  /** Every repo's deploy branch: Claude does not switch to them. */
  baseBranches: string[];
};

export type GuardDecision = { allow: true } | { allow: false; reason: string };

const ALLOW: GuardDecision = { allow: true };
const deny = (reason: string): GuardDecision => ({ allow: false, reason });

function expandHome(path: string): string {
  return path.startsWith("~/") ? homedir() + path.slice(1) : path;
}

function inside(path: string, dir: string): boolean {
  const p = normalize(path);
  const d = normalize(dir).replace(/\/+$/, "");
  return p === d || p.startsWith(`${d}/`);
}

/** A file path a tool wants, judged against the worktree. */
function pathDecision(raw: string, ctx: GuardContext): GuardDecision {
  const full = resolve(ctx.worktree, expandHome(raw));
  for (const forbidden of ctx.forbiddenPaths) {
    if (inside(full, forbidden) && !inside(full, ctx.worktree)) return deny(`Ei pääsyä: ${forbidden}`);
  }
  if (!inside(full, ctx.worktree)) return deny("Pysy tiketin työkopiossa.");
  if (CLAUDE_SETTINGS.test(full)) return deny("Älä muuta Clauden asetuksia.");
  return ALLOW;
}

/** Claude Code settings inside the worktree could switch the guard hook off. */
const CLAUDE_SETTINGS = /(^|\/)\.claude\/settings[^/]*\.json$/;

const BASH_RULES: [RegExp, string][] = [
  [/\bgit\b[^;&|\n]*\bpush\b/, "Älä pushaa: kehittäjä yhdistää tarkistuksen jälkeen."],
  [/\bgit\b[^;&|\n]*\b(checkout|switch)\s+(-[a-zA-Z]+\s+)*(main|master|origin\/)/, "Älä vaihda pohjahaaraan."],
  [/\bgit\b[^;&|\n]*\bbranch\s+(-[fFdDmM]|--force|--delete|--move)/, "Älä muuta haaroja."],
  [/\bgit\s+-C\b/, "Pysy tiketin työkopiossa."],
  [/\bgit\b[^;&|\n]*\brebase\s+(-i|--interactive)\b/, "Interaktiivinen rebase ei toimi täällä."],
  [/\bgit\b[^;&|\n]*\breset\s+--hard\s+origin\//, "Älä nollaa haaraa pohjahaaraan."],
  [/\bpsql\b|\bpg_dump\b|\bpg_restore\b/, "Älä käytä tietokantaa: migraatio ajetaan vasta kehittäjän hyväksynnällä."],
  [/\bsupabase\b[^;&|\n]*\b(db\s+(push|reset|execute)|migration\s+(up|repair))/, "Älä aja migraatioita."],
  // Ways around the push rule: aliases, push URLs, remotes, the env that disables pushing.
  [/\balias\./, "Älä tee git-aliaksia."],
  [/pushurl|insteadof/i, "Älä muuta etärepon osoitteita."],
  [/\bgit\b[^;&|\n]*\bremote\s+(add|set-url|rename)\b/, "Älä muuta etärepoja."],
  [/\bGIT_CONFIG|\benv\s+(-u|--unset|-i|--ignore-environment)\b|\bunset\s+GIT_/, "Älä muuta gitin ympäristöä."],
  [/\.claude\/settings/, "Älä muuta Clauden asetuksia."],
];

function bashDecision(command: string, ctx: GuardContext): GuardDecision {
  for (const [pattern, reason] of BASH_RULES) if (pattern.test(command)) return deny(reason);
  for (const apply of ctx.applyCommands) {
    const applyHead = apply.split("{file}")[0].trim();
    if (applyHead && command.includes(applyHead)) return deny("Älä aja migraatiota: kehittäjä hyväksyy ensin.");
  }
  for (const base of ctx.baseBranches) {
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const onBase = new RegExp(`\\bgit\\b[^;&|\\n]*\\b(checkout|switch)\\s+(-[a-zA-Z]+\\s+)*${escaped}(\\s|$|[;&|])`);
    if (onBase.test(command)) return deny("Älä vaihda pohjahaaraan.");
  }
  for (const token of command.split(/[\s'"=<>|;&()]+/)) {
    if (!token) continue;
    // Relative paths that climb out of the worktree (../../config.env).
    if (/(^|\/)\.\.(\/|$)/.test(token) && !inside(resolve(ctx.worktree, token), ctx.worktree)) {
      return deny("Pysy tiketin työkopiossa.");
    }
    // Absolute or ~ paths that point at forbidden places.
    const path = expandHome(token);
    if (!isAbsolute(path)) continue;
    for (const forbidden of ctx.forbiddenPaths) {
      if (inside(path, forbidden) && !inside(path, ctx.worktree)) return deny(`Ei pääsyä: ${forbidden}`);
    }
  }
  return ALLOW;
}

const PATH_KEYS = ["file_path", "notebook_path", "path"];

export function guardDecision(tool: string, input: Record<string, unknown>, ctx: GuardContext): GuardDecision {
  if (tool === "Bash" && typeof input.command === "string") return bashDecision(input.command, ctx);
  for (const key of PATH_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value) {
      const decision = pathDecision(value, ctx);
      if (!decision.allow) return decision;
    }
  }
  return ALLOW;
}
