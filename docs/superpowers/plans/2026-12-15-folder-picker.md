# Folder Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user choose a project's "Kansio Macilla" by browsing the Mac's folders live through the runner.

**Architecture:** The app inserts a `runner_queries` row (`kind='list_dir'`, `path`). The runner polls for unanswered rows every second, lists folders under the home folder two levels deep, and writes `result` or `error`. The app reads the row every 500 ms until answered (10 s timeout) and shows it in a panel.

**Tech Stack:** Next.js 16 / React 19 client component, Supabase (RLS, secret key on the runner), Node fs in the runner, Vitest (node environment).

**Spec:** docs/superpowers/specs/2026-12-15-repo-picker-design.md

## Global Constraints

- Only folders are listed, and only under the home folder (resolved with realpath, symlinks included). Anything else gets the error "Kansio ei ole kotikansiossa".
- The listing leaves out hidden folders (`.git` included), `Library`, `node_modules`, `.Trash` and `~/.tiistai-runner`.
- At most 500 folders per level and 2 s per answer. Two levels: each listed folder carries its own subfolders.
- `is_repo` is true when the folder contains `.git`. `branch` comes from `.git/HEAD` (`ref: refs/heads/<b>` → `<b>`, otherwise a 7-char sha, otherwise null), without running git.
- The runner answers queries less than 60 s old, checks every 1 s apart from the 3 s job tick, and deletes rows older than 1 h.
- RLS: authenticated users insert and select their own rows. Only the service role updates and deletes.
- App copy (Finnish):
  - "Valitse…"
  - "Ylös"
  - "Valitse tämä kansio"
  - "Haetaan…"
  - "Ajuri ei vastaa — kirjoita polku käsin."
  - Polling every 500 ms, timeout 10 s.

## Review Focus

1. **A path given as `~/../other` or a symlink out of home** must be refused, not listed. Covered by Task 2's "refuses paths outside home, symlinks included".
2. **An unreadable folder** (permission denied, e.g. `~/Desktop` without Full Disk Access) must give an error answer, not crash the runner loop. Task 2: "a folder it cannot read → error"; Task 3: the query loop catches it.
3. **A query loop that overlaps itself** when a listing is slow must not answer twice or pile up. Task 3: "does not start a new query pass while one is running".
4. **The field's current value is outside home or empty:** the picker must open at home. Task 4: `startPath`.
5. **Closing the panel mid-wait** must stop polling. Task 4: the effect cleanup; checked in the browser in Task 5.

---

### Task 1: `runner_queries` migration

**Files:**
- Create: `supabase/migrations/20261215100000_add_runner_queries.sql`

- [ ] **Step 1: Write the migration**
  - Table `public.runner_queries`:
    - `id uuid pk default gen_random_uuid()`
    - `owner_id uuid not null default auth.uid() references auth.users on delete cascade`
    - `kind text not null check (kind = 'list_dir')`
    - `path text not null default '' check (length(path) <= 1024)`
    - `result jsonb`, `error text`
    - `created_at timestamptz not null default now()`, `answered_at timestamptz`
  - Index on `(owner_id, created_at)` where `answered_at is null`.
  - Enable RLS, with policies "Owners can read their runner queries" (select) and "Owners can ask the runner" (insert with check `owner_id = auth.uid()`), both `to authenticated`.
  - Grants: `revoke all … from anon, authenticated; grant select, insert … to authenticated`. This follows `20261214100100_tighten_claude_grants.sql`.
- [ ] **Step 2: Verify locally**
  - Run: `psql` against nothing. Instead, check the file for syntax with `npx supabase db lint` when available; otherwise review by reading.
  - Apply it to production only with the user's OK (Task 5).
- [ ] **Step 3: Commit.**

### Task 2: `listFolders` in the runner

**Files:**
- Create: `scripts/claude-runner/folders.ts`
- Create: `src/lib/folders.ts`, which holds the shared types and the pure helpers used in Task 4
- Test: `scripts/claude-runner/folders.test.ts`

**Interfaces:**
- Produces, in `src/lib/folders.ts`:
  - `export type FolderEntry = { name: string; path: string; is_repo: boolean; branch: string | null; folders?: FolderEntry[] }`
  - `export type FolderListing = { path: string; parent: string | null; folders: FolderEntry[] }`
- Produces, in `scripts/claude-runner/folders.ts`:
  - `export async function listFolders(home: string, path: string, opts?: { deadlineMs?: number; max?: number; skip?: string[] }): Promise<FolderListing>`
  - An empty path means home. It throws `Error("Kansio ei ole kotikansiossa")` or `Error("Kansiota ei löydy")`.

- [ ] **Step 1: Write the failing tests** in a temp home (`mkdtempSync`) with folders `a/`, `a/inner/`, `b/` (a repo, `.git/HEAD` = `ref: refs/heads/dev`), `.hidden/`, `node_modules/`, `Library/`, a file `f.txt` and a symlink `out -> /tmp`:
  - `lists only visible folders, sorted, two levels`
    - `(await listFolders(home, "")).folders.map(f => f.name)` equals `["a", "b"]`.
    - The `a` entry has `folders[0].name === "inner"`.
    - `parent` is `null` and `path` equals `realpathSync(home)`.
  - `marks repos with their branch`: `b` has `is_repo: true, branch: "dev"`, and a detached HEAD sha gives its first 7 chars.
  - `refuses paths outside home, symlinks included`: `"/"`, `home + "/.."` and `home + "/out"` all reject with "Kansio ei ole kotikansiossa".
  - `a missing path rejects with "Kansiota ei löydy"`.
  - `a folder it cannot read → error`: after `chmodSync(dir, 0)`, it rejects (restore the mode in `finally`).
  - `parent of a subfolder is its parent path`: listing `a` gives `parent === realpath(home)`.
  - `caps a level at max`: with `max: 1`, it returns 1 folder.
