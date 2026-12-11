# Projektit — Milestones and Roadmap (build step 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Milestones with target dates as the product timeline: a Roadmap tab, must/nice scope, progress and scope-creep counts, a release checklist, and a ship flow.

**Architecture:** One new table (`milestones`) plus `milestone_id` on features and tickets. Rules every writer must obey live in the database: feature stage follows milestone assignment, a ticket's effective milestone and `milestone_added_at`, `started_at`, the ban on adding to a shipped milestone, and shipping as one function (`ship_milestone`). Counting and dates are pure functions in `src/lib/projects.ts`, unit-tested. UI extends the existing `ProjectWorkspace` context and panels.

**Tech Stack:** as the core plan — Next.js 16.3, React 19, Supabase, Tailwind 4, dnd-kit, Vitest 3.

**Spec:** `docs/superpowers/specs/2026-12-11-projects-design.md` — sections "Milestone", "Feature", "Ticket", "Removing things", "Screens → Roadmap", "Projektit (overview)". Built on the core from `docs/superpowers/plans/2026-12-11-projects-core.md`.

## Global Constraints

- Everything in the core plan's Global Constraints still applies (Next docs in `node_modules/next/dist/docs/`, table conventions, Finnish UI, no new runtime dependencies, do not edit `board-workspace.tsx` or `front-page/`).
- `projects` has **column-level grants**. Any new app-writable column on `projects` needs an explicit `grant insert (...), update (...)`. `next_ticket_number` stays unwritable.
- The Supabase project is live. **Ask the user before applying the migration.** Run `supabase/tests/*.sql` through Supabase MCP `execute_sql`; each file is wrapped in `begin; … rollback;`.
- No forecast, velocity, pace or automatic health status (user decision). The only deadline signals are: days left, must/nice progress, tickets added since start, checklist progress, and a red date when overdue.
- A shipped milestone is a live view, not a snapshot.
- After each task: `npx tsc --noEmit`, `npx eslint src/app/projects src/components/projects src/lib/projects.ts` and `npm test` pass. Commit per task.
- Browser checks use a throwaway project (key `TES`); delete it at the end. Do not touch the user's own projects (e.g. `EPE`).

## Review Focus

1. **Shipping with unfinished work** — unfinished features move whole (done tickets included) to the chosen target, unfinished loose tickets move too, and nothing unfinished remains under the shipped milestone. → Task 1 SQL test.
2. **Adding to a shipped milestone** by any path (feature assign, loose ticket assign, ship target, drag on the roadmap) is refused with a clear message, and the UI never offers shipped milestones as a target. → Task 1 SQL test, Task 4/6 browser checks.
3. **Deleting a milestone that has features and loose tickets** deletes nothing else: features fall back to Myöhemmin (planned → shaped), loose tickets lose the milestone. → Task 1 SQL test.
4. **A milestone with no target date, or a date in the past** — undated sorts last and shows no countdown; overdue shows the date in red and "myöhässä N pv", never a negative day count. → Task 2 unit tests.
5. **A must feature with no tickets** is flagged "ei tikettejä" and does not make the milestone look done (0/0 must not read as complete). → Task 2 unit tests.

