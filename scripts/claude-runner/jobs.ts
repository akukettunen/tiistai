/**
 * What the runner does for each request: build (first run and replies),
 * apply an approved migration, merge, reject, start a preview. Jobs never
 * throw: every failure ends in a ticket state the developer can see.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  MIGRATION_APPLIED,
  appliedMigrations,
  branchName,
  type ClaudeModel,
  type ClaudeReport,
  type RunnerSettings,
} from "../../src/lib/claude";
import { ticketImagePaths } from "../../src/lib/ticket-images";
import { claudeArgs, type ClaudeResult, type RunClaude } from "./claude-cli";
import { runChecks, sh, tail } from "./checks";
import type { RunnerConfig } from "./config";
import type { Db, TicketContext } from "./db";
import { filterEnv, formatEnvFile, parseEnvFile, type EnvVars } from "./env-file";
import {
  ensureWorktree,
  git,
  headSha,
  newMigrationFiles,
  pushToBase,
  rebaseOnBase,
  removeWorktree,
} from "./git";
import { writeRunSettings } from "./guard-hook";
import type { Previews } from "./previews";
import { buildPrompt, followUpPrompt } from "./prompt";

export type JobDeps = {
  db: Db;
  cfg: RunnerConfig;
  claude: RunClaude;
  previews: Previews;
  now: () => Date;
  /** The runner's own checkout (~/.tiistai-runner/self): guard hook and screenshot script. */
  selfDir: string;
};

type FollowUp = { kind: "reply" | "after_migration" | "fix_conflict"; body: string };

const BUDGET_HIT = "Kustannusraja täyttyi";
const HEARTBEAT_MS = 30_000;
const SHOTS = ".claude-shots";
const IMAGES = ".claude-images";

/** Per project: the migration apply that runs now; the next one waits for it. */
export const migrationLocks = new Map<string, Promise<void>>();
/** Per project: one merge at a time, so every push was checked on what it lands on. */
export const mergeLocks = new Map<string, Promise<void>>();

// ---------------------------------------------------------------------------
// Paths and environments
// ---------------------------------------------------------------------------

function worktreeOf(deps: JobDeps, ctx: TicketContext): string {
  return join(deps.cfg.home, "worktrees", ctx.project.key, ctx.key);
}

function runDirOf(deps: JobDeps, ctx: TicketContext): string {
  return join(deps.cfg.home, "runs", ctx.key);
}

/** The runner's branch. A branch the developer typed on the ticket is never used (or deleted). */
function branchOf(ctx: TicketContext): string {
  const typed = ctx.ticket.branch;
  return typed && typed.startsWith("claude/") ? typed : branchName(ctx.key, ctx.ticket.title);
}

function ownsBranchField(ctx: TicketContext): boolean {
  return !ctx.ticket.branch || ctx.ticket.branch.startsWith("claude/");
}

/** Git config for every process that runs Claude's code: pushing to origin goes nowhere. */
const NO_PUSH: Record<string, string> = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "remote.origin.pushurl",
  GIT_CONFIG_VALUE_0: "file:///dev/null/push-denied",
};

function secretsPath(settings: RunnerSettings): string | null {
  if (!settings.secrets_file) return null;
  return isAbsolute(settings.secrets_file) ? settings.secrets_file : join(settings.local_folder, settings.secrets_file);
}

/** The project's secrets file, in full. Only previews, screenshots and migrations get this. */
function fullSecrets(settings: RunnerSettings): EnvVars {
  const path = secretsPath(settings);
  return path && existsSync(path) ? parseEnvFile(readFileSync(path, "utf8")) : {};
}

/** What Claude, installs and checks get: the secrets file minus secret_vars. */
function safeVars(settings: RunnerSettings): EnvVars {
  return { ...filterEnv(fullSecrets(settings), settings.secret_vars), ...NO_PUSH };
}

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function processEnv(settings: RunnerSettings): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  for (const name of settings.secret_vars) delete env[name];
  return env;
}