- [ ] **Step 2: Run** `npx vitest run scripts/claude-runner/folders.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement**
  - Use `realpath` for both home and the target, then check containment with `rel = relative(home, target)`, refusing when `rel.startsWith("..")` or `isAbsolute(rel)`.
  - Read entries with `readdir(withFileTypes)`; a symlink to a folder counts only if its realpath stays in home.
  - The default skip list is `["Library", "node_modules", ".Trash", ".tiistai-runner"]`, plus every name starting with `.`.
  - Pass the deadline through, and stop the second level once it has passed.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: The runner answers queries every second

**Files:**
- Modify: `scripts/claude-runner/db.ts` and `scripts/claude-runner/runner.ts`
- Test: `scripts/claude-runner/runner.test.ts`, which also gets the fake db methods

**Interfaces:**
- Consumes: `listFolders` from Task 2.
- Produces, on `Db`:
  - `pendingQueries(since: Date): Promise<{ id: string; path: string }[]>`: owner's rows, `answered_at is null`, `created_at >= since`.
  - `answerQuery(id: string, answer: { result: FolderListing } | { error: string }): Promise<void>`: also sets `answered_at`.
  - `deleteOldQueries(before: Date): Promise<void>`.
- Produces, on `RunnerHooks`:
  - `foldersHome?: string`, defaulting to `os.homedir()`.
  - `listFolders?: typeof listFolders`, for tests.
- Produces, on `Runner`:
  - `answerQueries(): Promise<void>`
  - `start(intervalMs = 3000, queryMs = 1000)`

- [ ] **Step 1: Write the failing tests**
  - `answers a pending folder query with the listing`: a fake query `{id:"q1", path:""}` gives `fake.answers.get("q1")` matching `{ result: { folders: [...] } }`.
  - `answers with the error when listing fails`: give the query a path outside home. Expected: `{ error: "Kansio ei ole kotikansiossa" }`.
  - `asks only for queries from the last minute`: `pendingQueries` is called with `now - 60_000`.
  - `does not start a new query pass while one is running`: with a `listFolders` hook that waits on a promise, call `answerQueries()` twice and expect the hook to have been called once.
  - `deletes queries older than an hour`, at most once per minute.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**
  - Use a `querying` flag, wrap each query in try/catch, and send the error message as `{ error }`.
  - `start` runs a second `setTimeout` loop every `queryMs`; `stop` clears it.
  - Add the db methods with the service client and `.eq("owner_id", cfg.ownerId)`.
- [ ] **Step 4: Run** the whole runner folder. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Folder picker panel in project settings

**Files:**
- Modify: `src/lib/folders.ts`, adding the pure helpers
- Create: `src/components/projects/folder-picker.tsx`
- Modify: `src/components/projects/runner-settings.tsx`, adding the "Valitse…" button next to `local_folder`
- Test: `src/lib/folders.test.ts`

**Interfaces:**
- Produces:
  - `breadcrumb(listing: FolderListing, home: string): { label: string; path: string }[]`. The first segment is `{label:"~", path: home}`; it is used once home is known, as the first answer's `path` when the query path was empty.
  - `startPath(current: string): string`, which returns `current.trim()` if it starts with `/`, else `""`.
  - `<FolderPicker initial={string} onPick={(path) => void} onClose={() => void} />`

- [ ] **Step 1: Write failing tests** for `breadcrumb` and `startPath`:
  - `breadcrumb` of `/Users/x/Desktop/t` with home `/Users/x` gives `["~","Desktop","t"]` with cumulative paths.
  - `startPath("")` and `startPath("relative")` give `""`; `startPath(" /a ")` gives `"/a"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the helpers, then the component**
  - The component uses `createClient()`. It inserts `{kind:"list_dir", path}` with `.select("id").single()`, then polls `select result,error,answered_at` every 500 ms until answered or until 10 s has passed.
  - It caches answers by path within the panel.
  - Clicking a folder shows its prefetched `folders` at once while the full listing loads.
  - The panel shows the breadcrumb buttons, "Ylös" (disabled when `parent` is null), the folder rows with "git · <branch>" on repos, "Valitse tämä kansio", the "Haetaan…" or error text, and a close button.
  - The effect cleanup stops polling.
- [ ] **Step 4: Run** `npx vitest run src/lib/folders.test.ts`, `npx tsc --noEmit` (with typegen) and `npx eslint src/components/projects src/lib`. Expected: all clean.
- [ ] **Step 5: Commit.**

### Task 5: Live check and ship

- [ ] Ask the user before applying the migration to production. Once they agree, apply it with the project's apply command.
- [ ] Run a branch runner against production with the user's OK, or use the installed runner after pushing. Then, in the dev preview, open project settings → "Valitse…", go into a folder, go up, and pick one.
  - Expected: the field shows the path, with each answer arriving in under about 2 s.
- [ ] Full suite, typecheck and lint, then a final whole-branch review. Push to main only with the user's OK.
