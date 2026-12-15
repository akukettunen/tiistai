/**
 * What the runner does for each request: build (first run and replies),
 * apply an approved migration, merge, reject, start a preview. Jobs never
 * throw: every failure ends in a ticket state the developer can see.
 *
 * A project is one repo (its folder) or a folder of repos. Either way the
 * jobs work on its units (repoUnits): each gets a worktree on the ticket's
 * branch. With one repo the ticket's folder is that worktree; with several,
 * the ticket's folder holds a worktree per repo and Claude works in it.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  DEPLOY_WATCHING,
  NO_PREVIEWS,
  previewFields,
  MIGRATION_APPLIED,
  REJECTED,
  REPO_DEFAULTS,
  allRepoUnits,
  appliedMigrations,
  branchName,
  isMultiRepo,
  repoUnits,
  type ClaudeCheck,
  type ClaudeModel,
  type ClaudeReport,
  type RepoUnit,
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
  hasCommitsAhead,
  headSha,
  newMigrationFiles,
  pushToBase,
  rebaseOnBase,
  removeWorktree,
} from "./git";
import { writeRunSettings } from "./guard-hook";
import type { DeployWatch } from "./deploys";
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
  /** Follows the deploy of a merged commit (Amplify); absent in tests that do not care. */
  deploys?: { add: (watch: DeployWatch) => void };
};

type FollowUp = { kind: "reply" | "after_migration" | "fix_conflict"; body: string };

const BUDGET_HIT = "Kustannusraja täyttyi";
const HEARTBEAT_MS = 30_000;
const SHOTS = ".claude-shots";
const IMAGES = ".claude-images";

export const NOT_A_REPO =
  "Kansio ei ole git-repo. Valitse projektin asetuksista repon kansio, tai kansio jossa repot ovat.";
const NO_REPOS = "Yhtään repoa ei ole valittu Claudelle. Valitse projektin asetuksista, mitä repoja Claude saa muuttaa.";

/** Per project: the migration apply that runs now; the next one waits for it. */
export const migrationLocks = new Map<string, Promise<void>>();
/** Per project: one merge at a time, so every push was checked on what it lands on. */
export const mergeLocks = new Map<string, Promise<void>>();

// ---------------------------------------------------------------------------
// Paths and environments
// ---------------------------------------------------------------------------

/** The ticket's folder: Claude's working directory. */
function ticketDirOf(deps: JobDeps, ctx: TicketContext): string {
  return join(deps.cfg.home, "worktrees", ctx.project.key, ctx.key);
}

/** A repo's worktree inside the ticket's folder (the folder itself for a single-repo project). */
function worktreeOf(ticketDir: string, unit: RepoUnit): string {
  return unit.name ? join(ticketDir, unit.name) : ticketDir;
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

/** A path inside the ticket's folder for a repo's file: `backend/x.sql`, or just `x.sql` with one repo. */
function inRepo(unit: RepoUnit, file: string): string {
  return unit.name ? `${unit.name}/${file}` : file;
}

/** Git config for every process that runs Claude's code: pushing to origin goes nowhere. */
const NO_PUSH: Record<string, string> = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "remote.origin.pushurl",
  GIT_CONFIG_VALUE_0: "file:///dev/null/push-denied",
};

function secretsPath(unit: RepoUnit): string | null {
  if (!unit.secrets_file) return null;
  return isAbsolute(unit.secrets_file) ? unit.secrets_file : join(unit.dir, unit.secrets_file);
}

/** The repo's secrets file, in full. Only previews, screenshots and migrations get this. */
function fullSecrets(unit: RepoUnit): EnvVars {
  const path = secretsPath(unit);
  return path && existsSync(path) ? parseEnvFile(readFileSync(path, "utf8")) : {};
}

