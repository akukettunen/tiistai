# Etusivu Bridge and Quick-Add Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Planned project tickets show up in Etusivu's "Tämä viikko" and "Tänään" columns, and `/quick-add` can file a triage ticket into a project.

**Architecture:** Tickets are a thin overlay on Etusivu. All ticket rules live in a new pure module `src/lib/front-tickets.ts` (tested); a new `ticket-card.tsx` renders them; `front-page.tsx` gets only the wiring (state, one update function, drag ids prefixed `ticket:`). `FrontItem` and the item code paths are not generalised. No schema change.

**Tech Stack:** Next.js 16 App Router (read `node_modules/next/dist/docs/` before touching routes), React 19, Supabase browser client under RLS, dnd-kit, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-projects-design.md` ("Quick add", "Etusivu bridge")

## Global Constraints

- Tickets appear only in "Tämä viikko" and "Tänään", never in "Kaikki".
- Only tickets of projects that are not `on_hold` and not archived.
- Tickets count toward `WEEK_ITEM_LIMIT` like items.
- From Etusivu a ticket can be: moved between week and today, unplanned, marked done (`status → done`), un-done (`→ todo`), opened (navigates to `/projects/<KEY>?tab=tickets&ticket=<KEY>-<n>`). Nothing else.
- An unfinished ticket planned for any past week stays in "Tämä viikko" with a "jäänyt" badge.
- When Etusivu's board, status or severity filter is active, tickets are hidden. The text filter and "Näytä valmiit" apply to tickets.
- Quick-add to a project asks only title and type and creates a `triage` ticket.
- UI copy in Finnish. No new dependencies. No migration.
- `src/components/front-page/front-page.tsx` and `src/lib/planning.ts` carry someone else's uncommitted change (`countsTowardWeek`). Do not depend on it, do not commit it: stage only this plan's hunks.

## Review Focus

1. A ticket planned two or more weeks ago and still open: must be in "Tämä viikko" with "jäänyt", and count toward the limit. (Task 1 test.)
2. A cancelled ticket: never shown, never counted. (Task 1 test.)
3. Marking a ticket done on Etusivu, then undo (⌘Z): status returns to what it was, not blindly `todo`. (Task 2, browser.)
4. Dragging a ticket to "Kaikki": it is unplanned and leaves Etusivu, with an undoable toast; it must not become an item or throw. (Task 2, browser.)
5. A project put on hold or archived after its tickets were planned: its tickets are not loaded. (Task 2, query + browser.)

---

### Task 1: Ticket rules for Etusivu

**Files:**
- Create: `src/lib/front-tickets.ts`
- Test: `src/lib/front-tickets.test.ts`

**Interfaces — Produces:**

```ts
export type FrontTicket = {
  id: string; project_id: string; number: number; title: string;
  status: TicketStatus; type: TicketType; priority: TicketPriority;
  planned_week: string | null; planned_day: string | null; position: number;
  project: { key: string; name: string; color: string };
};
export const FRONT_TICKET_FIELDS: string; // select list incl. `project:projects!inner(key, name, color)`
export type TicketColumn = "week" | "today";
export function isTicketDone(t: Pick<FrontTicket, "status">): boolean;            // status === "done"
export function ticketColumn(t, today: string): TicketColumn | null;
export function ticketBadge(t, today: string): { text: string; tone?: "warn" } | undefined;
export function ticketCountsTowardWeek(t, monday: string): boolean;
export function ticketPlanPatch(column: "all" | "week" | "today", today: string): { planned_day: string | null; planned_week: string | null };
export function visibleTickets(tickets: FrontTicket[], opts: { showDone: boolean; text: string; itemFiltersActive: boolean }): FrontTicket[];
export function ticketHref(t: FrontTicket): string;
```

Rules (today = 2026-12-09, monday = 2026-12-07 in tests):
- `ticketColumn`: cancelled → null; `planned_day === today` → "today"; `planned_week === monday` → "week"; `planned_week < monday` and not done → "week"; else null (future weeks, finished past work, unplanned).
- `ticketBadge`: not done and `planned_day` before today → `jäänyt · <wd> <d.m.>` warn; not done and `planned_week < monday` → `jäänyt · vko <n>` warn; `planned_day` set and not today → `<wd> <d.m.>`; else undefined.
- `ticketCountsTowardWeek`: cancelled → false; `planned_week === monday` → true; `planned_week < monday` and not done → true.
- `visibleTickets`: `[]` when `itemFiltersActive`; drops cancelled; drops done unless `showDone`; text matches title, `KEY-n` or project name, case-insensitive.
- `ticketHref`: `/projects/EPE?tab=tickets&ticket=EPE-12`.

- [ ] Step 1: write tests for every rule above, including Review Focus 1 and 2.
- [ ] Step 2: `npm test` → FAIL (module missing).
- [ ] Step 3: implement.
- [ ] Step 4: `npm test` → all pass; `npx tsc --noEmit` clean.
- [ ] Step 5: commit.

### Task 2: Tickets on Etusivu

**Files:**
- Modify: `src/app/page.tsx` (load tickets), `src/components/front-page/types.ts` (`FrontPageData.tickets`), `src/components/front-page/front-page.tsx` (wiring)
- Create: `src/components/front-page/ticket-card.tsx`

**Interfaces — Consumes:** everything from Task 1. **Produces:** `TicketCard`, `DraggableTicketCard` (drag id `ticket:<id>`).

- Load: `tickets` with `FRONT_TICKET_FIELDS`, `planned_week` not null and `<= monday`, `status <> cancelled`, `projects.phase <> on_hold`, `projects.archived_at is null`; additionally drop rows where `ticketColumn` is null and the ticket is not this week's.
- Card: checkbox (done), title, chip with project color dot + `KEY-n`, type label for bugs, badge. No archive button. Click or Enter opens `ticketHref` via the router.
- `updateTicket(ticket, patch, label)`: optimistic, `.from("tickets").update(patch).eq("id", …).select(FRONT_TICKET_FIELDS).single()`, rollback + toast on error, undo entry restoring the previous values of the patched fields (status, planned_day, planned_week).
- Done toggle: `status: "done"` / `"todo"`. Drag: to week/today → `ticketPlanPatch`; to "Kaikki" → unplan, toast "Poistettu suunnitelmasta: KEY-n".
- Column contents: items and tickets in one list, done last, then (week) warn badge first and by planned_day, items before tickets on ties. Column counts and the empty text include tickets. Week limit = items counted as today + tickets where `ticketCountsTowardWeek`.

- [ ] Step 1: implement.
- [ ] Step 2: `npm test`, `npx tsc --noEmit`, `npx eslint src/components/front-page src/app/page.tsx src/lib/front-tickets.ts` clean.
- [ ] Step 3: browser check on a throwaway project (never the user's own): plan a ticket for this week from the ticket panel → appears in "Tämä viikko" with key and color, limit count +1; drag to "Tänään" and back; tick done → hidden, ⌘Z restores the previous status; "Näytä valmiit" shows it struck through; drag to "Kaikki" → gone, undo brings it back; click → lands on the project with the ticket panel open; set a board filter → tickets hidden; put the project on hold → reload → ticket gone. Check Review Focus 3–5.
- [ ] Step 4: commit (only this plan's hunks of `front-page.tsx`).

### Task 3: Quick-add to a project

**Files:**
- Modify: `src/app/quick-add/page.tsx` (load non-archived projects: id, key, name, color), `src/components/quick-add.tsx`

- A target switch at the top: "Taulu" | "Projekti" (shown only when there is at least one project). Remembered in `localStorage` (`tuesday.quickAdd.target`, `tuesday.quickAdd.projectId`).
- Project mode: project chips, title input, type chips (Feature / Bugi / Chore from `TICKET_TYPES`, default feature), one submit button. Inserts `{ owner_id, project_id, title, type, status: "triage" }` and reads back `number`. No group, no column fields.
- Success screen shows `KEY-n` and the title, "Lisää toinen", and "Avaa projekti" → `/projects/<KEY>?tab=tickets&ticket=<KEY>-<n>`.
- With no boards but a project, the page works in project mode.

- [ ] Step 1: implement.
- [ ] Step 2: `npm test`, `npx tsc --noEmit`, eslint clean.
- [ ] Step 3: browser check: add a bug to the throwaway project → success screen with key → ticket is in Triage with type Bugi; board mode still adds an item as before; reload remembers the target.
- [ ] Step 4: commit.