---

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261212100000_add_milestones.sql` | Table, columns, triggers, `ship_milestone`, RLS |
| `supabase/tests/projects_milestones.sql` | Rolled-back assertions |
| `src/lib/projects.ts` (+ `.test.ts`) | `Milestone` type, progress and date helpers |
| `src/app/projects/page.tsx`, `src/app/projects/[key]/page.tsx` | Load milestones |
| `src/components/projects/project-workspace.tsx` | Milestones in context; mutations; Roadmap tab entry |
| `src/components/projects/roadmap-tab.tsx` | Milestone columns, feature cards, drag between columns, shipped list |
| `src/components/projects/milestone-panel.tsx` | One milestone: fields, checklist, ship, delete |
| `src/components/projects/ship-dialog.tsx` | Confirm shipping and choose where unfinished work goes |
| `src/components/projects/feature-panel.tsx`, `ticket-panel.tsx`, `tickets-tab.tsx`, `features-tab.tsx` | Milestone and must/nice fields; milestone filter |
| `src/components/projects/project-settings.tsx` | Release checklist template editor |
| `src/components/projects/projects-overview.tsx` | Next milestone, days left, must progress per project |

---

### Task 1: Database

**Files:** Create `supabase/migrations/20261212100000_add_milestones.sql`, `supabase/tests/projects_milestones.sql`.

**Interfaces — Produces:**

- `milestones`: `id, owner_id, project_id, name text (1–80), description text default '', target_date date null, started_at timestamptz null, shipped_at timestamptz null, checklist jsonb default '[]' (array of {text, done}), created_at, updated_at`. FK `(project_id, owner_id)` → projects `on delete cascade`. Owner-only RLS, grants as for `project_features`, touch trigger.
- `project_features.milestone_id uuid null`, `tickets.milestone_id uuid null`, both FK `(milestone_id, owner_id)` → milestones `on delete set null (milestone_id)`; indexes.
- `tickets.milestone_added_at timestamptz null`.
- Triggers:
  - **insert milestone**: when `checklist` is empty, fill it from the project's `release_checklist` as `{text, done:false}` items.
  - **feature write**: milestone must be in the same project. When `milestone_id` goes null → value and stage is `idea`/`shaped`, stage := `planned`. When value → null and stage is `planned`, stage := `shaped`. Deleting a milestone must have the same effect (the `set null` fires this trigger).
  - **ticket write**: milestone must be in the same project. If `feature_id` is not null, `milestone_id := null` (a ticket under a feature takes the feature's milestone).
  - **effective milestone** of a ticket = its feature's `milestone_id`, else its own. Whenever it changes (ticket insert, ticket `feature_id`/`milestone_id` change, feature `milestone_id` change), set `milestone_added_at := now()`, or null when there is none.
  - **started_at**: when a ticket's status becomes `in_progress` and its effective milestone has `started_at is null`, set it to `now()`.
  - **shipped is closed**: reject giving a feature or ticket a `milestone_id` whose milestone has `shipped_at` set (message `milestone is shipped`). Rows already there may stay and be edited.
- `ship_milestone(p_milestone uuid, p_move_to uuid default null) returns void`, `security invoker`, `search_path = ''`:
  - raise if the milestone is already shipped, or `p_move_to` is the same milestone, shipped, or in another project;
  - a feature is **finished** when its stage is `shipped`, or it has at least one `done` ticket and no ticket outside `done`/`cancelled`;
  - finished features in the milestone get stage `shipped`; every other feature gets `milestone_id := p_move_to` (stage follows the feature trigger);
  - loose tickets (no feature) not `done`/`cancelled` get `milestone_id := p_move_to`;
  - set `shipped_at := now()`, and `started_at := coalesce(started_at, now())`.
  - Un-shipping is a plain `update milestones set shipped_at = null`.
  - `revoke execute … from public, anon; grant execute … to authenticated`.

- [ ] **Step 1: Write `supabase/tests/projects_milestones.sql`** (same style as `projects_core.sql`, including a section run as `set local role authenticated` with the JWT `sub` claim). Assert:
  - milestone created in a project whose `release_checklist` is `["A","B"]` gets checklist `[{"text":"A","done":false},{"text":"B","done":false}]`.
  - assign an `idea` feature → `planned`; unassign → `shaped`; assign a `building` feature → stays `building`.
  - ticket created under a feature in a milestone has `milestone_added_at` set and `milestone_id` null; a loose ticket given `milestone_id` has it set; giving a featured ticket a `milestone_id` leaves it null.
  - moving a feature to another milestone changes its tickets' `milestone_added_at`; removing it nulls them.
  - first ticket to `in_progress` sets the milestone's `started_at`; a second does not change it.
  - milestone from another project on a feature or ticket → raises.
  - **ship**: milestone M with feature F1 (tickets done + cancelled), F2 (one done, one todo), F3 (stage shipped, no tickets), F4 (no tickets, stage planned), loose tickets L1 (done) and L2 (todo); `ship_milestone(M, N)` → F1 and F3 in M with stage `shipped`; F2 and F4 in N (F2's done ticket's effective milestone is N); L1 stays in M, L2 in N; `M.shipped_at` set.
  - `ship_milestone(M, null)` variant → unfinished go to no milestone, F4 stage `shaped`.
  - after shipping: assigning a feature or loose ticket to M raises `milestone is shipped`; `ship_milestone(M)` again raises; `ship_milestone(N, M)` raises.
  - un-ship clears `shipped_at`; moved features stay where they are.
  - delete milestone N → its features have `milestone_id` null and `planned` ones are `shaped`; loose tickets have `milestone_id` null; no feature or ticket was deleted.
  - as role `authenticated`: all of create milestone, assign, tick a checklist item (`update milestones set checklist = …`), and `ship_milestone` succeed for the owner.
- [ ] **Step 2: Run it** — expected: fails with `relation "public.milestones" does not exist`.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Ask the user, apply** (`apply_migration`, name `add_milestones`), run `get_advisors` security + performance, fix anything on the new objects.
- [ ] **Step 5: Run both SQL test files** — expected: no exception; `select count(*) from public.milestones` unchanged afterwards.
- [ ] **Step 6: Commit** — `"Add milestones schema and ship function."`

---

### Task 2: Helpers

**Files:** Modify `src/lib/projects.ts`, `src/lib/projects.test.ts`.

**Interfaces — Produces:**

```ts
export type ChecklistItem = { text: string; done: boolean };
export type Milestone = {
  id: string; owner_id: string; project_id: string; name: string; description: string;
  target_date: string | null; started_at: string | null; shipped_at: string | null;
  checklist: ChecklistItem[]; created_at: string; updated_at: string;
};
// Feature gains: milestone_id: string | null.   Ticket gains: milestone_id: string | null; milestone_added_at: string | null.
export type ProjectTab = "roadmap" | "features" | "tickets";
export function defaultTab(phase: ProjectPhase): ProjectTab;        // building → roadmap, live → tickets, else features
export function effectiveMilestoneId(ticket: Ticket, features: Feature[]): string | null;
export function openMilestones(milestones: Milestone[]): Milestone[];   // not shipped; by target_date ascending, undated last, then created_at
export function shippedMilestones(milestones: Milestone[]): Milestone[]; // newest shipped first
export function nextMilestone(milestones: Milestone[]): Milestone | null; // first of openMilestones
export type Countdown = { kind: "none" } | { kind: "left"; days: number } | { kind: "today" } | { kind: "overdue"; days: number };
export function countdown(milestone: Pick<Milestone, "target_date" | "shipped_at">, today: string): Countdown; // shipped or undated → none
export function countdownLabel(c: Countdown): string;   // "", "35 pv jäljellä", "tänään", "myöhässä 3 pv"
export type MilestoneProgress = {
  must: { done: number; total: number }; nice: { done: number; total: number };
  added: number;                 // tickets with milestone_added_at after started_at; 0 when not started
  unbrokenMust: Feature[];       // must features with no non-cancelled tickets
  checklist: { done: number; total: number };
  openTickets: number;           // must + nice tickets not done/cancelled
};
export function milestoneProgress(milestone: Milestone, features: Feature[], tickets: Ticket[]): MilestoneProgress;
export function isFeatureFinished(feature: Feature, tickets: Ticket[]): boolean; // same rule as ship_milestone
export function templateToChecklist(template: string[]): ChecklistItem[];
```

Counting rules for `milestoneProgress`: tickets are counted by effective milestone; cancelled tickets are excluded; a ticket under a `nice` feature counts as nice, everything else (must features, loose tickets) as must.

- [ ] **Step 1: Write failing tests** covering, with exact values:
  - `defaultTab("building")` is `"roadmap"`; `"live"` → `"tickets"`; `"idea"` → `"features"`.
  - `openMilestones` orders `2027-01-15`, `2027-03-01`, undated; excludes shipped. `nextMilestone([])` is null.
  - `countdown` with today `2026-12-11`: target `2027-01-15` → `{kind:"left", days:35}`; `2026-12-11` → `today`; `2026-12-08` → `{kind:"overdue", days:3}`; null target → `none`; shipped → `none`. Labels: `"35 pv jäljellä"`, `"tänään"`, `"myöhässä 3 pv"`, `""`.
  - `milestoneProgress`: must feature with done+todo+cancelled tickets, nice feature with one done, one loose done ticket, one loose ticket in another milestone → `must {2,3}`, `nice {1,1}`, `openTickets 1`.
  - `added`: `started_at` `2026-12-01T00:00:00Z`, tickets added `2026-11-30…` and `2026-12-05…` → `1`; `started_at` null → `0`.
  - `unbrokenMust`: a must feature with only cancelled tickets is listed; a nice feature with none is not.
  - `checklist`: `[{done:true},{done:false}]` → `{1,2}`.
  - `isFeatureFinished`: stage shipped with no tickets → true; done+cancelled → true; done+todo → false; no tickets, stage planned → false; only cancelled → false.
  - `effectiveMilestoneId`: featured ticket → feature's milestone even if its own `milestone_id` is set; loose ticket → its own.
- [ ] **Step 2: Run** `npm test` — expected: new tests fail (not a function).
- [ ] **Step 3: Implement.** Reuse `addDays`/date helpers from `src/lib/planning.ts` if they fit; dates are plain `YYYY-MM-DD` comparisons in UTC.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` — expected: pass. (Type errors in components from the new `Feature`/`Ticket` fields are fixed here by updating test fixtures and any object literals.)
- [ ] **Step 5: Commit** — `"Add milestone progress and date helpers."`

