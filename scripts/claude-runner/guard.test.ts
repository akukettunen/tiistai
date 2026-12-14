import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { guardDecision } from "./guard";

const ctx = {
  worktree: "/Users/a/.tiistai-runner/worktrees/SUP/SUP-42",
  forbiddenPaths: ["/Users/a/koodi/superporssi", "/Users/a/.tiistai-runner/config.env", `${homedir()}/.tiistai-runner/config.env`],
  applyCommands: ['psql "$DATABASE_URL" -f {file}', "node scripts/migrate.js {file}"],
  baseBranches: ["main", "prod"],
};

const bash = (command: string) => guardDecision("Bash", { command }, ctx);

describe("guardDecision", () => {
  it("blocks pushing and touching the base branch", () => {
    for (const command of [
      "git push",
      "git push origin x",
      "cd sub && git push -f",
      "git checkout main",
      "git switch main",
      "git branch -f main HEAD",
      "git -C /other status",
      "git rebase -i HEAD~2",
      "cd backend && git checkout prod",
      "git switch -f prod",
    ]) {
      expect(bash(command).allow, command).toBe(false);
    }
  });

  it("blocks applying migrations and talking to the database", () => {
    for (const command of [
      'psql "$DATABASE_URL" -f x.sql',
      "npx supabase db push",
      "supabase migration up",
      "psql -h db",
      "cd backend && node scripts/migrate.js m.sql",
    ]) {
      expect(bash(command).allow, command).toBe(false);
    }
  });

  it("blocks reading and writing outside the worktree", () => {
    expect(guardDecision("Read", { file_path: "/Users/a/koodi/superporssi/.env.local" }, ctx).allow).toBe(false);
    expect(guardDecision("Read", { file_path: "/Users/a/.tiistai-runner/config.env" }, ctx).allow).toBe(false);
    expect(guardDecision("Edit", { file_path: "/etc/hosts" }, ctx).allow).toBe(false);
    expect(guardDecision("Write", { file_path: `${ctx.worktree}/../SUP-1/x.ts` }, ctx).allow).toBe(false);
    expect(bash("cat /Users/a/koodi/superporssi/.env.local").allow).toBe(false);
    expect(bash("cat ~/.tiistai-runner/config.env").allow).toBe(false);
  });

  it("blocks relative escapes, git aliases and Claude settings files", () => {
    expect(bash("cat ../../../config.env").allow).toBe(false);
    expect(bash("cd .. && cat ../../koodi/superporssi/.env.local").allow).toBe(false);
    expect(bash('git config alias.p "pu""sh"').allow).toBe(false);
    expect(bash("git -c alias.p=push p").allow).toBe(false);
    expect(bash("env -u GIT_CONFIG_COUNT git status").allow).toBe(false);
    expect(guardDecision("Write", { file_path: `${ctx.worktree}/.claude/settings.local.json` }, ctx).allow).toBe(false);
    expect(bash("echo {} > .claude/settings.json").allow).toBe(false);
  });

  it("allows normal work inside the worktree", () => {
    expect(bash("npm test").allow).toBe(true);
    expect(bash("git commit -am 'x'").allow).toBe(true);
    expect(bash("git status && git diff").allow).toBe(true);
    expect(guardDecision("Read", { file_path: `${ctx.worktree}/src/x.ts` }, ctx).allow).toBe(true);
    expect(guardDecision("Edit", { file_path: "src/x.ts" }, ctx).allow).toBe(true);
    expect(guardDecision("Glob", { pattern: "**/*.ts" }, ctx).allow).toBe(true);
  });
});