/** What Claude, installs and checks get: the secrets file minus secret_vars. */
function safeVars(unit: RepoUnit): EnvVars {
  return { ...filterEnv(fullSecrets(unit), unit.secret_vars), ...NO_PUSH };
}

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The runner's own environment minus every repo's secret variables. */
function processEnv(units: RepoUnit[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  for (const unit of units) for (const name of unit.secret_vars) delete env[name];
  return env;
}

/**
 * Everything that may hold project secrets: every repo, switched on or not,
 * and the top-level fields (left over when a project became multi-repo).
 */
function secretHolders(settings: RunnerSettings): RepoUnit[] {
  const topLevel: RepoUnit = {
    ...REPO_DEFAULTS,
    dir: settings.local_folder,
    secrets_file: settings.secrets_file,
    secret_vars: settings.secret_vars,
  };
  return [topLevel, ...allRepoUnits(settings)];
}

/** The repo whose app the ticket's preview runs: the first with a preview command. */
function previewUnit(units: RepoUnit[]): RepoUnit | null {
  return units.find((u) => u.preview_command) ?? null;
}

async function previewEnv(deps: JobDeps, settings: RunnerSettings, unit: RepoUnit): Promise<EnvVars> {
  const env = fullSecrets(unit);
  if (settings.preview_sign_in === "supabase") env.PREVIEW_SIGN_IN_EMAIL = await deps.db.ownerEmail();
  return env;
}

/** The project's repos for this run; throws in words when there is nothing to work on. */
function unitsOf(settings: RunnerSettings): RepoUnit[] {
  const units = repoUnits(settings);
  if (units.length === 0) throw new Error(NO_REPOS);
  return units;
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

/** A worktree for every repo with its safe env file, and the ticket's images; returns the image map. */
async function prepareWorktrees(
  deps: JobDeps,
  ctx: TicketContext,
  ticketDir: string,
  units: RepoUnit[],
): Promise<Record<string, string>> {
  const multi = isMultiRepo(ctx.settings);
  if (multi) mkdirSync(ticketDir, { recursive: true });
  for (const unit of units) {
    if (!existsSync(join(unit.dir, ".git"))) {
      throw new Error(multi ? `${unit.name}: kansiota ei löydy tai se ei ole git-repo (${unit.dir}).` : NOT_A_REPO);
    }
    const worktree = worktreeOf(ticketDir, unit);
    try {
      await ensureWorktree(unit.dir, worktree, branchOf(ctx), unit.base_branch);
    } catch (error) {
      throw new Error(`${multi ? `${unit.name}: ` : ""}${(error as Error).message}`);
    }

    // With one repo, screenshots and images live in its worktree and stay out of git.
    const local: string[] = multi ? [] : [`${SHOTS}/`, `${IMAGES}/`];
    const secrets = secretsPath(unit);
    if (secrets) {
      const inside = isAbsolute(unit.secrets_file) ? basename(secrets) : unit.secrets_file;
      const target = join(worktree, inside);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, formatEnvFile(safeVars(unit)), { mode: 0o600 });
      local.push(inside);
    }
    if (local.length) await excludeLocally(worktree, local);
  }

  const images: Record<string, string> = {};
  const paths = ticketImagePaths(ctx.ticket.description);
  if (paths.length) mkdirSync(join(ticketDir, IMAGES), { recursive: true });
  for (const path of paths) {
    const file = join(IMAGES, basename(path));
    await deps.db.downloadImage(path, join(ticketDir, file));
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

/**
 * Commits what Claude left uncommitted. With several repos, only in repos
 * Claude committed to: a repo with nothing but stray files (a lockfile the
 * install rewrote) is not made "changed"; its files are only reported.
 */
async function commitClaudeWork(ctx: TicketContext, ticketDir: string, units: RepoUnit[]): Promise<string[]> {
  if (!isMultiRepo(ctx.settings)) {
    await commitLeftovers(worktreeOf(ticketDir, units[0]), ctx.key);
    return [];
  }
  const notes: string[] = [];
  for (const unit of units) {
    const worktree = worktreeOf(ticketDir, unit);
    if (await hasCommitsAhead(worktree, unit.base_branch)) {
      await commitLeftovers(worktree, ctx.key);
      continue;
    }
    const stray = await git(worktree, "status", "--porcelain");
    if (stray) {
      const files = stray.split("\n").map((line) => line.slice(3));
      notes.push(`${unit.name}: muutoksia, joita ei commitoitu eikä yhdistetä (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", …" : ""}).`);
    }
  }
  return notes;
}

/** The repos the branch changes. With one repo, always that repo (as before). */
async function changedUnits(ctx: TicketContext, ticketDir: string, units: RepoUnit[]): Promise<RepoUnit[]> {
  if (!isMultiRepo(ctx.settings)) return units;
  const changed: RepoUnit[] = [];
  for (const unit of units) {
    const worktree = worktreeOf(ticketDir, unit);
    if (existsSync(worktree) && (await hasCommitsAhead(worktree, unit.base_branch))) changed.push(unit);
  }
  return changed;
}

/** Runs each repo's checks in its worktree; in a multi-repo project each result names its repo. */
async function checkUnits(ctx: TicketContext, ticketDir: string, units: RepoUnit[]): Promise<ClaudeCheck[]> {
  const multi = isMultiRepo(ctx.settings);
  const results: ClaudeCheck[] = [];
  for (const unit of units) {
    const checks = await runChecks(worktreeOf(ticketDir, unit), unit.check_commands, safeVars(unit));
    results.push(...(multi ? checks.map((c) => ({ repo: unit.name, ...c })) : checks));
  }
  return results;
}

/** New migration files of every repo, as paths in the ticket's folder (`backend/supabase/…`). */
async function migrationFiles(ticketDir: string, units: RepoUnit[]): Promise<{ unit: RepoUnit; file: string; key: string }[]> {
  const found: { unit: RepoUnit; file: string; key: string }[] = [];
  for (const unit of units) {
    if (!unit.migrations_folder) continue;
    const worktree = worktreeOf(ticketDir, unit);
    if (!existsSync(worktree)) continue;
    for (const file of await newMigrationFiles(worktree, unit.base_branch, unit.migrations_folder)) {
      found.push({ unit, file, key: inRepo(unit, file) });
    }
  }
  return found;
}

/** Removes every repo's worktree and branch (switched off or not), and the ticket's folder. */
async function removeAll(ctx: TicketContext, ticketDir: string) {
  for (const unit of allRepoUnits(ctx.settings)) {
    if (existsSync(join(unit.dir, ".git"))) await removeWorktree(unit.dir, worktreeOf(ticketDir, unit), branchOf(ctx));
  }
  if (isMultiRepo(ctx.settings)) rmSync(ticketDir, { recursive: true, force: true });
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
    ...NO_PREVIEWS,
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
    ...NO_PREVIEWS,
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
      ...NO_PREVIEWS,
    });
  } else {
    await deps.db.setTicket(ticketId, { claude_state: "cancelled", claude_input_kind: null, ...NO_PREVIEWS });
  }
}