async function previewEnv(deps: JobDeps, ctx: TicketContext): Promise<EnvVars> {
  const env = fullSecrets(ctx.settings);
  if (ctx.settings.preview_sign_in === "supabase") env.PREVIEW_SIGN_IN_EMAIL = await deps.db.ownerEmail();
  return env;
}

// ---------------------------------------------------------------------------
// Worktree preparation
// ---------------------------------------------------------------------------

async function excludeLocally(worktree: string, names: string[]) {
  const exclude = resolve(worktree, await git(worktree, "rev-parse", "--git-path", "info/exclude"));
  mkdirSync(dirname(exclude), { recursive: true });
  const current = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  const missing: string[] = [];
  for (const name of names) {
    if (current.split("\n").includes(name)) continue;
    const ignored = await sh(worktree, `git check-ignore -q ${quote(name)}`, {}).then((r) => r.code === 0);
    if (!ignored) missing.push(name);
  }
  if (missing.length) appendFileSync(exclude, `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
}

/** Worktree with the safe env file and the ticket's images; returns the image map. */
async function prepareWorktree(deps: JobDeps, ctx: TicketContext, worktree: string): Promise<Record<string, string>> {
  const { settings } = ctx;
  await ensureWorktree(settings.local_folder, worktree, branchOf(ctx), settings.base_branch);

  const local: string[] = [`${SHOTS}/`, `${IMAGES}/`];
  const secrets = secretsPath(settings);
  if (secrets) {
    const inside = isAbsolute(settings.secrets_file) ? basename(secrets) : settings.secrets_file;
    const target = join(worktree, inside);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, formatEnvFile(safeVars(settings)), { mode: 0o600 });
    local.push(inside);
  }
  await excludeLocally(worktree, local);

  const images: Record<string, string> = {};
  const paths = ticketImagePaths(ctx.ticket.description);
  if (paths.length) mkdirSync(join(worktree, IMAGES), { recursive: true });
  for (const path of paths) {
    const file = join(IMAGES, basename(path));
    await deps.db.downloadImage(path, join(worktree, file));
    images[path] = file;
  }
  return images;
}

/** The `tiistai-shot` command on Claude's PATH. */
function screenshotBin(deps: JobDeps, runDir: string): string {
  const bin = join(runDir, "bin");
  mkdirSync(bin, { recursive: true });
  const script = join(bin, "tiistai-shot");
  writeFileSync(
    script,
    `#!/bin/sh\nexec ${quote(join(deps.selfDir, "node_modules/.bin/tsx"))} ${quote(join(deps.selfDir, "scripts/claude-runner/screenshot.ts"))} "$@"\n`,
  );
  chmodSync(script, 0o755);
  return bin;
}

async function commitLeftovers(worktree: string, key: string) {
  if (!(await git(worktree, "status", "--porcelain"))) return;
  await git(worktree, "add", "-A");
  await git(worktree, "-c", "user.name=Claude", "-c", "user.email=noreply@anthropic.com", "commit", "-q", "-m", `${key}: keskeneräiset muutokset`);
}

// ---------------------------------------------------------------------------
// Small state helpers
// ---------------------------------------------------------------------------

async function fail(deps: JobDeps, ticketId: string, error: string) {
  await deps.previews.stop(ticketId);
  await deps.db.setTicket(ticketId, {
    claude_state: "failed",
    claude_input_kind: null,
    claude_error: error.slice(0, 4000),
    preview_port: null,
  });
}

async function needsInput(
  deps: JobDeps,
  ticketId: string,
  kind: "question" | "migration" | "merge_conflict" | "checks_failed",
  message?: string,
) {
  await deps.previews.stop(ticketId);
  await deps.db.setTicket(ticketId, {
    claude_state: "needs_input",
    claude_input_kind: kind,
    claude_error: "",
    preview_port: null,
  });
  if (message) await deps.db.addMessage(ticketId, "runner", message);
}