---

### Task 3: Loading and workspace state

**Files:** Modify `src/app/projects/[key]/page.tsx`, `src/app/projects/page.tsx`, `src/components/projects/project-workspace.tsx`.

**Interfaces — Produces** (added to `useProject()`):

```ts
milestones: Milestone[];
createMilestone(input: { name: string; target_date: string | null }): Promise<Milestone | null>;
updateMilestone(id: string, patch: Partial<Pick<Milestone, "name" | "description" | "target_date" | "started_at" | "checklist">>): Promise<void>;
deleteMilestone(id: string): Promise<void>;
shipMilestone(id: string, moveTo: string | null): Promise<boolean>;
unshipMilestone(id: string): Promise<void>;
openMilestone(id: string | null): void;
reload(): Promise<void>;   // re-reads features, tickets (with tag ids) and milestones for this project
```

- `ProjectWorkspace` takes a `milestones` prop; `page.tsx` loads them with `fetchAllRows` ordered by `created_at`. Accept `?tab=roadmap`.
- `updateFeature`: when the patch has `milestone_id`, mirror the stage rule locally (null→value: idea/shaped → planned; value→null: planned → shaped) and set/clear `milestone_added_at` on that feature's tickets to "now"/null. `updateTicket`: add `milestone_added_at` to the fields `mergeSaved` takes from the saved row (extend `mergeSaved` and its test).
- `deleteMilestone`: optimistic, mirroring the database (features to no milestone, planned → shaped; loose tickets lose it); rollback restores only what it removed, as the other deletes do.
- `shipMilestone`: `supabase.rpc("ship_milestone", { p_milestone, p_move_to })`; on success `await reload()` (the function touches many rows) and return true; on error `notify` and return false. `unshipMilestone`: plain update, optimistic.
- Database error `milestone is shipped` is shown as `Milestone on jo julkaistu.`.
- Overview page: also load open milestones and the tickets/features needed to compute, per project, `nextMilestone` and its `must` progress on the server; pass as `milestoneInfo: Record<projectId, { name: string; target_date: string | null; must: { done: number; total: number } } | undefined>`.

