/** Temp git repos for runner tests: a bare origin and the developer's checkout. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function commitFile(cwd: string, file: string, content: string, message = file) {
  mkdirSync(join(cwd, file, ".."), { recursive: true });
  writeFileSync(join(cwd, file), content);
  git(cwd, "add", file);
  git(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message);
}

/** origin (bare) + source (the developer's checkout, on another branch with uncommitted work). */
export function makeRepos() {
  const root = mkdtempSync(join(tmpdir(), "runner-git-"));
  const origin = join(root, "origin.git");
  const source = join(root, "source");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, source]);
  git(source, "checkout", "-q", "-b", "main");
  commitFile(source, "README.md", "hello\n");
  commitFile(source, "supabase/migrations/001_init.sql", "create table a();\n");
  git(source, "push", "-q", "origin", "main");
  git(source, "checkout", "-q", "-b", "my-work");
  writeFileSync(join(source, "README.md"), "uncommitted\n");
  return { root, origin, source };
}

/** Pushes a commit to origin/main from a separate clone (main moving on). */
export function advanceMain(repos: { root: string; origin: string }, file: string, content: string) {
  const other = mkdtempSync(join(repos.root, "other-"));
  execFileSync("git", ["clone", "-q", repos.origin, other]);
  commitFile(other, file, content);
  git(other, "push", "-q", "origin", "main");
}