/** Runs a job body; anything thrown becomes a failed ticket with the message. */
async function guarded(deps: JobDeps, ticketId: string, body: () => Promise<void>) {
  try {
    await body();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await deps.db.failOpenRuns(ticketId, message).catch(() => {});
    await fail(deps, ticketId, message).catch(() => {});
  }
}

/** Messages since Claude last reported: the developer's, and with `runner` the runner's too. */
function sinceClaude(ctx: TicketContext, authors: ("developer" | "runner")[]): string {
  const lastClaude = ctx.messages.findLastIndex((m) => m.author === "claude");
  return ctx.messages
    .slice(lastClaude + 1)
    .filter((m) => (authors as string[]).includes(m.author))
    .map((m) => m.body)
    .join("\n\n");
}

/** What a run after a stop says to Claude: the conflict or failed checks, or the developer's reply. */
function followUpFor(ctx: TicketContext): FollowUp {
  const kind = ctx.ticket.claude_input_kind;
  if (kind === "merge_conflict" || kind === "checks_failed") {
    return { kind: "fix_conflict", body: sinceClaude(ctx, ["runner", "developer"]) };
  }
  return { kind: "reply", body: sinceClaude(ctx, ["developer"]) || "Jatka." };
}

/** The ticket after an abort: requeued when the runner is stopping, else cancelled. */
async function stopForAbort(deps: JobDeps, ticketId: string, signal: AbortSignal) {
  await deps.previews.stop(ticketId);
  if (signal.reason === "shutdown") {
    await deps.db.setTicket(ticketId, {
      claude_state: "queued",
      claude_request: "run",
      claude_requested_at: deps.now().toISOString(),
      preview_port: null,
    });
  } else {
    await deps.db.setTicket(ticketId, { claude_state: "cancelled", claude_input_kind: null, preview_port: null });
  }
}

