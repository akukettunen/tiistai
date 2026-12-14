import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ensureWorktree,
  hasCommitsAhead,
  newMigrationFiles,
  pushToBase,
  rebaseOnBase,
  removeWorktree,
} from "./git";
import { commitFile, git, makeRepos } from "./test-repos";

function snapshot(source: string) {
  return { branch: git(source, "branch", "--show-current"), status: git(source, "status", "--porcelain") };
}

describe("git worktrees", () => {
  let repos: ReturnType<typeof makeRepos>;
  let wt: string;
  beforeEach(() => {
    repos = makeRepos();
    wt = join(repos.root, "wt", "X-1");
  });

  it("creates a worktree on a new branch from origin/main", async () => {
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    expect(git(wt, "branch", "--show-current")).toBe("claude/X-1-a");
    expect(readFileSync(join(wt, "README.md"), "utf8")).toBe("hello\n");
    // Reusing an existing worktree is fine.
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
  });

  it("leaves the source checkout untouched", async () => {
    const before = snapshot(repos.source);
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    commitFile(wt, "feature.txt", "x");
    await rebaseOnBase(wt, "main");
    await removeWorktree(repos.source, wt, "claude/X-1-a");
    expect(snapshot(repos.source)).toEqual(before);
    expect(readFileSync(join(repos.source, "README.md"), "utf8")).toBe("uncommitted\n");
    expect(existsSync(wt)).toBe(false);
    expect(git(repos.source, "branch", "--list", "claude/X-1-a")).toBe("");
  });

  it("lists new migration files", async () => {
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    expect(await newMigrationFiles(wt, "main", "supabase/migrations")).toEqual([]);
    commitFile(wt, "supabase/migrations/002_add.sql", "alter table a add column b int;\n");
    commitFile(wt, "src/x.ts", "x");
    expect(await newMigrationFiles(wt, "main", "supabase/migrations")).toEqual(["supabase/migrations/002_add.sql"]);
    expect(await hasCommitsAhead(wt, "main")).toBe(true);
  });

  it("rebase reports a conflict and leaves no rebase in progress", async () => {
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    commitFile(wt, "README.md", "from claude\n");
    // main moves on with a conflicting change
    const other = join(repos.root, "other");
    execFileSync("git", ["clone", "-q", repos.origin, other]);
    commitFile(other, "README.md", "from main\n");
    git(other, "push", "-q", "origin", "main");
    const result = await rebaseOnBase(wt, "main");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.conflict).toMatch(/README\.md/);
    expect(existsSync(join(git(wt, "rev-parse", "--git-dir"), "rebase-merge"))).toBe(false);
    expect(readFileSync(join(wt, "README.md"), "utf8")).toBe("from claude\n");
  });

  it("pushes a fast-forward to main", async () => {
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    commitFile(wt, "feature.txt", "x");
    expect((await rebaseOnBase(wt, "main")).ok).toBe(true);
    const pushed = await pushToBase(wt, "main");
    expect(pushed.ok).toBe(true);
    expect(git(repos.origin, "rev-parse", "main")).toBe(git(wt, "rev-parse", "HEAD"));
  });

  it("refuses a non-fast-forward push", async () => {
    await ensureWorktree(repos.source, wt, "claude/X-1-a", "main");
    commitFile(wt, "feature.txt", "x");
    const other = join(repos.root, "other");
    execFileSync("git", ["clone", "-q", repos.origin, other]);
    commitFile(other, "other.txt", "y");
    git(other, "push", "-q", "origin", "main");
    const pushed = await pushToBase(wt, "main");
    expect(pushed.ok).toBe(false);
    expect(git(repos.origin, "log", "-1", "--format=%s", "main")).toBe("other.txt");
  });
});

describe("test repos under the runner's no-push env", () => {
  // The runner runs a project's checks with a push-blocking git config; its own tests must still pass there.
  it("still work when the checks run with the runner's no-push git config", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "remote.origin.pushurl",
      GIT_CONFIG_VALUE_0: "file:///dev/null/push-denied",
    });
    try {
      const repos = makeRepos();
      const wt = join(repos.root, "wt", "X-2");
      await ensureWorktree(repos.source, wt, "claude/X-2-a", "main");
      commitFile(wt, "feature.txt", "x");
      expect((await pushToBase(wt, "main")).ok).toBe(true);
    } finally {
      process.env = saved;
    }
  });
});
