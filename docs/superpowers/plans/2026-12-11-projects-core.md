# Projektit — Core (build step 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working Projects area: create projects, collect features, and run tickets with tags on a kanban, separate from personal boards.

**Architecture:** New Postgres tables (`projects`, `project_features`, `project_tags`, `tickets`, `ticket_tags`) with the rules that must hold for every writer (ticket numbering, default status, `completed_at`, feature → building) in database triggers. Server components under `/projects` load rows with the user's Supabase client; client components mutate directly through the browser client with optimistic state, the same way Etusivu does. Pure logic lives in `src/lib/projects.ts` and is unit-tested.

**Tech Stack:** Next.js 16.3 (App Router), React 19, Supabase (Postgres + RLS), Tailwind 4, dnd-kit, Tiptap, lucide-react. New dev dependency: Vitest (the repo has no test runner).

**Spec:** `docs/superpowers/specs/2026-12-11-projects-design.md` — read it first. This plan covers its build step 1 only. Milestones/roadmap (step 2), Etusivu bridge + quick-add (step 3) and MCP tools (step 4) get their own plans.

## Global Constraints

- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (`AGENTS.md`). Route params are a Promise: `export default async function Page({ params }: PageProps<"/projects/[key]">)`, as in `src/app/putkiajo/deals/[id]/page.tsx`.
- Every table: `owner_id uuid not null references auth.users(id) on delete cascade`, `unique (id, owner_id)`, composite `(x_id, owner_id)` foreign keys, RLS enabled with four owner-only policies using `(select auth.uid()) = owner_id`, `revoke all ... from anon`, `grant select, insert, update, delete ... to authenticated`, an index on every foreign key, `created_at` / `updated_at timestamptz not null default now()`. Copy the shape from `supabase/migrations/20261125124912_front_page_planning.sql` (`time_blocks`).
- UI copy is Finnish. Dates are `YYYY-MM-DD` in Europe/Helsinki via `src/lib/planning.ts`.
- No new runtime dependencies. Use dnd-kit, Tiptap (`DocEditor` from `src/components/doc-editor.tsx`: `{ content: JSONContent; onChange }`), lucide-react.
- Do not edit `src/components/board-workspace.tsx` or anything under `src/components/front-page/`.
- The Supabase project is the live one (no local stack, no CLI). **Ask the user before applying the migration**; apply it with the Supabase MCP `apply_migration` tool using the same name as the file.
- After each task: `npm run lint`, `npx tsc --noEmit` and `npm test` pass. Commit per task; commit `AGENTS.md`/`CLAUDE.md` changes that `next dev` regenerates along with the work.

## Review Focus

1. **Two tickets created at the same moment in one project** (UI and, later, MCP) get different numbers and neither insert fails. → Task 1 SQL test.
2. **Project key typed in lowercase, with spaces, or already used** → uppercased and trimmed before saving; invalid or duplicate shows a Finnish error and creates nothing. → Task 2 unit tests, Task 3 browser check.
3. **A project with more than 1000 tickets** (Supabase returns 1000 rows by default) still shows them all on the kanban. → Task 4 loads with paging; unit test for `fetchAllRows`.
4. **Deleting a feature that has tickets** keeps the tickets, now without a feature; deleting a project removes its features, tickets and tags. → Task 1 SQL test.
5. **Opening `/projects/XYZ` for a key that doesn't exist, or `?ticket=TII-999` for a ticket that doesn't exist** → 404 page for the project; the ticket param is ignored without an error. → Task 4 and Task 7 browser checks.