- [ ] **Step 1:** Implement loading and the context additions. No UI yet beyond a `Roadmap` entry in `TABS` (first position) rendering a placeholder.
- [ ] **Step 2: Verify:** `/projects/TES?tab=roadmap` loads; a `building` project opens on Roadmap; tsc, eslint and `npm test` pass.
- [ ] **Step 3: Commit** — `"Load milestones and add milestone actions to the project workspace."`

---

### Task 4: Roadmap tab

**Files:** Create `src/components/projects/roadmap-tab.tsx`. Modify `project-workspace.tsx`.

**Interfaces:** Consumes Task 2 helpers and Task 3 context. Produces `RoadmapTab()`.

- [ ] **Step 1: Columns** — one per `openMilestones`, then a last column "Myöhemmin" (features with no milestone, any stage except `shipped`). Horizontal scroll like the ticket board. A "+ Milestone" control after the columns asks for a name and optional date and calls `createMilestone`.
- [ ] **Step 2: Column header** — name; `shortDateFi(target_date)` and `countdownLabel` (date and label red when `overdue`); line 2 `Must {d}/{t} · Nice {d}/{t}` (omit Nice when total is 0) and `· +{added} lisätty aloituksen jälkeen` when `added > 0`; line 3 `Checklist {d}/{t}` when total > 0. Clicking the header calls `openMilestone`.
- [ ] **Step 3: Feature cards** — title, stage label, a `Must`/`Nice` chip, ticket progress `done/total`, and `ei tikettejä` in amber for features in `unbrokenMust`. Click → `openFeature`. Must cards sort before nice, then by `position`.
- [ ] **Step 4: Drag and drop** (dnd-kit, as in `tickets-tab.tsx`): dropping a feature on another column calls `updateFeature(id, { milestone_id })` (null for Myöhemmin).
- [ ] **Step 5: Shipped list** — below the board, a collapsed "Julkaistu ({n})" section listing `shippedMilestones` with name, shipped date and must count; click → `openMilestone`. Shipped milestones are never drop targets.
- [ ] **Step 6: Verify in the browser:** create `v0.1` dated 5 weeks out and `v0.2` undated → order is v0.1, v0.2, Myöhemmin; drag an idea feature into v0.1 → it shows `Suunniteltu` and survives reload; drag it back → `Muotoiltu`; add tickets under a must feature and move one to Työn alla → `Must 0/2`, and after another ticket is added `+1 lisätty aloituksen jälkeen`; a must feature without tickets shows `ei tikettejä`; set a past date → red date with `myöhässä N pv`. Check the `mobile` preset.
- [ ] **Step 7: Commit** — `"Add roadmap tab."`

