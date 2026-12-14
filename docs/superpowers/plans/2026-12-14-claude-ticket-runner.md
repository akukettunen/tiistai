# Claude Ticket Runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hand a ticket to Claude from Tiistai; a runner on the Mac builds it on its own branch, reports back in the ticket with checks, screenshots and a preview link, and merges into main on Done.

**Architecture:** The web app only writes *requests* (`request_claude` RPC) and reads state; the runner (`scripts/claude-runner/`, a long-lived Node process under launchd) is the only writer of `claude_state` after a request is claimed. The runner drives the `claude` CLI headless (subscription login) in a git worktree per ticket, runs the project's checks itself, manages localhost previews, and writes runs, messages and usage back to Supabase with the secret key. Shared rules (states, transitions, settings, usage totals) live in `src/lib/claude.ts` and are used by UI, MCP and runner.

**Tech Stack:** Next.js 16.3, React 19, Supabase (Postgres, RLS, storage), Vitest, Node 22 with `tsx`, `claude` CLI (`-p --output-format stream-json --json-schema --resume --max-budget-usd`), Playwright (Chromium) for screenshots, launchd.

**Spec:** `docs/superpowers/specs/2026-12-14-claude-ticket-runner-design.md`

## Global Constraints

- Next.js 16.3 has breaking changes: read the relevant guide in `node_modules/next/dist/docs/` before writing any route or component code (`AGENTS.md`).
- DB conventions: `owner_id` on every table, composite `(id, owner_id)` FKs, RLS owner-only via `(select auth.uid()) = owner_id`, revoke from `anon`, an index on every FK, `created_at`/`updated_at`. Rules every writer must obey go in SQL (trigger or RPC), not only in TS.
- UI copy is Finnish. Strings fixed by the spec: "Valmis Claudelle", "Peru", "Avaa esikatselu", "Vastaa Claudelle…", "Lähetä", "Valmis → main", "Hylkää", "Hyväksy ja aja migraatio", "Odottaa käyttörajaa, jatkuu klo HH:MM", pills "<n>k tokenia · ≈ $<x.xx>".
- Claude runs only through the `claude` CLI on the developer's subscription. Never set or read `ANTHROPIC_API_KEY`; never pass `--bare`.
- Claude's process and worktree never get the variables listed in the project's `secret_vars`; only the runner's preview and screenshot processes do.
- Claude never pushes, never touches the base branch, never runs the migration apply command. Only the runner pushes, and only during a merge job the developer requested.
- Defaults: run limit 6, preview limit 4, cost cap $10 per ticket (over all runs), heartbeat stale after 5 minutes, branch `claude/<TICKET-KEY>-<slug>`, worktrees in `~/.tiistai-runner/worktrees/<PROJECT KEY>/<TICKET-KEY>`, runner self-worktree `~/.tiistai-runner/self`, default model `claude-sonnet-5-5`.
- Models offered: `claude-fable-5-2` (Fable 5.2), `claude-opus-5-5` (Opus 5.5), `claude-sonnet-5-5` (Sonnet 5.5), `claude-haiku-5-5` (Haiku 5.5).
- Do not touch the developer's uncommitted changes in `src/components/front-page/front-page.tsx`, `src/lib/planning.ts`, `src/lib/planning.test.ts`.
- Applying this plan's own migration to the production Supabase project needs the developer's explicit go-ahead in chat at that step.

## Review Focus

1. **Developer's checkout has uncommitted work or is on another branch.** Creating, rebasing and removing worktrees must never change the developer's folder's checked-out branch or files. → test in Task 7 (`git.test.ts`: "leaves the source checkout untouched").
2. **Two tickets in the same project both carry migrations.** Approval applies only that ticket's file, and a second approval waits while one runs. → test in Task 10 (`jobs.test.ts`: "applies only the ticket's own migration file", "serialises migration approvals per project").
3. **Main moved between review and Done.** Merge rebases on fresh `origin/<base>`, reruns checks, and a conflict or failed check ends in `needs_input` with nothing pushed. → tests in Task 10 ("conflict → merge_conflict, nothing pushed", "failing check → checks_failed, nothing pushed").
4. **Runner killed mid-run (Mac sleeps, crash).** On start, stale `running`/`merging` tickets become `failed` with "Ajuri pysähtyi"; nothing stays "running" forever. → test in Task 11 (`runner.test.ts`: "sweeps stale runs to failed").
5. **Subscription usage limit hit.** The ticket goes back to `queued` with `claude_paused_until`, not `failed`, and the queue waits. → tests in Task 8 (`detectUsageLimit`) and Task 11 ("pauses the queue on usage limit").

---

## File Structure

Shared (web + runner):
- `src/lib/claude.ts` — models, states, status map, request transitions, runner settings schema, usage totals, branch name, doc→Markdown. Pure.
- `src/lib/claude.test.ts`

Database:
- `supabase/migrations/20261214100000_add_claude_runner.sql`
- `supabase/tests/claude_runner.sql`

Web:
- `src/lib/projects.ts` — add fields to `Ticket` and `Project`.
- `src/components/projects/project-workspace.tsx` — poll Claude fields, expose `requestClaude`.
- `src/components/projects/use-claude-thread.ts` — runs + messages for one ticket.
- `src/components/projects/claude-section.tsx` — the Claude section in the ticket panel.
- `src/components/projects/claude-thread.tsx` — report and message rendering.
- `src/components/projects/runner-settings.tsx` — project settings section.
- `src/components/projects/ticket-panel.tsx`, `ticket-card.tsx`, `project-settings.tsx` — mount the above.
- `src/app/dev/preview-login/route.ts` — development-only sign-in route.
- `src/lib/mcp/project-tools.ts` — Claude fields on tickets, `hand_to_claude` tool.