---

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261211120000_create_projects_core.sql` | Tables, triggers, RLS |
| `supabase/tests/projects_core.sql` | Rolled-back SQL assertions for the triggers and delete rules |
| `vitest.config.ts` | Test runner config with the `@/` alias |
| `src/lib/projects.ts` | Row types, enums with Finnish labels, pure helpers (isomorphic) |
| `src/lib/projects.test.ts` | Unit tests |
| `src/app/projects/page.tsx` | Overview: load projects + counts |
| `src/app/projects/[key]/page.tsx` | Project page: load one project's features, tickets, tags |
| `src/components/projects/projects-overview.tsx` | Overview list and create-project dialog |
| `src/components/projects/project-workspace.tsx` | Client state for one project, tabs, mutations, toast |
| `src/components/projects/project-settings.tsx` | Edit name, color, phase, description, repo; archive |
| `src/components/projects/features-tab.tsx` | Features by stage, quick-add |
| `src/components/projects/feature-panel.tsx` | One feature: description, stage, its tickets |
| `src/components/projects/tickets-tab.tsx` | Kanban, list toggle, filters |
| `src/components/projects/ticket-card.tsx` | One ticket card (kanban and list rows) |
| `src/components/projects/ticket-panel.tsx` | One ticket: all fields, tags, cancel/delete |
| `src/components/projects/tag-picker.tsx` | Pick, create, recolor, delete tags |
| `src/components/app-top-bar.tsx` | Add the `Projektit` tab |

---

### Task 1: Database schema

**Files:**
- Create: `supabase/migrations/20261211120000_create_projects_core.sql`
- Create: `supabase/tests/projects_core.sql`

**Interfaces — Produces** (column names later tasks use verbatim):

- `projects`: `id, owner_id, name text (1–120), key text, color text default '#6161ff', description text default '', repo_url text default '', phase text default 'idea', release_checklist jsonb default '[]', next_ticket_number integer default 1, position integer default 0, archived_at, created_at, updated_at`
  - `check (key ~ '^[A-Z]{2,5}$')`, `unique (owner_id, key)`, `check (phase in ('idea','building','live','on_hold'))`
- `project_features`: `id, owner_id, project_id, title text (1–240), description jsonb default '{"type":"doc","content":[{"type":"paragraph"}]}', stage text default 'idea', scope text default 'must', position, created_at, updated_at`
  - `check (stage in ('idea','shaped','planned','building','shipped'))`, `check (scope in ('must','nice'))`. (`milestone_id` arrives in step 2.)
- `project_tags`: `id, owner_id, project_id, name text (1–40), color text default '#8b8998', created_at, updated_at`; unique on `(project_id, lower(name))`.
- `tickets`: `id, owner_id, project_id, number integer, title text (1–240), description jsonb (same default), status text, type text default 'feature', priority text default 'medium', feature_id uuid null, branch text default '', pr_url text default '', planned_week date, planned_day date, completed_at timestamptz, position integer default 0, created_at, updated_at`
  - `status in ('triage','backlog','todo','in_progress','in_review','done','cancelled')`, `type in ('feature','bug','chore')`, `priority in ('low','medium','high','urgent')`, `unique (project_id, number)`, the `planned_week`-is-Monday check from `items`.
  - `feature_id` FK: `foreign key (feature_id, owner_id) references project_features(id, owner_id) on delete set null (feature_id)`. Also a trigger check that the feature belongs to the same project.
- `ticket_tags`: `ticket_id, tag_id, owner_id`, primary key `(ticket_id, tag_id)`, both FKs `on delete cascade`.
- All `project_id` FKs `on delete cascade`.
- Triggers:
  - `projects`: before update, raise if `key` changes.
  - `tickets` before insert: lock the project row (`select ... for update`), set `number := next_ticket_number`, increment the counter; if `status` is null set it to `'todo'` when `feature_id` is not null, else `'triage'` (declare the column `not null` with no default so the trigger fills it).
  - `tickets` before insert/update: derive `planned_week` from `planned_day` (same rule as `items_planning_trigger`); set `completed_at := now()` when status enters `done`/`cancelled` and it is null, clear it when status leaves both.
  - `tickets` after insert/update of status: when status is `in_progress` and the ticket has a feature whose stage is `idea`, `shaped` or `planned`, set that feature's stage to `building`.
  - `updated_at` touch on all five tables if the repo has a shared function for it; otherwise set it from app code as existing tables do (check `items`).

- [ ] **Step 1: Write `supabase/tests/projects_core.sql`** — one `do $$ ... $$` block inside `begin; ... rollback;` that picks `owner := (select id from auth.users limit 1)`, and `raise exception` on any failed assertion:
  - insert project `key 'ZZT'`; insert three tickets without status → numbers 1, 2, 3; statuses `triage`; `projects.next_ticket_number = 4`.
  - insert a feature, then a ticket with that `feature_id` and no status → `todo`.
  - update that ticket to `in_progress` → feature stage is `building`.
  - update a ticket to `done` → `completed_at` not null; back to `todo` → null; to `cancelled` → not null.
  - set `planned_day = '2026-12-16'` → `planned_week = '2026-12-14'`.
  - delete the ticket numbered 3, insert another → number 4 (no reuse).
  - `update projects set key = 'ZZU'` → raises.
  - insert project with key `'zz'`, `'TOOLONG'`, and a second `'ZZT'` → each raises.
  - delete the feature → its ticket still exists with `feature_id is null`.
  - tag a ticket, delete the tag → ticket exists, `ticket_tags` row gone.
  - delete the project → zero rows left in `project_features`, `tickets`, `project_tags` for it.
  - Review Focus 1 (concurrency) cannot be shown in one session; assert instead that the insert trigger's function source contains `for update`.
- [ ] **Step 2: Write the migration** to the interface above.
- [ ] **Step 3: Ask the user for the go-ahead, then apply** with Supabase MCP `apply_migration` (name `create_projects_core`). Run `get_advisors` (security and performance) and fix anything it reports for the new tables.
- [ ] **Step 4: Run the test** with Supabase MCP `execute_sql` using the file's contents. Expected: completes with no exception; a follow-up `select count(*) from projects where key = 'ZZT'` returns 0.
- [ ] **Step 5: Commit** — `git add supabase && git commit -m "Add projects, features, tickets and tags schema."`

---

### Task 2: Test runner and `src/lib/projects.ts`

**Files:**
- Create: `vitest.config.ts`, `src/lib/projects.ts`, `src/lib/projects.test.ts`
- Modify: `package.json` (`"test": "vitest run"`, devDependency `vitest`)

**Interfaces — Produces:**

```ts
export type ProjectPhase = "idea" | "building" | "live" | "on_hold";
export type FeatureStage = "idea" | "shaped" | "planned" | "building" | "shipped";
export type TicketStatus = "triage" | "backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled";
export type TicketType = "feature" | "bug" | "chore";
export type TicketPriority = "low" | "medium" | "high" | "urgent";