---

### Task 5: Milestone panel, checklist and shipping

**Files:** Create `src/components/projects/milestone-panel.tsx`, `src/components/projects/ship-dialog.tsx`. Modify `project-workspace.tsx`, `project-settings.tsx`.

**Interfaces:** Produces `MilestonePanel({ milestoneId })`, `ShipDialog({ milestoneId, onClose })`.

- [ ] **Step 1: `MilestonePanel`** (`SidePanel`): editable name; target date (`<input type="date">`, clearable); description (plain textarea, saved on blur); the same progress lines as the column header; "Aloitettu {date}" or a button "Merkitse aloitetuksi" (sets `started_at` to now); lists of its features (must first) and loose tickets, each opening its own panel.
- [ ] **Step 2: Checklist** — items with checkboxes (toggle saves immediately through `updateMilestone({ checklist })`), an add input, and a remove button per item. Editing here does not change the project template.
- [ ] **Step 3: Template editor** in `ProjectSettings` — "Julkaisun checklist (pohja uusille milestoneille)": ordered list of strings with add and remove, saved with the rest of the settings via `updateProject({ release_checklist })`.
- [ ] **Step 4: `ShipDialog`** — opened by "Merkitse julkaistuksi" in the panel. Shows: finished vs unfinished features (by `isFeatureFinished`), open loose tickets, unchecked checklist items. If anything is unfinished or unchecked it says so plainly and offers a target select: "Myöhemmin" (default) or any other open milestone. Confirm calls `shipMilestone(id, target)`; on success closes the dialog and the panel. With nothing unfinished it is a one-click confirm.
- [ ] **Step 5: Shipped state** — a shipped milestone's panel is read-only except "Peru julkaisu" (`unshipMilestone`), and shows the shipped date.
- [ ] **Step 6: Delete** — "Poista milestone" with a confirmation stating that its features move to Myöhemmin and nothing else is deleted.
- [ ] **Step 7: Verify in the browser:** add template items in settings → a new milestone starts with them unchecked; tick one → `Checklist 1/2` on the roadmap; ship a milestone with one finished and one unfinished feature choosing another milestone → finished one is `Julkaistu` under the shipped milestone, the unfinished one (with its done ticket) is in the target; the shipped milestone appears under "Julkaistu"; "Peru julkaisu" brings it back as a column; delete a milestone → its features are in Myöhemmin and its tickets still exist.
- [ ] **Step 8: Commit** — `"Add milestone panel, release checklist and ship flow."`