Runner (`scripts/claude-runner/`, each with a `*.test.ts` next to it):
- `config.ts` — load `~/.tiistai-runner/config.env`.
- `db.ts` — Supabase access (claim, update, runs, messages, uploads).
- `env-file.ts` — parse/filter dotenv files.
- `git.ts` — worktrees, branches, new migration files, rebase, push.
- `prompt.ts` — the prompt and report schema.
- `claude-cli.ts` — spawn CLI, parse stream, usage, usage-limit detection.
- `guard.ts` + `guard-hook.ts` — PreToolUse decision and hook entry.
- `checks.ts` — run check commands.
- `previews.ts` — ports, start/stop, limit.
- `sign-in.ts` — one-time preview sign-in link.
- `screenshot.ts` — CLI Claude calls to take screenshots.
- `jobs.ts` — build, follow-up, migration, merge, reject, cancel.
- `runner.ts` — main loop.
- `install.sh`, `com.tiistai.claude-runner.plist`, `README.md`.

---

### Task 1: Shared Claude rules (`src/lib/claude.ts`)

**Files:**
- Create: `src/lib/claude.ts`, `src/lib/claude.test.ts`

**Interfaces:**
- Produces:
  - `type ClaudeModel = "claude-fable-5-2" | "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5"`; `CLAUDE_MODELS: { id: ClaudeModel; label: string }[]`; `DEFAULT_MODEL = "claude-sonnet-5-5"`; `DEFAULT_COST_CAP = 10`.
  - `type ClaudeState = "queued" | "running" | "needs_input" | "review" | "merging" | "merged" | "failed" | "cancelled"`.
  - `type ClaudeInputKind = "question" | "migration" | "merge_conflict" | "checks_failed"`.
  - `type ClaudeRequest = "run" | "cancel" | "apply_migration" | "merge" | "reject" | "preview"`.
  - `CLAUDE_STATE_LABELS: Record<ClaudeState, string>` (Finnish: Jonossa, Työskentelee, Odottaa sinua, Tarkistettavana, Yhdistetään, Yhdistetty, Epäonnistui, Peruttu).
  - `statusForClaudeState(state: ClaudeState): TicketStatus | null` (null = unchanged).
  - `allowedRequests(t: { claude_state: ClaudeState | null; claude_input_kind: ClaudeInputKind | null }): ClaudeRequest[]`.
  - `type RunnerSettings = { local_folder: string; base_branch: string; install_command: string; check_commands: string[]; preview_command: string; preview_path: string; migrations_folder: string; migration_apply_command: string; preview_sign_in: "off" | "supabase"; secrets_file: string; secret_vars: string[]; default_model: ClaudeModel; default_cost_cap: number }`.
  - `parseRunnerSettings(value: unknown): RunnerSettings` (zod; missing keys → defaults; never throws).
  - `RUNNER_DEFAULTS: RunnerSettings`.
  - `type RunUsage = { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; cost_usd: number }`; `usageTotals(runs: RunUsage[]): RunUsage & { runs: number; tokens: number }`; `usagePill(t: { tokens: number; cost_usd: number }): string`.
  - `branchName(ticketKey: string, title: string): string`.
  - `docToMarkdown(doc: RichText, image?: (path: string) => string): string`.

- [ ] **Step 1: Write the failing tests** in `src/lib/claude.test.ts`:

```ts
it("maps claude states to ticket statuses", () => {
  expect(statusForClaudeState("queued")).toBe("in_progress");
  expect(statusForClaudeState("running")).toBe("in_progress");
  for (const s of ["needs_input", "review", "merging", "failed"] as const)
    expect(statusForClaudeState(s)).toBe("in_review");
  expect(statusForClaudeState("merged")).toBe("done");
  expect(statusForClaudeState("cancelled")).toBeNull();
});
it("allows requests per state", () => {
  expect(allowedRequests({ claude_state: null, claude_input_kind: null })).toEqual(["run"]);
  expect(allowedRequests({ claude_state: "queued", claude_input_kind: null })).toEqual(["cancel"]);
  expect(allowedRequests({ claude_state: "running", claude_input_kind: null })).toEqual(["cancel"]);
  expect(allowedRequests({ claude_state: "review", claude_input_kind: null }).sort())
    .toEqual(["merge", "preview", "reject", "run"]);
  expect(allowedRequests({ claude_state: "needs_input", claude_input_kind: "migration" }).sort())
    .toEqual(["apply_migration", "reject", "run"]);
  expect(allowedRequests({ claude_state: "needs_input", claude_input_kind: "question" }).sort())
    .toEqual(["reject", "run"]);
  expect(allowedRequests({ claude_state: "merging", claude_input_kind: null })).toEqual([]);
  expect(allowedRequests({ claude_state: "merged", claude_input_kind: null })).toEqual([]);
  expect(allowedRequests({ claude_state: "failed", claude_input_kind: null }).sort()).toEqual(["reject", "run"]);
  expect(allowedRequests({ claude_state: "cancelled", claude_input_kind: null })).toEqual(["run"]);
});
it("fills runner settings with defaults and survives junk", () => {
  expect(parseRunnerSettings(null)).toEqual(RUNNER_DEFAULTS);
  expect(parseRunnerSettings({ local_folder: "/x", default_cost_cap: "lots" }).default_cost_cap).toBe(10);
  expect(RUNNER_DEFAULTS).toMatchObject({ base_branch: "main", default_model: "claude-sonnet-5-5",
    default_cost_cap: 10, migrations_folder: "", preview_sign_in: "off", local_folder: "" });
});
it("totals usage over runs and formats the pill", () => {
  const t = usageTotals([
    { input_tokens: 100_000, output_tokens: 12_000, cache_read_tokens: 300_000, cache_write_tokens: 0, cost_usd: 1.5 },
    { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 2.7 },
  ]);
  expect(t.runs).toBe(2);
  expect(t.tokens).toBe(412_000);
  expect(usagePill(t)).toBe("412k tokenia · ≈ $4.20");
});
it("makes branch names", () => {
  expect(branchName("TII-42", "Lisää ääkköset & muuta!")).toBe("claude/TII-42-lisaa-aakkoset-muuta");
  expect(branchName("TII-1", "x".repeat(200)).length).toBeLessThanOrEqual(60);
});
it("turns a ticket doc into markdown with images", () => {
  const doc = { type: "doc", content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Tavoite" }] },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }] }] },
    { type: "image", attrs: { src: "owner/abc.png" } },
  ] };
  expect(docToMarkdown(doc, (p) => `images/${p.split("/")[1]}`)).toBe("## Tavoite\n\n- a\n\n![](images/abc.png)");
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/claude.test.ts` — expected FAIL (module not found).
- [ ] **Step 3: Implement `src/lib/claude.ts`** with the interfaces above. `allowedRequests`: run from null/cancelled/failed/review/needs_input; cancel from queued/running; apply_migration only from needs_input+migration; merge and preview only from review; reject from review/needs_input/failed. `branchName`: lowercase, strip diacritics (NFD), non-alphanumerics → "-", trim dashes, cap total at 60. `docToMarkdown` handles paragraph, heading, bulletList, orderedList, listItem, codeBlock, blockquote, text marks bold/italic/code, image (look at `ticket-images.ts` for the image node's attribute name and use it), hardBreak; blocks joined by a blank line.
- [ ] **Step 4: Run** `npx vitest run src/lib/claude.test.ts` — expected PASS.
- [ ] **Step 5: Commit** `git add src/lib/claude.ts src/lib/claude.test.ts && git commit -m "Shared rules for Claude ticket runs."`

---

### Task 2: Database: state, runs, messages, request RPC

**Files:**
- Create: `supabase/migrations/20261214100000_add_claude_runner.sql`, `supabase/tests/claude_runner.sql`

**Interfaces:**
- Consumes: state names, request names and transitions from Task 1 (SQL must match `allowedRequests`).
- Produces:
  - `projects.runner jsonb not null default '{}'`.
  - `tickets`: `claude_state text null` (check in Task 1 states), `claude_input_kind text null` (check in kinds), `claude_request text null` (check in requests), `claude_requested_at timestamptz`, `claude_model text null`, `claude_cost_cap numeric(8,2) null`, `claude_session_id text null`, `claude_paused_until timestamptz null`, `claude_error text not null default ''`, `preview_port integer null`, `preview_requested_at timestamptz null`, `claude_heartbeat_at timestamptz null`. Partial index on `(claude_request) where claude_request is not null`.
  - `ticket_runs(id, owner_id, ticket_id, kind text check in ('build','followup','merge'), model, session_id, state text check in ('running','succeeded','failed','cancelled'), started_at, ended_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens int default 0, cost_usd numeric(10,4) default 0, error text default '', created_at, updated_at)`.
  - `ticket_messages(id, owner_id, ticket_id, author text check in ('developer','claude','runner'), body text default '', report jsonb null, created_at, updated_at)`.
  - Trigger `tickets_claude_status` (before update of `claude_state`): sets `status` from the Task 1 table; leaves it for `cancelled`/null.
  - `request_claude(p_ticket uuid, p_kind text, p_body text default null, p_model text default null, p_cost_cap numeric default null) returns void`, `security invoker`, granted to `authenticated` and `service_role`.

- [ ] **Step 1: Write `supabase/tests/claude_runner.sql`** in the style of `supabase/tests/projects_core.sql` (one `do $$` block in a rolled-back transaction, `raise exception` on failure). Assertions:
  - `request_claude(t, 'run')` on a ticket whose project has `runner->>'local_folder' = ''` raises.
  - With a local folder and a model: state becomes `queued`, `claude_request = 'run'`, `status = 'in_progress'`, a `developer` message is inserted when `p_body` is given, model and cap are stored (cap defaults to `runner->>'default_cost_cap'` or 10).
  - `run` raises when the summed `ticket_runs.cost_usd` ≥ `claude_cost_cap` and no higher `p_cost_cap` is given.
  - `merge` from `queued` raises; from `review` sets `claude_state = 'merging'`, `claude_request = 'merge'`.
  - `apply_migration` from `needs_input`/`question` raises; from `needs_input`/`migration` sets `claude_request = 'apply_migration'`, state `queued`.
  - `cancel` from `queued` sets state `cancelled` and clears the request directly; from `running` sets `claude_request = 'cancel'` and leaves the state.
  - `preview` from `review` sets `preview_requested_at` and leaves the state.
  - Setting `claude_state = 'merged'` sets `status = 'done'` and `completed_at` (existing trigger).
  - `anon` has no privileges on the new tables.
- [ ] **Step 2: Write the migration.** Follow `20261211120000_create_projects_core.sql` for table shape, composite FKs to `tickets(id, owner_id)`, RLS owner-only select/insert/update/delete on both tables (messages: developer may insert only `author = 'developer'`; runs: no insert/update for `authenticated`, the runner uses the secret key), FK indexes, `updated_at` triggers using the existing function. `request_claude` validates with the same transitions as `allowedRequests`, raising `'Pyyntö ei käy tässä tilassa'` otherwise.
- [ ] **Step 3: Ask the developer in chat for the go-ahead to apply the migration to the production project.** Wait for a yes.
- [ ] **Step 4: Apply** with the Supabase MCP `apply_migration` (name `add_claude_runner`), then run `supabase/tests/claude_runner.sql` with `execute_sql`. Expected: no exception. Run `get_advisors` (security) — expected: no new warnings for the new tables or function.
- [ ] **Step 5: Commit** the migration and test file.

---

### Task 3: Web data layer: fields, polling, requests

**Files:**
- Modify: `src/lib/projects.ts`, `src/components/projects/project-workspace.tsx`
- Create: `src/components/projects/use-claude-thread.ts`
- Test: `src/lib/claude.test.ts` (merge helper)

**Interfaces:**
- Consumes: Task 1 types; Task 2 columns and RPC.
- Produces:
  - `Ticket` gains `claude_state`, `claude_input_kind`, `claude_request`, `claude_model`, `claude_cost_cap`, `claude_paused_until`, `claude_error`, `preview_port`, `preview_requested_at` (typed from Task 1). `Project` gains `runner: unknown` (read through `parseRunnerSettings`).
  - `CLAUDE_TICKET_FIELDS: readonly (keyof Ticket)[]` and `mergeClaudeFields(tickets: Ticket[], fresh: Pick<Ticket, "id" | ...claude fields>[]): Ticket[]` in `src/lib/claude.ts` — replaces only those fields, returns the same array object when nothing changed.
  - In `useProject()`: `requestClaude(ticketId: string, kind: ClaudeRequest, opts?: { body?: string; model?: ClaudeModel; costCap?: number }): Promise<boolean>` (calls the RPC, notifies the error text on failure, then re-syncs).
  - `useClaudeThread(ticketId: string, active: boolean): { runs: TicketRun[]; messages: TicketMessage[]; totals: ReturnType<typeof usageTotals> }` — fetches once, then every 3 s while `active`.
  - `TicketRun`, `TicketMessage`, `ClaudeReport = { brief: string; problems: string[]; how_to_test: string[]; screenshots: { path: string; caption: string }[]; checks: { command: string; ok: boolean; output_tail: string }[]; migration_sql: string | null; destructive: string[]; question: string | null; preview_path: string }` exported from `src/lib/claude.ts`.

- [ ] **Step 1: Write the failing test** `it("merges only claude fields")`: a ticket with a local unsaved `title` change keeps its title while `claude_state` updates; an unchanged sync returns the identical array (`toBe`).
- [ ] **Step 2: Run** `npx vitest run src/lib/claude.test.ts` — FAIL.
- [ ] **Step 3: Implement** `mergeClaudeFields`, the type changes, and in `project-workspace.tsx` a `syncClaude()` next to `syncDerived()` that selects `id` + the Claude fields for the project and merges them. Run it every 4 s while any ticket in the project has `claude_state` in `queued | running | merging` or a non-null `claude_request`, and every 30 s otherwise while the tab is visible.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit` — PASS / no errors.
- [ ] **Step 5: Commit.**

---

### Task 4: Project settings: "Claude" section

**Files:**
- Create: `src/components/projects/runner-settings.tsx`
- Modify: `src/components/projects/project-settings.tsx`

**Interfaces:**
- Consumes: `parseRunnerSettings`, `RUNNER_DEFAULTS`, `CLAUDE_MODELS` (Task 1); `updateProject` (existing).
- Produces: `<RunnerSettingsFields value={RunnerSettings} onChange={(v: RunnerSettings) => void} />`, saved with the rest of the dialog as `runner`.

- [ ] **Step 1: Implement** the fields with Finnish labels: Kansio Macilla, Pohjahaara, Asennuskomento, Tarkistukset (one per line), Esikatselukomento (`{port}`), Esikatselun polku, Migraatiokansio, Migraation ajokomento (`{file}`), Kirjautuminen esikatseluun (Pois / Supabase), Salaisuustiedosto, Salaiset muuttujat (one per line), Oletusmalli, Kustannusraja ($). Hint under the folder: "Ilman kansiota tikettejä ei voi antaa Claudelle." Validate on save: folder empty or absolute (`/` prefix); `{port}` present when a preview command is set; `{file}` present when an apply command is set — show the error text in the dialog like the existing name check.
- [ ] **Step 2: Verify** in the browser preview: open a project's settings, fill the section, save, reopen — values persist. `npx tsc --noEmit` clean.
- [ ] **Step 3: Commit.**

---

### Task 5: Ticket panel: Claude section, thread, card badge

**Files:**
- Create: `src/components/projects/claude-section.tsx`, `src/components/projects/claude-thread.tsx`
- Modify: `src/components/projects/ticket-panel.tsx`, `src/components/projects/ticket-card.tsx`

**Interfaces:**
- Consumes: `useProject().requestClaude`, `useClaudeThread`, `allowedRequests`, `usageTotals`, `usagePill`, `CLAUDE_STATE_LABELS`, `ClaudeReport` (Tasks 1, 3). Screenshot paths are in the `ticket-images` bucket; render them with the existing `ticket-image.tsx`.
- Produces: `<ClaudeSection ticket={Ticket} />` mounted in `ticket-panel.tsx` above the description; `<ClaudeBadge ticket={Ticket} />` on `ticket-card.tsx` (state dot + label, hidden when `claude_state` is null).

- [ ] **Step 1: Implement** the section per the spec mock-up, showing buttons only when `allowedRequests` includes them:
  - no state / cancelled: model select (default project `default_model`), cap input (default project `default_cost_cap`), "Valmis Claudelle" (disabled with the folder hint when `local_folder` is empty).
  - queued/running: "● Työskentelee… <elapsed>" (or "Jonossa"), "Peru"; when `claude_paused_until` is set: "Odottaa käyttörajaa, jatkuu klo HH:MM".
  - review: latest Claude report — Yhteenveto, Mahdolliset ongelmat, Testattavaksi, screenshots, one ✓/✗ chip per check, "Avaa esikatselu ↗" (when `preview_port` is set, link `http://localhost:<port><preview_path>`; otherwise calls `requestClaude(id, "preview")` and opens the link once the port appears), "Valmis → main", "Hylkää".
  - needs_input: the question or the reason (merge conflict / failed checks with the output tail); for `migration`: the SQL in a collapsed `<details>`, the `destructive` lines as warnings, "Hyväksy ja aja migraatio".
  - failed: `claude_error` and the reply box.
  - Reply box "Vastaa Claudelle…" + "Lähetä" whenever `run` is allowed and a previous run exists; sends `requestClaude(id, "run", { body })`.
  - Pills under the section whenever totals.runs > 0: `usagePill(totals)` and "<n> ajoa".
  - "Hylkää": when a migration of this ticket was applied (latest report has `migration_sql` and the ticket left `needs_input/migration` via approval — read from messages with `author = 'runner'` and body starting "Migraatio ajettu"), confirm "Migraatio jää tietokantaan. Hylätäänkö silti? Voit myös pyytää Claudelta peruutusmigraation." first.
  - Thread below: every message in order; developer messages as plain text, Claude reports via `claude-thread.tsx`, runner messages as small system lines.
- [ ] **Step 2: Verify** in the browser preview with a ticket whose columns you set through `execute_sql` to each state (queued, running, review with a sample report and two runs, needs_input/migration, failed), screenshot each; reset the ticket afterwards. `npx tsc --noEmit`, `npm run lint` clean.
- [ ] **Step 3: Commit.**

---

### Task 6: MCP: Claude fields and `hand_to_claude`

**Files:**
- Modify: `src/lib/mcp/project-tools.ts`, `src/lib/mcp/project-helpers.ts`
- Test: `src/lib/mcp/project-helpers.test.ts`

**Interfaces:**
- Consumes: Task 1 (`CLAUDE_MODELS`, `usageTotals`), Task 2 RPC.
- Produces: `describeClaude(ticket, runs: RunUsage[]): { state, input_kind, model, cost_cap, paused_until, usage: { tokens, cost_usd, runs } } | null` in `project-helpers.ts`; `get_ticket` and `search_tickets` include `claude` from it; `get_ticket` also includes the last 10 `ticket_messages`. New tool `hand_to_claude({ ticket: string /* key like TII-42 */, model?: ClaudeModel, cost_cap?: number, message?: string })` calling `request_claude(..., 'run', ...)` after the same owner check the other ticket tools do.

- [ ] **Step 1: Write the failing test** `describeClaude` returns null for a ticket with no state and sums usage across runs otherwise.
- [ ] **Step 2: Run** `npx vitest run src/lib/mcp/project-helpers.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests — PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit.**

---

### Task 7: Runner foundation: config, db, env files, git

**Files:**
- Create: `scripts/claude-runner/config.ts`, `db.ts`, `env-file.ts`, `git.ts`, `env-file.test.ts`, `git.test.ts`
- Modify: `package.json` (devDependency `tsx`, script `"runner": "tsx scripts/claude-runner/runner.ts"`), `vitest.config.ts` (include `scripts/**/*.test.ts`)

**Interfaces:**
- Produces:
  - `loadConfig(path = ~/.tiistai-runner/config.env): RunnerConfig` with `{ supabaseUrl, secretKey, ownerId, home: string /* ~/.tiistai-runner */, runLimit: number /* 6 */, previewLimit: number /* 4 */, portRange: [number, number] /* [3100, 3199] */ }`.
  - `parseEnvFile(text: string): Record<string, string>`; `filterEnv(vars, secretNames: string[]): Record<string, string>`; `formatEnvFile(vars): string`.
  - `createDb(cfg): Db` — methods used by later tasks: `pendingRequests(): Promise<TicketJob[]>`, `claim(ticketId, request: ClaudeRequest, nextState: ClaudeState): Promise<boolean>` (one `update … where claude_request = request` returning a row), `setState(ticketId, patch: Partial<TicketRow>)`, `startRun(ticketId, kind, model): Promise<string>`, `finishRun(runId, patch)`, `heartbeat(ticketIds: string[])`, `addMessage(ticketId, author, body, report?)`, `uploadImage(localPath): Promise<string /* bucket path */>`, `downloadImage(path, dest)`, `staleTickets(olderThan: Date)`, `loadTicketContext(ticketId): Promise<TicketContext>` (ticket, project with parsed settings, feature, checklist, messages). All queries filter `owner_id = cfg.ownerId`.
  - `git.ts`: `ensureWorktree(sourceFolder, worktreePath, branch, base): Promise<void>` (fetch `origin`, `git worktree add -b <branch> <path> origin/<base>`, or reuse when it exists), `removeWorktree(sourceFolder, worktreePath, branch)`, `newMigrationFiles(worktree, base, folder): Promise<string[]>` (added vs `origin/<base>`), `rebaseOnBase(worktree, base): Promise<{ ok: true } | { ok: false; conflict: string }>` (aborts on conflict), `pushToBase(worktree, branch, base): Promise<{ ok: boolean; output: string }>` (`git push origin HEAD:<base>`, no force), `hasCommitsAhead(worktree, base): Promise<boolean>`.

- [ ] **Step 1: Write failing tests.**
  - `env-file.test.ts`: parses comments, quotes and `export ` prefixes; `filterEnv` drops listed names and keeps `NEXT_PUBLIC_*`.
  - `git.test.ts` (temp dirs, a bare "origin" repo, a source clone with an uncommitted change on a non-main branch): "creates a worktree on a new branch from origin/main"; "leaves the source checkout untouched" (source `git status --porcelain` and current branch are identical before/after create, rebase and remove); "lists new migration files"; "rebase reports a conflict and leaves no rebase in progress"; "pushes a fast-forward to main"; "refuses a non-fast-forward push".
- [ ] **Step 2: Run** `npx vitest run scripts/claude-runner` — FAIL.
- [ ] **Step 3: Implement.** Use `execFile` (never a shell string) for git. `db.ts` creates its client without `server-only` (do not import `src/lib/supabase/admin.ts`).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 8: Claude CLI driver, prompt, guard hook

**Files:**
- Create: `scripts/claude-runner/prompt.ts`, `claude-cli.ts`, `guard.ts`, `guard-hook.ts`, `prompt.test.ts`, `claude-cli.test.ts`, `guard.test.ts`, `fixtures/stream-ok.jsonl`, `fixtures/stream-budget.jsonl`, `fixtures/stream-limit.jsonl`

**Interfaces:**
- Consumes: `docToMarkdown`, `ClaudeReport` (Task 1/3), `TicketContext` (Task 7).
- Produces:
  - `REPORT_SCHEMA` (JSON Schema for `{ brief, problems, how_to_test, screenshots: [{ file, caption }], question: string | null, destructive: string[] }`).
  - `buildPrompt(ctx: TicketContext, opts: { imageFiles: Record<string, string>; screenshotCommand: string | null; checkCommands: string[]; migrationsFolder: string }): string` — first run.
  - `followUpPrompt(kind: "reply" | "after_migration" | "fix_conflict", body: string): string`.
  - `claudeArgs(o: { model: ClaudeModel; budgetUsd: number; sessionId: string | null; settingsPath: string }): string[]` → `-p --output-format stream-json --verbose --model <m> --max-budget-usd <n> --json-schema <REPORT_SCHEMA> --settings <path> --permission-mode bypassPermissions` plus `--resume <id>` when given.
  - `runClaude(o: { cwd; args; prompt; env; signal: AbortSignal; onEvent?: (e) => void }): Promise<ClaudeResult>` where `ClaudeResult = { ok: boolean; sessionId: string | null; report: ParsedReport | null; usage: RunUsage; stop: "done" | "budget" | "usage_limit" | "cancelled" | "error"; resetsAt: Date | null; error: string }`.
  - `parseStream(lines: string[]): Omit<ClaudeResult, "stop"> & { stop }` (pure; used by `runClaude`).
  - `detectUsageLimit(text: string, now: Date): { limited: boolean; resetsAt: Date | null }` — falls back to `now + 30 min` when no time is parseable.
  - `guardDecision(tool: string, input: Record<string, unknown>, ctx: { worktree: string; forbiddenPaths: string[]; applyCommand: string }): { allow: true } | { allow: false; reason: string }`.
  - `writeRunSettings(path, ctx): void` — a `--settings` file registering `guard-hook.ts` as a `PreToolUse` hook (command `tsx <abs path>/guard-hook.ts`, context passed through env `TIISTAI_GUARD`).

- [ ] **Step 1: Before writing code, check the installed CLI:** run `claude --help` and ask the `claude-code-guide` agent for (a) the stream-json `result` message fields for cost, usage, `structured_output` and `session_id`, (b) the result subtype when `--max-budget-usd` is hit, (c) the exact hook input JSON and the exit code that blocks a tool call, (d) what the CLI prints when the subscription usage limit is reached. Record a real sample of each in the `fixtures/` files (run a tiny `claude -p` in a temp dir with `--max-budget-usd 0.01` for the budget case; build the usage-limit fixture from the documented text).
- [ ] **Step 2: Write failing tests.**
  - `prompt.test.ts`: the prompt contains the ticket key and title, the Markdown description with local image paths, the checklist, each check command, the screenshot command when given and says "no screenshots" when null, and the rules "Älä pushaa"/"do not push", "do not run the migration", "commit on this branch", "migrations must be backward compatible; list anything destructive in `destructive`".
  - `claude-cli.test.ts`: `parseStream(stream-ok)` → ok, session id, report, usage summed; `stream-budget` → `stop: "budget"`; `stream-limit` → `stop: "usage_limit"` with `resetsAt`; `detectUsageLimit("…resets 3pm…", now)` → today 15:00 local; `claudeArgs` includes `--resume` only with a session and never `--bare`.
  - `guard.test.ts`: blocks `Bash` with `git push`, `git push origin x`, `git checkout main`, `git -C /other …`, the apply command, `supabase db push`, `psql`; blocks `Read`/`Edit`/`Write` of a path outside the worktree and of any `forbiddenPaths` entry (the project's own folder, `~/.tiistai-runner/config.env`); allows `npm test`, `git commit -am x`, reading `src/x.ts` inside the worktree.
- [ ] **Step 3: Run** `npx vitest run scripts/claude-runner` — FAIL.
- [ ] **Step 4: Implement.** `runClaude` spawns `claude` with `env` (already filtered by the caller; additionally delete `ANTHROPIC_API_KEY`), writes the prompt to stdin, parses lines as they arrive, kills the process on `signal` abort (`stop: "cancelled"`).
- [ ] **Step 5: Run** — PASS.
- [ ] **Step 6: Commit.**

---

### Task 9: Checks, previews, sign-in, screenshots

**Files:**
- Create: `scripts/claude-runner/checks.ts`, `previews.ts`, `sign-in.ts`, `screenshot.ts`, `checks.test.ts`, `previews.test.ts`, `src/app/dev/preview-login/route.ts`
- Modify: `package.json` (devDependency `playwright`; after install run `npx playwright install chromium`)

**Interfaces:**
- Produces:
  - `runChecks(cwd, commands: string[], env): Promise<{ command: string; ok: boolean; output_tail: string }[]>` — runs in order via `sh -c`, keeps going after a failure, last 40 lines of output each.
  - `class Previews { constructor(cfg, spawnFn?); start(ticketId, o: { cwd; command; env }): Promise<number /* port */>; stop(ticketId): void; stopAll(): void; running(): string[] }` — picks a free port in `portRange`, waits until it answers HTTP (timeout 120 s), stops the least recently started when `previewLimit` is reached.
  - `previewLink(o: { port: number; path: string; signIn: "off" | "supabase"; secrets: Record<string, string>; email: string }): Promise<string>` in `sign-in.ts` — for `supabase`: `auth.admin.generateLink({ type: "magiclink", email })` with the project's `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` from its secrets file, returns `http://localhost:<port>/dev/preview-login?token_hash=<hashed_token>&next=<path>`; for `off`: `http://localhost:<port><path>`.
  - `screenshot.ts` CLI: `tsx screenshot.ts <url-path> <out-name> [--full]` reads `TIISTAI_PREVIEW` (base URL + sign-in link) from env, signs in once per process by visiting the link, saves `<worktree>/.claude-shots/<out-name>.png`, prints the path.
  - `GET /dev/preview-login?token_hash&next` — returns 404 unless `process.env.NODE_ENV === "development"` **and** the request host is `localhost`/`127.0.0.1`; otherwise `verifyOtp({ type: "magiclink", token_hash })` with the server client (cookies set), redirect to `next` (only a path starting with `/`, else `/`).

- [ ] **Step 1: Write failing tests.**
  - `checks.test.ts`: a passing and a failing command both run, results in order, `ok` false for exit ≠ 0, tail capped at 40 lines.
  - `previews.test.ts` (with `node -e` HTTP servers as the command): ports are distinct and inside the range; the fifth start with limit 4 stops the oldest; `stop` frees the port.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Read `node_modules/next/dist/docs/` for route handlers and how cookies are set in a route handler in 16.3 before writing the route; reuse `src/lib/supabase/server.ts`.
- [ ] **Step 4: Run** tests — PASS. Verify the route: `npm run dev`, request `/dev/preview-login` without a token → error redirect, not a crash; `npm run build && npm start` then the same URL → 404.
- [ ] **Step 5: Commit.**

---

### Task 10: Jobs

**Files:**
- Create: `scripts/claude-runner/jobs.ts`, `jobs.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 7–9; `Db`, `runClaude`, `runChecks`, `Previews`, `previewLink`, git helpers.
- Produces: `type JobDeps = { db: Db; cfg: RunnerConfig; claude: typeof runClaude; previews: Previews; now: () => Date }` and
  - `buildJob(deps, ticketId, signal): Promise<void>` — first run and every reply (`followUpPrompt("reply")` when a session exists).
  - `applyMigrationJob(deps, ticketId, signal)`.
  - `mergeJob(deps, ticketId)`.
  - `rejectJob(deps, ticketId)`.
  - `previewJob(deps, ticketId)`.
  - `migrationLocks: Map<string /* project id */, Promise<void>>` used by `applyMigrationJob`.

Flow of `buildJob` (the algorithm the tests pin):
1. Load context; `ensureWorktree`; write the filtered env file (secrets file minus `secret_vars`) into the worktree; add `.claude-shots/` to `.git/info/exclude`; download ticket images to `.claude-images/`; run `install_command` (failure → `failed` with the tail).
2. If the project has a preview command: start the preview with the **full** secrets as process env, compute the link, expose `screenshot.ts` to Claude with `TIISTAI_PREVIEW`.
3. `startRun`; `runClaude` with budget = cap − spent so far; heartbeat every 30 s.
4. On `usage_limit`: finish run, set `claude_state = 'queued'`, `claude_request = 'run'`, `claude_paused_until = resetsAt`; return. On `cancelled`: `cancelled`. On `budget`: `failed` with "Kustannusraja täyttyi". On `error`: `failed` with the error.
5. Run checks (runner's own). Upload screenshots (report `file` → bucket `path`). When `migrations_folder` is set, detect `newMigrationFiles` and read their SQL; when it is empty, skip the gate entirely.
6. Add a `claude` message with the full `ClaudeReport` (checks, screenshots as bucket paths, `migration_sql`, `destructive`, `preview_path`).
7. Next state: `needs_input/question` if the report has a question; else `needs_input/migration` if there are new migration files not yet applied (track applied files in a runner message "Migraatio ajettu: <file>"); else `review` with `preview_port`. When not `review`, stop the preview.

- [ ] **Step 1: Write failing tests** with a fake `claude` (returns canned `ClaudeResult`s and commits a file in the worktree), a fake `Db` (in-memory), real temp git repos from Task 7's helpers, and `node -e` servers for previews:
  - "first run ends in review with report, checks and preview port"
  - "report with a question → needs_input/question, preview stopped"
  - "new migration file → needs_input/migration with its SQL"
  - "worktree env file has no secret vars; preview env has them"
  - "usage limit → queued with paused_until, run finished, not failed"
  - "budget hit → failed 'Kustannusraja täyttyi', branch kept"
  - "reply resumes with the stored session id"
  - "applies only the ticket's own migration file" (two worktrees with different files; the apply command records `{file}`)
  - "serialises migration approvals per project" (second apply starts after the first resolves)
  - "after migration → follow-up run → review"
  - "merge: rebases, rechecks, pushes, removes worktree, state merged"
  - "conflict → merge_conflict, nothing pushed"
  - "failing check → checks_failed, nothing pushed"
  - "reject removes worktree and branch, state cancelled"
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `jobs.ts`. `mergeJob`: stop preview; `rebaseOnBase` (conflict → `needs_input/merge_conflict` + runner message with the conflict); `runChecks` (failure → `needs_input/checks_failed` + tails); `pushToBase` (rejected → fetch, retry once, then `checks_failed`-style message "Main muuttui, yritä uudelleen"); `removeWorktree`; `merged`; runner message "Yhdistetty mainiin <sha>". `applyMigrationJob`: under the project lock, run `migration_apply_command` with `{file}` replaced (shell-quoted) for each not-yet-applied file in the worktree with the **full** secrets env; failure → `needs_input/migration` with the output; success → runner message "Migraatio ajettu: <file>", then `buildJob` with `followUpPrompt("after_migration")`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit.**

---

### Task 11: Runner loop, launchd, Tiistai's own settings

**Files:**
- Create: `scripts/claude-runner/runner.ts`, `runner.test.ts`, `install.sh`, `com.tiistai.claude-runner.plist`, `README.md`

**Interfaces:**
- Consumes: Task 10 jobs, `Db`.
- Produces: `class Runner { constructor(deps: JobDeps); tick(): Promise<void>; start(intervalMs = 3000): void; stop(): Promise<void> }`.

Loop rules (`tick`):
- On first tick: `staleTickets(now − 5 min)` with state `running`/`merging` → `failed`, `claude_error = "Ajuri pysähtyi"`; finish their open runs as `failed`.
- If a pause is active (`claude_paused_until` in the future on any queued ticket from a usage limit), claim nothing new until then.
- For each pending request, oldest first: `cancel` → abort that ticket's controller (or set `cancelled` if not running here); `preview` → `previewJob`; `reject` → `rejectJob`; `merge` → `mergeJob`; `run`/`apply_migration` → only while active runs < `runLimit`. Claim with `db.claim` before starting; a lost claim is skipped.
- Heartbeat all active tickets every 30 s.
- After a merge into the Tiistai repo itself (project `local_folder` equals the runner's source repo's origin), `git pull` in `~/.tiistai-runner/self` and exit 0 when idle so launchd restarts it on the new code.

- [ ] **Step 1: Write failing tests** with fake jobs and fake db: "sweeps stale runs to failed"; "never runs more than runLimit at once"; "a lost claim is skipped"; "cancel aborts the running job's signal"; "pauses the queue on usage limit" (no claims before `paused_until`, claims after).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `runner.ts` (with a `main()` that loads config and starts, `SIGTERM` → `stop()`: abort runs, which requeue themselves, stop previews).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Write `install.sh`**: create `~/.tiistai-runner/{worktrees,logs}`; write `config.env` from this repo's `.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `MCP_OWNER_ID` → `OWNER_ID`) with mode 600; `git worktree add ~/.tiistai-runner/self main` (or `git -C … pull` when it exists) and `npm ci` there; check `claude` is on PATH and logged in (`claude -p "ok" --max-budget-usd 0.05` succeeds) else print how to log in; install the plist to `~/Library/LaunchAgents/` with `KeepAlive`, `RunAtLoad`, logs to `~/.tiistai-runner/logs/`, the developer's PATH; `launchctl bootstrap gui/$UID`. `README.md`: install, uninstall, logs, how to fill project settings.
- [ ] **Step 6: Ask the developer before running `install.sh`** (it installs a login agent). On yes, run it and check `launchctl print gui/$UID/com.tiistai.claude-runner` shows it running and the log shows "Ajuri käynnissä".
- [ ] **Step 7: Fill Tiistai's own settings** through the UI: folder `/Users/akukettunen/Desktop/tuesday`, install `npm ci`, checks `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, preview `npm run dev -- -p {port}`, path `/projects`, migrations `supabase/migrations`, apply command (ask the developer which they use: `psql "$DATABASE_URL" -f {file}` needs `DATABASE_URL` in `.env.local`), sign-in `supabase`, secrets file `.env.local`, secret vars `SUPABASE_SECRET_KEY`, `MCP_TOKEN`, `MAIL_ENCRYPTION_KEY`, `DATABASE_URL`.
- [ ] **Step 8: Commit.**

---

### Task 12: End-to-end check on a real ticket

- [ ] **Step 1:** Create a small Tiistai ticket ("Näytä tiketin numero kortissa lihavoituna" or similar cosmetic change), choose Haiku 5.5, cap $2, "Valmis Claudelle".
- [ ] **Step 2:** Watch it go queued → running → review within the run; check the report has a brief, check chips, at least one screenshot, pills, and that "Avaa esikatselu" opens the page signed in.
- [ ] **Step 3:** Reply "tee siitä vähän isompi" and confirm the same session resumes (same `claude_session_id`, a second run row, totals add up).
- [ ] **Step 4:** Ask the developer before pressing "Valmis → main" (it pushes to main and deploys). On yes: confirm `merged`, the commit on `origin/main`, the worktree and preview gone.
- [ ] **Step 5:** Kill the runner mid-run on a second test ticket, restart it, confirm the ticket becomes `failed` with "Ajuri pysähtyi", then reply to rerun it and reject it — worktree and branch removed.