async function startPreview(deps: JobDeps, ctx: TicketContext, worktree: string): Promise<number | null> {
  if (!ctx.settings.preview_command) return null;
  try {
    return await deps.previews.start(ctx.ticket.id, {
      cwd: worktree,
      command: ctx.settings.preview_command,
      env: await previewEnv(deps, ctx),
      loopbackOnly: true,
    });
  } catch (error) {
    await deps.db.addMessage(ctx.ticket.id, "runner", `Esikatselu ei käynnistynyt: ${(error as Error).message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Build: first run, replies, and the run after a migration
// ---------------------------------------------------------------------------

export function buildJob(deps: JobDeps, ticketId: string, signal: AbortSignal, followUp?: FollowUp): Promise<void> {
  return guarded(deps, ticketId, () => build(deps, ticketId, signal, followUp));
}

async function build(deps: JobDeps, ticketId: string, signal: AbortSignal, followUp?: FollowUp) {
  const ctx = await deps.db.loadTicketContext(ticketId);
  const { settings, ticket } = ctx;
  const cap = Number(ticket.claude_cost_cap ?? settings.default_cost_cap);
  const budget = Math.round((cap - ctx.spent) * 100) / 100;
  if (budget <= 0) return fail(deps, ticketId, BUDGET_HIT);
  if (signal.aborted) return stopForAbort(deps, ticketId, signal);

  const worktree = worktreeOf(deps, ctx);
  const runDir = runDirOf(deps, ctx);
  mkdirSync(runDir, { recursive: true });
  const branch = branchOf(ctx);
  if (ownsBranchField(ctx) && ticket.branch !== branch) await deps.db.setTicket(ticketId, { branch });
  const images = await prepareWorktree(deps, ctx, worktree);

  if (settings.install_command) {
    const install = await sh(worktree, settings.install_command, safeVars(settings));
    if (install.code !== 0) return fail(deps, ticketId, `Asennus epäonnistui:\n${tail(install.output)}`);
  }
  if (signal.aborted) return stopForAbort(deps, ticketId, signal);

  const port = await startPreview(deps, ctx, worktree);

  // Claude's environment: no project secrets; the screenshot command on PATH.
  const env = { ...processEnv(settings), ...NO_PUSH };
  if (port) {
    env.PATH = `${screenshotBin(deps, runDir)}:${env.PATH ?? ""}`;
    env.TIISTAI_PREVIEW = `http://localhost:${port}`;
    env.TIISTAI_SHOTS = join(worktree, SHOTS);
    if (settings.preview_sign_in === "supabase") env.TIISTAI_PREVIEW_SIGN_IN = "1";
  }

  const settingsPath = writeRunSettings(runDir, deps.selfDir, {
    worktree,
    forbiddenPaths: [settings.local_folder, join(deps.cfg.home, "config.env"), runDir, secretsPath(settings) ?? ""].filter(
      Boolean,
    ),
    applyCommand: settings.migration_apply_command,
  });

  const sessionId = ticket.claude_session_id;
  const reply = followUp ?? (sessionId ? followUpFor(ctx) : null);
  const prompt =
    reply && sessionId
      ? followUpPrompt(reply.kind, reply.body, settings.base_branch)
      : buildPrompt(ctx, {
          imageFiles: images,
          screenshotCommand: port ? "tiistai-shot" : null,
          checkCommands: settings.check_commands,
          migrationsFolder: settings.migrations_folder,
        });
  const model = (ticket.claude_model ?? settings.default_model) as ClaudeModel;
  if (signal.aborted) return stopForAbort(deps, ticketId, signal);

  const runId = await deps.db.startRun(ticketId, sessionId ? "followup" : "build", model);
  const beat = setInterval(() => void deps.db.heartbeat([ticketId]).catch(() => {}), HEARTBEAT_MS);
  let result: ClaudeResult;
  try {
    result = await deps.claude({
      cwd: worktree,
      args: claudeArgs({ model, budgetUsd: budget, sessionId: reply && sessionId ? sessionId : null, settingsPath }),
      prompt,
      env,
      signal,
    });
  } finally {
    clearInterval(beat);
  }

  // A resumed session reports cumulative cost and tokens (measured on the CLI); record this run's share.
  const usage = { ...result.usage };
  if (result.sessionId && result.sessionId === sessionId) {
    const earlier = ctx.runCosts.filter((r) => r.session_id === sessionId);
    for (const key of ["cost_usd", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"] as const) {
      usage[key] = Math.max(0, usage[key] - earlier.reduce((s, r) => s + r[key], 0));
    }
  }
  const finish = (state: "succeeded" | "failed" | "cancelled", error = "") =>
    deps.db.finishRun(runId, { ...usage, state, error, session_id: result.sessionId, ended_at: deps.now().toISOString() });

  switch (result.stop) {
    case "usage_limit":
      await finish("cancelled", "Käyttöraja täynnä");
      await deps.previews.stop(ticketId);
      await deps.db.setTicket(ticketId, {
        claude_state: "queued",
        claude_request: "run",
        claude_requested_at: deps.now().toISOString(),
        claude_paused_until: (result.resetsAt ?? new Date(deps.now().getTime() + 30 * 60_000)).toISOString(),
        preview_port: null,
      });
      return;
    case "cancelled":
      // A shutdown (restart, logout) requeues: the ticket is picked up again on the next start.
      await finish("cancelled", signal.reason === "shutdown" ? "Ajuri pysähtyi, jatkuu" : "Peruttu");
      return stopForAbort(deps, ticketId, signal);
    case "budget":
      await finish("failed", BUDGET_HIT);
      return fail(deps, ticketId, BUDGET_HIT);
    case "error":
      await finish("failed", result.error);
      return fail(deps, ticketId, result.error || "Claude epäonnistui");
  }
  await finish("succeeded");
  await deps.db.setTicket(ticketId, { claude_session_id: result.sessionId });
  await report(deps, ctx, worktree, result, port);
}

/** After a successful run: checks, screenshots, migrations, the report, the next state. */
async function report(deps: JobDeps, ctx: TicketContext, worktree: string, result: ClaudeResult, port: number | null) {
  const { settings } = ctx;
  const ticketId = ctx.ticket.id;
  const parsed = result.report!;
  await commitLeftovers(worktree, ctx.key);

  const checks = await runChecks(worktree, settings.check_commands, safeVars(settings));

  const screenshots: ClaudeReport["screenshots"] = [];
  for (const shot of parsed.screenshots) {
    const file = resolve(worktree, shot.file);
    if (relative(worktree, file).startsWith("..") || !existsSync(file)) continue;
    screenshots.push({ path: await deps.db.uploadImage(file), caption: shot.caption });
  }

  let migrationSql: string | null = null;
  let pending: string[] = [];
  if (settings.migrations_folder) {
    const files = await newMigrationFiles(worktree, settings.base_branch, settings.migrations_folder);
    const applied = appliedMigrations(ctx.messages);
    pending = files.filter((f) => !applied.includes(f));
    if (files.length) {
      migrationSql = files.map((f) => `-- ${f}\n${readFileSync(join(worktree, f), "utf8").trimEnd()}`).join("\n\n");
    }
  }

  const full: ClaudeReport = {
    brief: parsed.brief,
    problems: parsed.problems,
    how_to_test: parsed.how_to_test,
    screenshots,
    checks,
    migration_sql: migrationSql,
    destructive: parsed.destructive,
    question: parsed.question,
    preview_path: settings.preview_path,
  };
  await deps.db.addMessage(ticketId, "claude", parsed.question ?? parsed.brief, full);

  if (parsed.question) return needsInput(deps, ticketId, "question");
  if (pending.length) return needsInput(deps, ticketId, "migration");
  await deps.db.setTicket(ticketId, {
    claude_state: "review",
    claude_input_kind: null,
    claude_error: "",
    claude_paused_until: null,
    preview_port: port,
  });
}

// ---------------------------------------------------------------------------
// Migration approval
// ---------------------------------------------------------------------------

async function withLock(locks: Map<string, Promise<void>>, key: string, body: () => Promise<void>) {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = previous.then(() => new Promise<void>((r) => (release = r)));
  locks.set(key, mine);
  await previous;
  try {
    await body();
  } finally {
    release();
    if (locks.get(key) === mine) locks.delete(key);
  }
}

export function applyMigrationJob(deps: JobDeps, ticketId: string, signal: AbortSignal): Promise<void> {
  return guarded(deps, ticketId, async () => {
    const ctx = await deps.db.loadTicketContext(ticketId);
    const { settings } = ctx;
    const worktree = worktreeOf(deps, ctx);
    if (!settings.migration_apply_command) {
      return needsInput(deps, ticketId, "migration", "Projektille ei ole asetettu migraation ajokomentoa.");
    }
    if (signal.aborted) return stopForAbort(deps, ticketId, signal);
    let ok = true;
    await withLock(migrationLocks, ctx.project.id, async () => {
      const files = await newMigrationFiles(worktree, settings.base_branch, settings.migrations_folder);
      const applied = appliedMigrations(ctx.messages);
      const env = fullSecrets(settings);
      for (const file of files.filter((f) => !applied.includes(f))) {
        const command = settings.migration_apply_command.replaceAll("{file}", quote(join(worktree, file)));
        const run = await sh(worktree, command, env);
        if (run.code !== 0) {
          ok = false;
          await needsInput(deps, ticketId, "migration", `Migraatio epäonnistui: ${file}\n\n${tail(run.output)}`);
          return;
        }
        await deps.db.addMessage(ticketId, "runner", `${MIGRATION_APPLIED}${file}`);
      }
    });
    if (ok) await build(deps, ticketId, signal, { kind: "after_migration", body: "" });
  });
}

// ---------------------------------------------------------------------------
// Merge, reject, preview
// ---------------------------------------------------------------------------

function failedChecksMessage(checks: { command: string; ok: boolean; output_tail: string }[]): string {
  return [
    "Tarkistukset epäonnistuivat ennen yhdistämistä:",
    ...checks.filter((c) => !c.ok).map((c) => `$ ${c.command}\n${c.output_tail}`),
  ].join("\n\n");
}

const MERGE_ATTEMPTS = 3;

export function mergeJob(deps: JobDeps, ticketId: string): Promise<void> {
  return guarded(deps, ticketId, async () => {
    const ctx = await deps.db.loadTicketContext(ticketId);
    await withLock(mergeLocks, ctx.project.id, () => merge(deps, ctx));
  });
}

/** Rebase on fresh main, install, check, push; if main moved meanwhile, all of it again. */
async function merge(deps: JobDeps, ctx: TicketContext) {
  const { settings } = ctx;
  const ticketId = ctx.ticket.id;
  const worktree = worktreeOf(deps, ctx);
  await deps.previews.stop(ticketId);
  await deps.db.setTicket(ticketId, { preview_port: null });
  if (!existsSync(worktree)) return fail(deps, ticketId, "Tiketin työkopiota ei löydy.");

  let lastPush = "";
  for (let attempt = 1; attempt <= MERGE_ATTEMPTS; attempt++) {
    const rebased = await rebaseOnBase(worktree, settings.base_branch);
    if (!rebased.ok) return needsInput(deps, ticketId, "merge_conflict", `Yhdistäminen ei onnistunut. ${rebased.conflict}`);

    if (settings.install_command) {
      const install = await sh(worktree, settings.install_command, safeVars(settings));
      if (install.code !== 0) return needsInput(deps, ticketId, "checks_failed", `Asennus epäonnistui:\n${tail(install.output)}`);
    }
    const checks = await runChecks(worktree, settings.check_commands, safeVars(settings));
    if (checks.some((c) => !c.ok)) return needsInput(deps, ticketId, "checks_failed", failedChecksMessage(checks));

    const pushed = await pushToBase(worktree, settings.base_branch);
    if (pushed.ok) {
      const sha = await headSha(worktree);
      await removeWorktree(settings.local_folder, worktree, branchOf(ctx));
      await deps.db.setTicket(ticketId, {
        claude_state: "merged",
        claude_input_kind: null,
        claude_error: "",
        preview_port: null,
      });
      await deps.db.addMessage(ticketId, "runner", `Yhdistetty mainiin ${sha}`);
      return;
    }
    lastPush = pushed.output;
  }
  return needsInput(deps, ticketId, "checks_failed", `Main muuttui kesken yhdistämisen, yritä uudelleen.\n\n${tail(lastPush)}`);
}

export function rejectJob(deps: JobDeps, ticketId: string): Promise<void> {
  return guarded(deps, ticketId, async () => {
    const ctx = await deps.db.loadTicketContext(ticketId);
    await deps.previews.stop(ticketId);
    if (ctx.settings.local_folder) {
      await removeWorktree(ctx.settings.local_folder, worktreeOf(deps, ctx), branchOf(ctx));
    }
    await deps.db.setTicket(ticketId, {
      claude_state: "cancelled",
      claude_input_kind: null,
      claude_error: "",
      preview_port: null,
      // The branch and its session are gone: a new run starts from the ticket again.
      claude_session_id: null,
      ...(ownsBranchField(ctx) ? { branch: "" } : {}),
    });
    await deps.db.addMessage(ticketId, "runner", "Hylätty: haara ja työkopio poistettu.");
  });
}

export async function previewJob(deps: JobDeps, ticketId: string): Promise<void> {
  try {
    const ctx = await deps.db.loadTicketContext(ticketId);
    const worktree = worktreeOf(deps, ctx);
    if (!existsSync(worktree)) {
      await deps.db.addMessage(ticketId, "runner", "Esikatselua ei voi käynnistää: työkopio puuttuu.");
      return;
    }
    const port = await startPreview(deps, ctx, worktree);
    await deps.db.setTicket(ticketId, { preview_port: port });
  } catch (error) {
    await deps.db.addMessage(ticketId, "runner", `Esikatselu ei käynnistynyt: ${(error as Error).message}`).catch(() => {});
  }
}