async function startPreview(deps: JobDeps, ctx: TicketContext, ticketDir: string, units: RepoUnit[]): Promise<number | null> {
  const unit = previewUnit(units);
  if (!unit) return null;
  await startPreviews(deps, ctx, ticketDir, [unit]);
  return deps.previews.ports(ctx.ticket.id)[unit.name] ?? null;
}

/** The apps to preview: each changed repo with a preview command, else the first repo that has one. */
function previewTargets(units: RepoUnit[], changed: RepoUnit[]): RepoUnit[] {
  const own = changed.filter((u) => u.preview_command);
  if (own.length) return own;
  const first = previewUnit(units);
  return first ? [first] : [];
}

/** Starts these repos' previews (a running one is kept); a failure is told in the ticket. Returns all running ones. */
/**
 * Starts the targets' previews side by side. `onReady` gets the ports so far
 * each time one is up, so a fast app need not wait for a slow build.
 */
async function startPreviews(
  deps: JobDeps,
  ctx: TicketContext,
  ticketDir: string,
  targets: RepoUnit[],
  onReady?: (ports: Record<string, number>) => Promise<void>,
): Promise<Record<string, number>> {
  const multi = isMultiRepo(ctx.settings);
  let reported = Promise.resolve();
  const ready = new Set<number>();
  await Promise.all(
    targets.map(async (unit) => {
      try {
        const port = await deps.previews.start(ctx.ticket.id, {
          cwd: worktreeOf(ticketDir, unit),
          command: unit.preview_command,
          env: await previewEnv(deps, ctx.settings, unit),
          loopbackOnly: true,
          repo: unit.name,
        });
        ready.add(port);
        if (onReady) {
          // One report at a time, each with every port up so far.
          // A preview still building has a port already: only ready ones are shown.
          const upNow = () =>
            Object.fromEntries(Object.entries(deps.previews.ports(ctx.ticket.id)).filter(([, p]) => ready.has(p)));
          reported = reported.then(() => onReady(upNow()));
          await reported;
        }
      } catch (error) {
        const who = multi ? `${unit.name}: ` : "";
        await deps.db.addMessage(ctx.ticket.id, "runner", `${who}Esikatselu ei käynnistynyt: ${(error as Error).message}`);
      }
    }),
  );
  return deps.previews.ports(ctx.ticket.id);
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

  const units = unitsOf(settings);
  const multi = isMultiRepo(settings);
  const ticketDir = ticketDirOf(deps, ctx);
  const runDir = runDirOf(deps, ctx);
  mkdirSync(runDir, { recursive: true });
  const branch = branchOf(ctx);
  if (ownsBranchField(ctx) && ticket.branch !== branch) await deps.db.setTicket(ticketId, { branch });
  const images = await prepareWorktrees(deps, ctx, ticketDir, units);

  for (const unit of units) {
    if (!unit.install_command) continue;
    const install = await sh(worktreeOf(ticketDir, unit), unit.install_command, safeVars(unit));
    if (install.code !== 0) {
      return fail(deps, ticketId, `${multi ? `${unit.name}: ` : ""}Asennus epäonnistui:\n${tail(install.output)}`);
    }
  }
  if (signal.aborted) return stopForAbort(deps, ticketId, signal);

  const port = await startPreview(deps, ctx, ticketDir, units);

  // Claude's environment: no project secrets; the screenshot command on PATH.
  const holders = secretHolders(settings);
  const env = { ...processEnv(holders), ...NO_PUSH };
  if (port) {
    env.PATH = `${screenshotBin(deps, runDir)}:${env.PATH ?? ""}`;
    env.TIISTAI_PREVIEW = `http://localhost:${port}`;
    env.TIISTAI_SHOTS = join(ticketDir, SHOTS);
    if (settings.preview_sign_in === "supabase") env.TIISTAI_PREVIEW_SIGN_IN = "1";
  }

  const settingsPath = writeRunSettings(runDir, deps.selfDir, {
    worktree: ticketDir,
    forbiddenPaths: [
      settings.local_folder,
      join(deps.cfg.home, "config.env"),
      runDir,
      ...holders.map((u) => secretsPath(u) ?? ""),
    ].filter(Boolean),
    applyCommands: allRepoUnits(settings).map((u) => u.migration_apply_command).filter(Boolean),
    baseBranches: [...new Set(allRepoUnits(settings).map((u) => u.base_branch))],
  });

  const sessionId = ticket.claude_session_id;
  const reply = followUp ?? (sessionId ? followUpFor(ctx) : null);
  const prompt =
    reply && sessionId
      ? followUpPrompt(
          reply.kind,
          reply.body,
          units[0].base_branch,
          multi ? units.map((u) => ({ name: u.name, base_branch: u.base_branch })) : undefined,
        )
      : buildPrompt(ctx, {
          imageFiles: images,
          screenshotCommand: port ? "tiistai-shot" : null,
          checkCommands: multi ? [] : units[0].check_commands,
          migrationsFolder: multi ? "" : units[0].migrations_folder,
          repos: multi
            ? units.map((u) => ({
                name: u.name,
                base_branch: u.base_branch,
                check_commands: u.check_commands,
                migrations_folder: u.migrations_folder,
              }))
            : undefined,
        });
  const model = (ticket.claude_model ?? settings.default_model) as ClaudeModel;
  if (signal.aborted) return stopForAbort(deps, ticketId, signal);

  const runId = await deps.db.startRun(ticketId, sessionId ? "followup" : "build", model);
  const beat = setInterval(() => void deps.db.heartbeat([ticketId]).catch(() => {}), HEARTBEAT_MS);
  let result: ClaudeResult;
  try {
    result = await deps.claude({
      cwd: ticketDir,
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
        ...NO_PREVIEWS,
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
  await report(deps, ctx, ticketDir, units, result);
}

/** After a successful run: checks, screenshots, migrations, the report, the next state. */
async function report(
  deps: JobDeps,
  ctx: TicketContext,
  ticketDir: string,
  units: RepoUnit[],
  result: ClaudeResult,
) {
  const ticketId = ctx.ticket.id;
  const parsed = result.report!;
  const strayNotes = await commitClaudeWork(ctx, ticketDir, units);

  const changed = await changedUnits(ctx, ticketDir, units);
  const checks = await checkUnits(ctx, ticketDir, changed);

  const screenshots: ClaudeReport["screenshots"] = [];
  for (const shot of parsed.screenshots) {
    const file = resolve(ticketDir, shot.file);
    if (relative(ticketDir, file).startsWith("..") || !existsSync(file)) continue;
    screenshots.push({ path: await deps.db.uploadImage(file), caption: shot.caption });
  }

  const files = await migrationFiles(ticketDir, units);
  const applied = appliedMigrations(ctx.messages);
  const pending = files.filter((f) => !applied.includes(f.key));
  const migrationSql = files.length
    ? files
        .map((f) => `-- ${f.key}\n${readFileSync(join(worktreeOf(ticketDir, f.unit), f.file), "utf8").trimEnd()}`)
        .join("\n\n")
    : null;

  const full: ClaudeReport = {
    brief: parsed.brief,
    problems: [...parsed.problems, ...strayNotes],
    how_to_test: parsed.how_to_test,
    screenshots,
    checks,
    migration_sql: migrationSql,
    destructive: parsed.destructive,
    question: parsed.question,
    preview_path: previewUnit(units)?.preview_path ?? ctx.settings.preview_path,
    ...(isMultiRepo(ctx.settings) ? { changed_repos: changed.map((u) => ({ name: u.name, base_branch: u.base_branch })) } : {}),
  };
  await deps.db.addMessage(ticketId, "claude", parsed.question ?? parsed.brief, full);

  if (parsed.question) return needsInput(deps, ticketId, "question");
  if (pending.length) return needsInput(deps, ticketId, "migration");
  // Fresh previews for the review: a preview that serves a build (not a dev server) must show Claude's final code.
  await deps.previews.stop(ticketId);
  const ports = await startPreviews(deps, ctx, ticketDir, previewTargets(units, changed));
  await deps.db.setTicket(ticketId, {
    claude_state: "review",
    claude_input_kind: null,
    claude_error: "",
    claude_paused_until: null,
    ...previewFields(ports),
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
    const units = unitsOf(ctx.settings);
    const ticketDir = ticketDirOf(deps, ctx);
    if (signal.aborted) return stopForAbort(deps, ticketId, signal);
    let ok = true;
    await withLock(migrationLocks, ctx.project.id, async () => {
      const applied = appliedMigrations(ctx.messages);
      const pending = (await migrationFiles(ticketDir, units)).filter((f) => !applied.includes(f.key));
      const missing = pending.find((f) => !f.unit.migration_apply_command);
      if (missing) {
        ok = false;
        const where = missing.unit.name ? ` (${missing.unit.name})` : "";
        await needsInput(deps, ticketId, "migration", `Projektille${where} ei ole asetettu migraation ajokomentoa.`);
        return;
      }
      for (const { unit, file, key } of pending) {
        const worktree = worktreeOf(ticketDir, unit);
        const command = unit.migration_apply_command.replaceAll("{file}", quote(join(worktree, file)));
        const run = await sh(worktree, command, fullSecrets(unit));
        if (run.code !== 0) {
          ok = false;
          await needsInput(deps, ticketId, "migration", `Migraatio epäonnistui: ${key}\n\n${tail(run.output)}`);
          return;
        }
        await deps.db.addMessage(ticketId, "runner", `${MIGRATION_APPLIED}${key}`);
      }
    });
    if (ok) await build(deps, ticketId, signal, { kind: "after_migration", body: "" });
  });
}

// ---------------------------------------------------------------------------
// Merge, reject, preview
// ---------------------------------------------------------------------------

function failedChecksMessage(checks: ClaudeCheck[]): string {
  return [
    "Tarkistukset epäonnistuivat ennen yhdistämistä:",
    ...checks.filter((c) => !c.ok).map((c) => `${c.repo ? `${c.repo}: ` : ""}$ ${c.command}\n${c.output_tail}`),
  ].join("\n\n");
}

const MERGE_ATTEMPTS = 3;

export function mergeJob(deps: JobDeps, ticketId: string): Promise<void> {
  return guarded(deps, ticketId, async () => {
    const ctx = await deps.db.loadTicketContext(ticketId);
    await withLock(mergeLocks, ctx.project.id, () => merge(deps, ctx));
  });
}

/**
 * Every changed repo: rebase on its fresh deploy branch, install, check; only
 * when all pass, push them (repos with migrations first). If a deploy branch
 * moved meanwhile, the repos not yet pushed go round again.
 */
async function merge(deps: JobDeps, ctx: TicketContext) {
  const ticketId = ctx.ticket.id;
  const multi = isMultiRepo(ctx.settings);
  const units = unitsOf(ctx.settings);
  const ticketDir = ticketDirOf(deps, ctx);
  await deps.previews.stop(ticketId);
  await deps.db.setTicket(ticketId, { ...NO_PREVIEWS });
  if (!existsSync(ticketDir)) return fail(deps, ticketId, "Tiketin työkopiota ei löydy.");

  if (multi) {
    const off = allRepoUnits(ctx.settings).filter((u) => !u.enabled);
    const offChanged = await changedUnits(ctx, ticketDir, off);
    if (offChanged.length) {
      const names = offChanged.map((u) => u.name).join(", ");
      return needsInput(
        deps,
        ticketId,
        "checks_failed",
        `Claude muutti repoa ${names}, mutta se on nyt pois päältä projektin asetuksissa. Ota se takaisin käyttöön ja yhdistä, tai hylkää tiketti.`,
      );
    }
  }
  const changed = await changedUnits(ctx, ticketDir, units);
  if (changed.length === 0) return needsInput(deps, ticketId, "checks_failed", "Mikään repo ei muuttunut: yhdistettävää ei ole.");
  // Repos with migrations first: the database side lands before the apps that use it.
  const order = [...changed.filter((u) => u.migrations_folder), ...changed.filter((u) => !u.migrations_folder)];
  const pushed: { unit: RepoUnit; sha: string }[] = [];
  const label = (unit: RepoUnit) => (multi ? `${unit.name}: ` : "");

  let lastPush = "";
  for (let attempt = 1; attempt <= MERGE_ATTEMPTS; attempt++) {
    const todo = order.filter((u) => !pushed.some((p) => p.unit === u));
    for (const unit of todo) {
      const worktree = worktreeOf(ticketDir, unit);
      const rebased = await rebaseOnBase(worktree, unit.base_branch);
      if (!rebased.ok) {
        return needsInput(deps, ticketId, "merge_conflict", `${pushedNote(pushed)}${label(unit)}Yhdistäminen ei onnistunut. ${rebased.conflict}`);
      }
      if (unit.install_command) {
        const install = await sh(worktree, unit.install_command, safeVars(unit));
        if (install.code !== 0) {
          return needsInput(deps, ticketId, "checks_failed", `${pushedNote(pushed)}${label(unit)}Asennus epäonnistui:\n${tail(install.output)}`);
        }
      }
    }
    const checks = await checkUnits(ctx, ticketDir, todo);
    if (checks.some((c) => !c.ok)) return needsInput(deps, ticketId, "checks_failed", `${pushedNote(pushed)}${failedChecksMessage(checks)}`);

    // Every repo must be able to take its push before any is pushed (access, network, a missing origin).
    let moved = false;
    for (const unit of todo) {
      const trial = await pushToBase(worktreeOf(ticketDir, unit), unit.base_branch, { dryRun: true });
      if (trial.moved) {
        lastPush = trial.output;
        moved = true;
        break;
      }
      if (!trial.ok) {
        return needsInput(deps, ticketId, "checks_failed", `${pushedNote(pushed)}${label(unit)}Pushaus ei onnistu:\n${tail(trial.output)}`);
      }
    }
    if (moved) continue;

    for (const unit of todo) {
      const worktree = worktreeOf(ticketDir, unit);
      const result = await pushToBase(worktree, unit.base_branch);
      if (result.moved) {
        lastPush = result.output;
        moved = true;
        break;
      }
      if (!result.ok) {
        return needsInput(deps, ticketId, "checks_failed", `${pushedNote(pushed)}${label(unit)}Pushaus hylättiin:\n${tail(result.output)}`);
      }
      pushed.push({ unit, sha: await headSha(worktree) });
    }
    if (moved) continue;

    await removeAll(ctx, ticketDir);
    await deps.db.setTicket(ticketId, {
      claude_state: "merged",
      claude_input_kind: null,
      claude_error: "",
      ...NO_PREVIEWS,
    });
    await deps.db.addMessage(
      ticketId,
      "runner",
      multi
        ? `Yhdistetty: ${pushed.map((p) => `${p.unit.name} → ${p.unit.base_branch} ${p.sha}`).join(", ")}`
        : `Yhdistetty mainiin ${pushed[0].sha}`,
    );
    const watched = pushed.filter((p) => p.unit.deploy_watch);
    if (deps.deploys && watched.length) {
      const since = deps.now().toISOString();
      for (const p of watched) {
        deps.deploys.add({
          ticketId,
          repo: p.unit.name,
          appId: p.unit.deploy_watch,
          branch: p.unit.base_branch,
          sha: p.sha,
          since,
        });
      }
      await deps.db.addMessage(
        ticketId,
        "runner",
        `${DEPLOY_WATCHING}${watched.map((p) => `${p.unit.name ? `${p.unit.name} → ` : ""}${p.unit.base_branch}`).join(", ")} (Amplify)`,
      );
    }
    return;
  }
  return needsInput(
    deps,
    ticketId,
    "checks_failed",
    `${pushedNote(pushed)}Pohjahaara muuttui kesken yhdistämisen, yritä uudelleen.\n\n${tail(lastPush)}`,
  );
}

/** When a merge stops after some repos were already pushed, says which. */
function pushedNote(pushed: { unit: RepoUnit; sha: string }[]): string {
  if (pushed.length === 0) return "";
  return `Jo yhdistetty: ${pushed.map((p) => `${p.unit.name} → ${p.unit.base_branch}`).join(", ")}.\n\n`;
}

export function rejectJob(deps: JobDeps, ticketId: string): Promise<void> {
  return guarded(deps, ticketId, async () => {
    const ctx = await deps.db.loadTicketContext(ticketId);
    await deps.previews.stop(ticketId);
    if (ctx.settings.local_folder) await removeAll(ctx, ticketDirOf(deps, ctx));
    await deps.db.setTicket(ticketId, {
      claude_state: "cancelled",
      claude_input_kind: null,
      claude_error: "",
      ...NO_PREVIEWS,
      // The branch and its session are gone: a new run starts from the ticket again.
      claude_session_id: null,
      ...(ownsBranchField(ctx) ? { branch: "" } : {}),
    });
    await deps.db.addMessage(ticketId, "runner", `${REJECTED}haara ja työkopio poistettu.`);
  });
}

const NO_PREVIEW =
  "Esikatselua ei voi käynnistää: yhdelläkään repolla ei ole esikatselukomentoa. Lisää se projektin asetuksiin (esim. npm run dev -- -H 127.0.0.1 -p {port}).";

export async function previewJob(deps: JobDeps, ticketId: string): Promise<void> {
  try {
    const ctx = await deps.db.loadTicketContext(ticketId);
    const ticketDir = ticketDirOf(deps, ctx);
    if (!existsSync(ticketDir)) {
      await deps.db.addMessage(ticketId, "runner", "Esikatselua ei voi käynnistää: työkopio puuttuu.");
      return;
    }
    const units = repoUnits(ctx.settings);
    if (!previewUnit(units)) {
      await deps.db.setTicket(ticketId, { ...NO_PREVIEWS });
      await deps.db.addMessage(ticketId, "runner", NO_PREVIEW);
      return;
    }
    const changed = await changedUnits(ctx, ticketDir, units);
    const show = (ports: Record<string, number>) => deps.db.setTicket(ticketId, previewFields(ports));
    await show(await startPreviews(deps, ctx, ticketDir, previewTargets(units, changed), show));
  } catch (error) {
    await deps.db.addMessage(ticketId, "runner", `Esikatselu ei käynnistynyt: ${(error as Error).message}`).catch(() => {});
  }
}