---

### Task 6: Fields, filter and overview

**Files:** Modify `feature-panel.tsx`, `features-tab.tsx`, `ticket-panel.tsx`, `tickets-tab.tsx`, `ticket-card.tsx`, `projects-overview.tsx`, `src/lib/projects.ts` (+ test).

- [ ] **Step 1: Failing tests** — `TicketFilters` gains `milestoneId: string | "none" | null`; `filterTickets(tickets, filters, features)` filters by **effective** milestone (a featured ticket matches its feature's milestone; `"none"` matches tickets with no effective milestone); `EMPTY_FILTERS.milestoneId` is null and `hasFilters` counts it. Update existing `filterTickets` call sites and tests for the new third argument.
- [ ] **Step 2: Implement** and get the suite green.
- [ ] **Step 3: Feature panel** — a Milestone select (open milestones + "Ei milestonea"; a shipped milestone appears only if it is the current value) and a Must/Nice toggle shown when a milestone is set. Features tab rows show the milestone name.
- [ ] **Step 4: Ticket panel** — a Milestone row: for a ticket with a feature, read-only text of the feature's milestone ("featuren kautta"); for a loose ticket, a select of open milestones. Ticket cards show the effective milestone name in small text.
- [ ] **Step 5: Tickets filter** — a Milestone select (open milestones + "Ei milestonea").
- [ ] **Step 6: Overview rows** — after the name and key: `{milestone name} · {date} · {countdownLabel}` (red when overdue) and `Must {d}/{t}`; `ei milestonea` in muted text when a non-idea project has none. Existing feature/bug/triage counts stay.
- [ ] **Step 7: Verify in the browser:** set a feature's milestone and Nice in the panel → roadmap card moves and shows `Nice`; a loose bug assigned to a milestone counts in its Must; filtering tickets by the milestone shows featured and loose tickets together; the overview row shows the next milestone with days left; no console errors. Run `npm run build`.
- [ ] **Step 8: Commit** — `"Add milestone fields, filter and overview info."`

---

## Not in this plan

Planned tickets on Etusivu, plan controls in the ticket panel, quick-add to a project (step 3). MCP tools (step 4). Reordering milestones by hand (order is by date). A snapshot/history of what a milestone contained when shipped.