export type Project;   // columns of `projects` from Task 1
export type Feature;   // columns of `project_features`
export type Tag;       // columns of `project_tags`
export type Ticket;    // columns of `tickets` plus `tag_ids: string[]`

export const PHASES: { id: ProjectPhase; label: string }[];          // Idea, Rakenteilla, Live, Tauolla
export const FEATURE_STAGES: { id: FeatureStage; label: string }[];  // Idea, Muotoiltu, Suunniteltu, Työn alla, Julkaistu
export const BOARD_STATUSES: { id: TicketStatus; label: string }[];  // Triage, Backlog, Todo, Työn alla, Katselmoinnissa, Valmis  (no cancelled)
export const TICKET_TYPES: { id: TicketType; label: string }[];      // Feature, Bugi, Chore
export const PRIORITIES: { id: TicketPriority; label: string; color: string }[]; // Matala, Normaali, Korkea, Kiireellinen

export function normalizeProjectKey(input: string): string;      // trim, uppercase
export function isValidProjectKey(key: string): boolean;         // /^[A-Z]{2,5}$/
export function suggestProjectKey(name: string): string;         // first 3 letters A–Z of the name, uppercased; "" if fewer than 2
export function ticketKey(project: Pick<Project, "key">, ticket: Pick<Ticket, "number">): string; // "TII-42"
export function parseTicketKey(value: string): { key: string; number: number } | null;
export function defaultTab(phase: ProjectPhase): "features" | "tickets"; // live → tickets, else features (roadmap arrives in step 2)
export type TicketFilters = { tagIds: string[]; type: TicketType | null; priority: TicketPriority | null; featureId: string | "none" | null; text: string };
export const EMPTY_FILTERS: TicketFilters;
export function filterTickets(tickets: Ticket[], filters: TicketFilters): Ticket[]; // tags: ticket must have all selected
export function ticketsByStatus(tickets: Ticket[]): Record<TicketStatus, Ticket[]>; // each sorted by position, then number
export function nextPosition(rows: { position: number }[]): number;                // max + 1, 0 when empty
export function featureProgress(featureId: string, tickets: Ticket[]): { done: number; total: number }; // cancelled excluded
export const DONE_COLUMN_DAYS = 14; // Done column shows tickets completed within this many days
export function isRecentlyDone(ticket: Ticket, today: string): boolean;
export async function fetchAllRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]>; // 1000-row pages, throws on error
```

- [ ] **Step 1: Install and configure** — `npm i -D vitest`; `vitest.config.ts` with `resolve.alias` `@` → `./src`, `test.environment: "node"`; add the `test` script.
- [ ] **Step 2: Write failing tests** in `src/lib/projects.test.ts`:

```ts
expect(normalizeProjectKey(" tii ")).toBe("TII");
expect(isValidProjectKey("TII")).toBe(true);
for (const bad of ["T", "TOOLONG", "T1I", "tii", "T I", ""]) expect(isValidProjectKey(bad)).toBe(false);
expect(suggestProjectKey("Tiistai")).toBe("TII");
expect(suggestProjectKey("ePesis 2")).toBe("EPE");
expect(suggestProjectKey("Ö")).toBe("");
expect(ticketKey({ key: "TII" }, { number: 42 })).toBe("TII-42");
expect(parseTicketKey("tii-42")).toEqual({ key: "TII", number: 42 });
for (const bad of ["TII", "TII-", "TII-0", "TII-4x", "-4"]) expect(parseTicketKey(bad)).toBeNull();
expect(defaultTab("live")).toBe("tickets");
expect(defaultTab("building")).toBe("features");
```

  plus: `filterTickets` with two tags selected keeps only tickets having both; `featureId: "none"` keeps only feature-less tickets; `text` matches title case-insensitively and `"TII-4"`-style number search is not required; `EMPTY_FILTERS` returns the input unchanged. `ticketsByStatus` returns all seven keys (empty arrays included) and orders by position. `nextPosition([])` is `0`. `featureProgress` with done, todo and cancelled tickets returns `{ done: 1, total: 2 }`. `isRecentlyDone` true at 14 days, false at 15, false when `completed_at` is null. `fetchAllRows` with a fake page function serving 2500 rows returns 2500 and calls it three times; rejects when a page returns an error.
- [ ] **Step 3: Run** `npm test` — expected: FAIL, module not found.
- [ ] **Step 4: Implement `src/lib/projects.ts`.** No imports from server-only modules.
- [ ] **Step 5: Run** `npm test`, `npx tsc --noEmit`, `npm run lint` — expected: all pass.
- [ ] **Step 6: Commit** — `"Add projects types and helpers with Vitest."`

---

### Task 3: Top-bar tab and projects overview

**Files:**
- Modify: `src/components/app-top-bar.tsx` (add `{ href: "/projects", label: "Projektit" }` after Tiistai)
- Create: `src/app/projects/page.tsx`, `src/components/projects/projects-overview.tsx`

**Interfaces:**
- Consumes: `Project`, `PHASES`, `normalizeProjectKey`, `isValidProjectKey`, `suggestProjectKey`, `nextPosition` from Task 2.
- Produces: `ProjectsOverview({ userId, projects, counts, loadError })` where `counts: Record<string /* project id */, { features: number; openBugs: number; triage: number }>`.

- [ ] **Step 1: `src/app/projects/page.tsx`** — server component modeled on `src/app/page.tsx`: redirect to `/auth` when signed out; load non-archived projects ordered by `position`, and for counts load `project_features (id, project_id)` and open tickets `(id, project_id, status, type)` where status not in `done`, `cancelled`, via `fetchAllRows`; compute `counts` on the server. `openBugs` = type `bug`; `triage` = status `triage`.
- [ ] **Step 2: `ProjectsOverview`** — `AppTopBar` on top. Projects grouped under phase headings in `PHASES` order, each row a link to `/projects/[key]` showing color dot, name, key, and: `{n} featurea`, `{n} bugia`, `{n} triagessa` (omit zeros). Empty state with one "Uusi projekti" button. Milestone info is not shown yet (step 2).
- [ ] **Step 3: Create-project dialog** — fields name, key (prefilled from `suggestProjectKey(name)` until the user edits it), color, phase (default `idea`). On submit: `normalizeProjectKey`, then if `!isValidProjectKey` show `Avaimen pitää olla 2–5 kirjainta (A–Z).`; insert with the browser client; on unique violation (Postgres code `23505`) show `Avain on jo käytössä.`; on success `router.push('/projects/' + key)`.
- [ ] **Step 4: Archived projects** — the page also loads archived projects; the overview lists them in a collapsed "Arkistoidut" section with "Palauta" (clears `archived_at`) and "Poista pysyvästi" (confirmation naming the project and saying its features and tickets are deleted; then hard delete). Hidden when there are none.
- [ ] **Step 5: Verify in the browser** (`preview_start` name `tiistai-dev`): Projektit tab is highlighted on `/projects`; create "Testi" with key typed as ` tes ` → lands on `/projects/TES` (404 until Task 4 is fine); creating a second `TES` shows the duplicate error; key `T1` shows the format error; no console errors.
- [ ] **Step 6:** `npm run lint && npx tsc --noEmit && npm test`, then commit — `"Add Projektit tab and projects overview."`

---

### Task 4: Project page shell and settings

**Files:**
- Create: `src/app/projects/[key]/page.tsx`, `src/components/projects/project-workspace.tsx`, `src/components/projects/project-settings.tsx`

**Interfaces:**
- Consumes: types, `defaultTab`, `fetchAllRows` from Task 2.
- Produces:
  - `ProjectWorkspace({ userId, today, project, features, tickets, tags, initialTab, initialTicketKey })`.
  - Inside it, a context `useProject()` returning:
    ```ts
    {
      project: Project; features: Feature[]; tickets: Ticket[]; tags: Tag[]; today: string;
      updateProject(patch: Partial<Project>): Promise<void>;
      createFeature(title: string): Promise<Feature | null>;
      updateFeature(id: string, patch: Partial<Feature>): Promise<void>;
      deleteFeature(id: string): Promise<void>;
      createTicket(input: { title: string; status?: TicketStatus; type?: TicketType; feature_id?: string | null }): Promise<Ticket | null>;
      updateTicket(id: string, patch: Partial<Omit<Ticket, "tag_ids">>): Promise<void>;
      deleteTicket(id: string): Promise<void>;
      setTicketTags(id: string, tagIds: string[]): Promise<void>;
      createTag(name: string, color?: string): Promise<Tag | null>;
      updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color">>): Promise<void>;
      deleteTag(id: string): Promise<void>;
      openTicket(id: string | null): void; openFeature(id: string | null): void;
      notify(message: string): void;
    }
    ```
  - Each mutation updates local state optimistically, writes with the browser Supabase client, and on error restores the previous state and calls `notify` with the error message. `createTicket` omits `status` from the insert when not given (the trigger decides) and uses the returned row (it carries `number` and `status`). After `updateTicket` sets status `in_progress` on a ticket with a feature, mirror the trigger locally: that feature's stage becomes `building` if it was `idea`, `shaped` or `planned`.

- [ ] **Step 1: `page.tsx`** — `const { key } = await params`; load the project by `key` (uppercased) for the signed-in user; `notFound()` when missing or archived. Load features, tags, tickets and `ticket_tags` for the project with `fetchAllRows`; attach `tag_ids` to each ticket. Read `searchParams.tab` (`features` | `tickets`, else `defaultTab(project.phase)`) and `searchParams.ticket`.
- [ ] **Step 2: `ProjectWorkspace`** — `AppTopBar` with a back link to `/projects` in `leading`; header with color, name, key, phase badge and a settings button; tab strip `Featuret | Tiketit` that updates `?tab=` with `router.replace`; a toast like Etusivu's (4 s). Tabs render placeholders until Tasks 5 and 6.
- [ ] **Step 3: `ProjectSettings`** dialog — name, color, phase, description (plain textarea), repo URL; "Arkistoi projekti" asks for confirmation, sets `archived_at`, and returns to `/projects`. The key is shown read-only.
- [ ] **Step 4: Verify in the browser:** `/projects/TES` loads; `/projects/tes` loads the same; `/projects/NOPE` shows the 404 page; changing phase to Live and reloading opens on Tiketit; archive moves it to Arkistoidut on the overview and its URL 404s; Palauta brings it back.
- [ ] **Step 5:** lint, tsc, test; commit — `"Add project page shell and settings."`

---

### Task 5: Features tab and feature panel

**Files:**
- Create: `src/components/projects/features-tab.tsx`, `src/components/projects/feature-panel.tsx`
- Modify: `src/components/projects/project-workspace.tsx` (render them)

**Interfaces:**
- Consumes: `useProject()`, `FEATURE_STAGES`, `featureProgress`, `ticketKey`, `DocEditor`.
- Produces: `FeaturesTab()`, `FeaturePanel({ featureId })`.

- [ ] **Step 1: `FeaturesTab`** — one section per stage in `FEATURE_STAGES` order (hide empty stages except Idea). Row: title, must/nice is not shown yet (step 2), progress `done/total` from `featureProgress` when total > 0. Under Idea, an always-visible input "Uusi idea…" that creates on Enter with stage `idea`; whitespace-only titles are ignored. Clicking a row calls `openFeature`.
- [ ] **Step 2: `FeaturePanel`** — right-side dialog (Esc closes, as in `front-page/item-panel.tsx`): editable title; stage select offering `idea`, `shaped`, `building`, `shipped` (`planned` appears only if already set; it is driven by milestones in step 2); `DocEditor` for the description, saved debounced 600 ms; list of the feature's tickets (key, title, status) that open the ticket panel; an add-ticket input creating a ticket with `feature_id` set and no status (lands in Todo); "Poista feature" with a confirmation that says its tickets are kept.
- [ ] **Step 3: Offer to ship** — in `project-workspace.tsx`, when `updateTicket` moves a ticket to `done` or `cancelled` and its feature then has no open tickets and at least one done ticket, and the feature's stage is not `shipped`, show a toast `Kaikki tiketit valmiit: {feature title}` with the action "Merkitse julkaistuksi" (sets stage `shipped`). Put the check in `src/lib/projects.ts` as `shouldOfferShip(feature: Feature, tickets: Ticket[]): boolean` with unit tests: true for one done + one cancelled; false with an open ticket; false with only cancelled tickets; false when already shipped.
- [ ] **Step 4: Verify in the browser:** add three ideas; open one, write a description, reload → text persists; set stage Muotoiltu → row moves; add a ticket in the panel → appears with a `TES-n` key and status Todo; delete the feature → gone, and (after Task 6) its ticket is still on the board.
- [ ] **Step 5:** lint, tsc, test; commit — `"Add features tab and feature panel."`

---

### Task 6: Tickets tab (kanban, list, filters)

**Files:**
- Create: `src/components/projects/tickets-tab.tsx`, `src/components/projects/ticket-card.tsx`
- Modify: `src/components/projects/project-workspace.tsx`

**Interfaces:**
- Consumes: `useProject()`, `BOARD_STATUSES`, `ticketsByStatus`, `filterTickets`, `EMPTY_FILTERS`, `isRecentlyDone`, `nextPosition`, `ticketKey`, `PRIORITIES`, `TICKET_TYPES`.
- Produces: `TicketsTab()`, `TicketCard({ ticket, compact? })`.

- [ ] **Step 1: `TicketCard`** — key, title, type icon (bug distinct), priority color mark, tag chips, feature title in small text. Click → `openTicket`.
- [ ] **Step 2: Kanban** — six columns from `BOARD_STATUSES`, horizontally scrollable. Done shows only `isRecentlyDone` tickets with a "Näytä kaikki" toggle. Each column has a count and an add input at the bottom that calls `createTicket({ title, status: column })`. Drag and drop with dnd-kit, following `front-page/front-page.tsx` (`DndContext`) and `item-list.tsx` (`useDraggable` / `useDroppable`): dropping on another column calls `updateTicket(id, { status, position: nextPosition(targetColumnTickets) })`. Reordering within a column is not required.
- [ ] **Step 3: Filters bar** — text search, type, priority, feature (including "Ei featurea"), tags (multi). State is `TicketFilters`, applied with `filterTickets` before grouping. A "Tyhjennä" button appears when filters differ from `EMPTY_FILTERS`.
- [ ] **Step 4: List toggle** — a table of the filtered tickets (key, title, status, type, priority, feature, tags) sorted by status order then number; includes cancelled tickets, greyed. The kanban/list choice is kept in `?view=list`.
- [ ] **Step 5: Verify in the browser:** add a ticket in Backlog; drag it to Työn alla → persists after reload; drag a feature's ticket to Työn alla → the feature shows under Työn alla on the Featuret tab; drag to Valmis and back → stays consistent; filters narrow the board and clear; list view shows the same tickets. Check the layout at the `mobile` preset.
- [ ] **Step 6:** lint, tsc, test; commit — `"Add ticket kanban, list and filters."`

---

### Task 7: Ticket panel and tags

**Files:**
- Create: `src/components/projects/ticket-panel.tsx`, `src/components/projects/tag-picker.tsx`
- Modify: `src/components/projects/project-workspace.tsx`

**Interfaces:**
- Consumes: `useProject()`, `parseTicketKey`, `ticketKey`, enums, `DocEditor`.
- Produces: `TicketPanel({ ticketId })`, `TagPicker({ selected, onChange })`.

- [ ] **Step 1: `TicketPanel`** — right-side dialog, Esc closes. Header: key (click copies it) and editable title. Fields saving immediately: status (all seven, including Peruttu), type, priority, feature (select, with "Ei featurea"), tags (`TagPicker`), branch, PR URL (shown as a link when it starts with `http`). `DocEditor` description, debounced 600 ms. Footer: "Peru tiketti" (status → `cancelled`) and "Poista" with confirmation. No planning controls (step 3).
- [ ] **Step 2: `TagPicker`** — popover listing the project's tags with checkboxes; typing a name not in the list offers "Luo tagi '…'" (`createTag` then select it); per-tag menu to rename, change color, or delete (confirmation says it is removed from all tickets). Duplicate names differing only by case are rejected with `Tagi on jo olemassa.`
- [ ] **Step 3: Deep link** — while a ticket is open the URL carries `?ticket=TES-4` (`router.replace`); on load `initialTicketKey` is resolved with `parseTicketKey` against this project's tickets; an unknown or foreign key opens nothing and shows no error.
- [ ] **Step 4: Verify in the browser:** change every field and reload → persists; create tag "ui" from the picker, then try "UI" → error; filter the board by the tag; delete the tag → chip gone from the ticket; cancel a ticket → leaves the kanban, visible greyed in list view; open `/projects/TES?ticket=TES-999` → page loads normally; no console errors.
- [ ] **Step 5:** lint, tsc, test, `npm run build`; commit — `"Add ticket panel and tags."`

---

## Not in this plan

Milestones, must/nice, roadmap tab, release checklist, ship flow (step 2). Planned tickets on Etusivu, plan controls in the ticket panel, quick-add to a project (step 3). MCP tools (step 4). The `planned_day`/`planned_week` columns exist already so step 3 needs no ticket-table change.
