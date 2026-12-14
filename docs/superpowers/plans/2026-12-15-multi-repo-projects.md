# Multi-repo Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One project can point at a folder of git repos. A ticket builds, checks and merges across the repos it changes.

**Architecture:**
- A pure `repoUnits(settings)` in `src/lib/claude.ts` normalises single- and multi-repo settings into units.
- The runner's jobs loop over the units for worktrees, installs, checks, migrations, merge and reject.
- The folder listing reports `remote`, and the settings UI fills the repo list from a picked folder.

**Tech Stack:** TypeScript, Vitest, Next.js 16 / React 19, git via execFile.

**Spec:** docs/superpowers/specs/2026-12-15-multi-repo-projects-design.md

## Global Constraints

- Single-repo projects (`repos: []`) behave exactly as before. The existing tests stay green unchanged.
- Nothing is pushed unless every changed repo rebased and passed its checks. No force pushes.
- Not-a-repo copy: "Kansio ei ole git-repo. Valitse projektin asetuksista repon kansio, tai kansio jossa repot ovat."
- No database migration: the settings live in `projects.runner` jsonb.

## Review Focus

1. **The second repo fails checks after the first passed.** Nothing may be pushed. Task 3 test.
2. **A repo with no commits on the branch.** It is neither checked nor pushed, but its worktree is still removed after the merge. Task 3 test.
3. **A multi-repo project whose units are all disabled.** The run fails with a clear message. Task 2 test.
4. **Migration markers** (`backend/supabase/…`) must not collide between repos, and old single-repo markers keep working. Task 3 test.
5. **The guard:** Claude's `cd backend && git commit` must still be allowed, while `git -C` stays denied. This is covered by the existing guard rules; check it in the live run.

---

### Task 1: Settings shape and `repoUnits`

**Files:** modify `src/lib/claude.ts` and `src/lib/claude.test.ts`.

**Interfaces:**
- Produces:
  - `RepoSettings`;
  - `RunnerSettings.repos`;
  - `RepoUnit = RepoSettings & { dir: string }`;
  - `repoUnits(s: RunnerSettings): RepoUnit[]`;
  - `isMultiRepo(s): boolean`;
  - `ClaudeCheck.repo?`;
  - `ClaudeReport.changed_repos?`.

- [ ] **Tests:**
  - parse defaults to `repos: []`, and malformed repos are dropped or defaulted;
  - single-repo gives one unit with `name ""` and `dir = local_folder`;
  - multi-repo gives the enabled repos with `dir = local_folder/name`, in order;
  - `runnerSettingsProblem` validates each repo's preview and migration commands, naming the repo.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 2: Runner build across units

**Files:**
- Modify `scripts/claude-runner/jobs.ts`, `prompt.ts`, `folders.ts`.
- Tests: `jobs.test.ts`, `prompt.test.ts`, `folders.test.ts`.

- [ ] **Tests:**
  - **Multi-repo build:** creates `<TICKET>/<name>` worktrees for the enabled repos only. Claude runs in `<TICKET>`. Checks run per repo with `repo` set. `changed_repos` lists only the repos with commits ahead.
  - **Not a repo:** a single-repo folder that isn't a git repo fails with the not-a-repo copy.
  - **No enabled repos:** a multi-repo project with every repo disabled fails with a clear message.
  - **Prompt:** lists the repos with their branches and says to commit in each repo changed.
  - **Folder listing:** entries carry `remote`.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 3: Migrations, merge, reject, preview across units

**Files:** modify `jobs.ts` and `jobs.test.ts`.

- [ ] **Tests:**
  - **Merge success:** two changed repos are both pushed, with the migrations repo first. All worktrees are removed, including untouched repos.
  - **Merge stops:** a failed check in the second repo means nothing is pushed and the ticket goes to `checks_failed`, naming the repo.
  - **Migrations:** apply runs the backend's files with the backend's settings and records `backend/<file>`.
  - **Reject:** removes every unit's worktree.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 4: UI

**Files:** modify `runner-settings.tsx`, `folder-picker.tsx`, `src/lib/folders.ts`, `claude-thread.tsx`, `claude-section.tsx`.

- [ ] **Settings:**
  - Picking a folder whose children include repos fills `repos` from the listing. Each repo gets `enabled = remote` and `base_branch = branch`.
  - Per repo: a switch, the branch, and the details folded under the repo.
  - The top-level repo fields show only in a single-repo project.
- [ ] **Report:** shows "Muutetut repot: backend → prod, web-app → main", with the repo label on each check. The merge button reads "Valmis → julkaisu" in a multi-repo project.
- [ ] Typecheck, lint and a browser check, then commit.

### Task 5: Live

- [ ] Full suite, then push (with the user's OK) and reinstall the runner.
- [ ] Set up Superpörssi's repos, re-run SUP-3, and check its report and that nothing was pushed before the merge.
