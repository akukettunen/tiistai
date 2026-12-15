/**
 * Git for the runner. Every ticket gets its own worktree added from the
 * developer's folder; nothing here checks out, resets or stashes anything in
 * that folder itself. Commands run through execFile, never a shell string.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim();
}

async function gitOk(cwd: string, ...args: string[]): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await run("git", args, { cwd, maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, output: `${stdout}${stderr}`.trim() };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    return { ok: false, output: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || e.message };
  }
}

async function branchExists(source: string, branch: string): Promise<boolean> {
  return (await gitOk(source, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
}

/** Fetches origin/<base>; a base origin does not have is told in plain words, with the branches it has. */
async function fetchBase(source: string, base: string): Promise<void> {
  const fetched = await gitOk(source, "fetch", "--quiet", "origin", base);
  if (fetched.ok) return;
  if (/'origin' does not appear to be a git repository|no such remote/i.test(fetched.output)) {
    throw new Error(
      "Repolla ei ole GitHub-yhteyttä (originia), joten Claude ei voi hakea julkaisuhaaraa eikä julkaista. Lisää repo GitHubiin ja aseta se originiksi, tai kytke repo pois projektin asetuksista.",
    );
  }
  if (!/couldn't find remote ref/i.test(fetched.output)) throw new Error(fetched.output);
  const listed = await gitOk(source, "ls-remote", "--heads", "origin");
  const heads = listed.ok ? [...listed.output.matchAll(/refs\/heads\/(\S+)/g)].map((m) => m[1]) : [];
  const offer = ["main", "master", "prod", "production"].filter((b) => heads.includes(b));
  const shown = (offer.length ? offer : heads).slice(0, 8).join(", ");
  throw new Error(
    `julkaisuhaaraa ${base} ei ole originissa (GitHubissa). Vaihda julkaisuhaara projektin asetuksista${shown ? `, esim. ${shown}` : ""}.`,
  );
}

/** A worktree at `path` on `branch`, cut from the latest origin/<base> when the branch is new. */
export async function ensureWorktree(source: string, path: string, branch: string, base: string): Promise<void> {
  if (existsSync(path)) {
    const current = await git(path, "branch", "--show-current");
    if (current !== branch) throw new Error(`Worktree ${path} is on ${current}, expected ${branch}`);
    return;
  }
  await fetchBase(source, base);
  if (await branchExists(source, branch)) {
    await git(source, "worktree", "add", "--quiet", path, branch);
  } else {
    await git(source, "worktree", "add", "--quiet", "-b", branch, path, `origin/${base}`);
  }
}

/** Removes the worktree (with its untracked files) and the local branch. */
export async function removeWorktree(source: string, path: string, branch: string): Promise<void> {
  if (existsSync(path)) await gitOk(source, "worktree", "remove", "--force", path);
  await gitOk(source, "worktree", "prune");
  if (await branchExists(source, branch)) await git(source, "branch", "-D", branch);
}

/** Files under `folder` this branch adds compared with origin/<base>. */
export async function newMigrationFiles(worktree: string, base: string, folder: string): Promise<string[]> {
  const out = await git(worktree, "diff", "--name-only", "--diff-filter=A", `origin/${base}...HEAD`, "--", folder);
  return out ? out.split("\n").sort() : [];
}

export async function hasCommitsAhead(worktree: string, base: string): Promise<boolean> {
  return Number(await git(worktree, "rev-list", "--count", `origin/${base}..HEAD`)) > 0;
}

/** Rebases the branch on fresh origin/<base>; on a conflict aborts and says which files. */
export async function rebaseOnBase(
  worktree: string,
  base: string,
): Promise<{ ok: true } | { ok: false; conflict: string }> {
  await git(worktree, "fetch", "--quiet", "origin", base);
  const rebased = await gitOk(
    worktree,
    "-c",
    "user.name=Claude",
    "-c",
    "user.email=noreply@anthropic.com",
    "rebase",
    `origin/${base}`,
  );
  if (rebased.ok) return { ok: true };
  const files = (await gitOk(worktree, "diff", "--name-only", "--diff-filter=U")).output;
  await gitOk(worktree, "rebase", "--abort");
  return { ok: false, conflict: files ? `Ristiriita: ${files.split("\n").join(", ")}` : rebased.output };
}

/**
 * Pushes HEAD to origin/<base> as a fast-forward. Never forces. `moved` is a
 * refusal because <base> moved on (worth rebasing and trying again); any other
 * refusal (no access, protected branch, network) is not. `dryRun` checks that
 * origin can be reached and would take the push, without pushing.
 */
export async function pushToBase(
  worktree: string,
  base: string,
  options: { dryRun?: boolean } = {},
): Promise<{ ok: boolean; output: string; moved: boolean }> {
  const args = ["push", ...(options.dryRun ? ["--dry-run"] : []), "origin", `HEAD:refs/heads/${base}`];
  const result = await gitOk(worktree, ...args);
  return { ...result, moved: !result.ok && /\((non-fast-forward|fetch first)\)/.test(result.output) };
}

export async function headSha(worktree: string): Promise<string> {
  return git(worktree, "rev-parse", "--short", "HEAD");
}
