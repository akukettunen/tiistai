# Projects MCP Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude can read and drive Projektit over the existing tiistai MCP server: projects, features, milestones, tickets, and planned tickets in the day/week tools.

**Architecture:** A new `src/lib/mcp/project-tools.ts` registers the tools next to the board/doc/planning ones. Input shaping that can be wrong without a database (rich text, ticket references, tag names, checklist ticks, plan dates) lives in a pure `src/lib/mcp/project-helpers.ts` with tests. Every rule that must hold for all writers already lives in database triggers and `ship_milestone`; the tools add only owner scoping, which the service-role client does not get from RLS.

**Tech Stack:** `@modelcontextprotocol/server` 2.x, zod v4, Supabase admin client (bypasses RLS), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-projects-design.md` ("MCP")

## Global Constraints

- Same auth and owner scoping as the existing tools: every query filters `owner_id = ownerId`; every id taken from input is checked with `owned()` (or an owner-scoped lookup) before it is used, including both milestone ids passed to `ship_milestone`.
- Descriptions: Tiptap JSON in and out; a plain string is accepted on write and stored as one paragraph per line. No Markdown conversion, no new dependency.
- `create_ticket` accepts a list (1–50) so a breakdown under a feature is one call.
- Tags are given by name; unknown names are created in the project.
- Ticking checklist items and shipping go through `update_milestone`; cancelling through `update_ticket`. No delete tools.
- `projects.logo` (a data URL up to 200 000 chars) is never returned; return `has_logo`.
- `next_ticket_number`, `number`, `completed_at`, `milestone_added_at`, `shipped_at` are never written by a tool.
- Tool descriptions and errors in English, like the existing tools. No migration.

## Review Focus

1. An id belonging to another owner (project, feature, milestone, ticket, move target of a ship): must be "not found", never read or written. The service role bypasses RLS, so this is the only guard.
2. `create_ticket` with a list where one entry is invalid (unknown feature, shipped milestone): nothing is created, numbers are not consumed half-way in a way that leaves a partial breakdown.
3. A tag name differing only in case from an existing tag: reuses the tag, does not hit the unique index.
4. A plain-string description with blank lines, and a malformed Tiptap object: the first keeps its blank lines as empty paragraphs, the second is rejected with a clear message rather than stored.
5. `get_today` / `get_week` with tickets of an on-hold or archived project, and cancelled tickets: not listed, not counted toward the week limit.

---

### Task 1: Pure helpers

**Files:** Create `src/lib/mcp/project-helpers.ts`, test `src/lib/mcp/project-helpers.test.ts`.

**Interfaces — Produces:**

```ts
export function toRichText(input: unknown): RichText;                 // string | Tiptap doc; throws otherwise
export type TicketRef = { id: string } | { key: string; number: number };
export function parseTicketRef(value: string): TicketRef;             // uuid or "EPE-12"; throws otherwise
export type ProjectRef = { id: string } | { key: string };
export function parseProjectRef(value: string): ProjectRef;           // uuid or "EPE"; throws otherwise
export function splitTagNames(names: string[], existing: { id: string; name: string }[]): { ids: string[]; create: string[] };
export type ChecklistTick = { item: string | number; done: boolean };
export function applyChecklistTicks(checklist: ChecklistItem[], ticks: ChecklistTick[]): ChecklistItem[];
export function planValues(input: { planned_day?: string | null; planned_week?: string | null }): Record<string, string | null>;
```

Rules to test:
- `toRichText("a\n\nb")` → doc with paragraphs `a`, empty, `b`; `""` → one empty paragraph; `\r\n` handled; a `{type:"doc", content:[…]}` object passes through unchanged; `{type:"paragraph"}`, arrays, numbers, `{type:"doc"}` without a content array throw `description must be a string or a Tiptap doc`.
- `parseTicketRef`: uuid → `{id}`; `" epe-12 "` → `{key:"EPE", number:12}`; `"EPE"`, `"12"`, `"EPE-0"` throw.
- `parseProjectRef`: uuid → `{id}`; `"epe"` → `{key:"EPE"}`; `"E"`, `"TOOLONG"`, `"E1"` throw.
- `splitTagNames`: case-insensitive match to existing ids; trims; drops empties; dedupes case-insensitively both ids and names to create (first spelling wins); names over 40 chars throw.
- `applyChecklistTicks`: by 0-based index or by text (trimmed, case-insensitive); returns a new array; unknown index/text throws naming the available items; text matching two items throws as ambiguous.
- `planValues`: `planned_day` sets `planned_day` and its Monday as `planned_week`; `planned_week` alone is normalised to Monday; `planned_day: null` clears the day only; both null clears both; day outside the given week throws; `planned_week: null` with a day throws; neither given throws `Give planned_day and/or planned_week.`

- [ ] Step 1: tests. Step 2: `npm test` FAIL. Step 3: implement. Step 4: `npm test` pass, tsc clean. Step 5: commit.

### Task 2: Project, feature and milestone tools

**Files:** Create `src/lib/mcp/project-tools.ts` (`registerProjectTools(server, ownerId)`); modify `src/lib/mcp/tiistai-tools.ts` to call it.

Tools (all `.strict()` schemas, annotations as the existing tools):
- `list_projects { include_archived=false }` → projects (no logo) each with `open_tickets`, `next_milestone` (name, target_date).
- `get_project { project }` (id or key) → project, `milestones` (with `milestoneProgress` counts and `shipped`), `features` (id, title, stage, scope, milestone_id, tickets done/total), `tags`, `ticket_counts` by status.
- `create_project { name, key?, phase?, color?, description?, repo_url?, release_checklist? }` — key defaults to `suggestProjectKey(name)`, must pass `isValidProjectKey`; position last.
- `update_project { project, name?, description?, phase?, color?, repo_url?, release_checklist? }`.
- `create_feature { project, title, description?, stage?, scope?, milestone_id? }`, `update_feature { feature_id, title?, description?, stage?, scope?, milestone_id? (null clears) }`.
- `create_milestone { project, name, description?, target_date? }`.
- `update_milestone { milestone_id, name?, description?, target_date?, started?, checklist?, tick?, ship?, unship? }` — `started: true` sets `started_at` if empty, `false` clears; `checklist` replaces; `tick` uses `applyChecklistTicks`; `ship: { move_unfinished_to?: uuid | null }` runs `ship_milestone` after field updates; `unship: true` clears `shipped_at`. `ship` and `unship` together is an error.

- [ ] Step 1: implement. Step 2: `npm test`, tsc, eslint clean. Step 3: call each tool on the local endpoint against the throwaway project (never the user's own) and compare with the UI; check Review Focus 1 with a random uuid. Step 4: commit.

### Task 3: Ticket tools

**Files:** Modify `src/lib/mcp/project-tools.ts`.

- `search_tickets { project?, status? (one or list), type?, priority?, tag?, feature_id?, milestone_id?, query?, planned_week?, planned_day?, limit=50 }` — milestone matches the effective milestone (own or the feature's); `query` matches title or `KEY-n`; newest first; returns compact tickets (`key`, title, status, type, priority, feature, milestone, tags, plan, branch, pr_url) and `total`.
- `get_ticket { ticket }` (id or `KEY-n`) → the compact ticket plus `description` (Tiptap JSON).
- `create_ticket { project, tickets: [{ title, description?, type?, priority?, status?, feature_id?, milestone_id?, tags?, planned_day?, planned_week? }] }` — one multi-row insert (atomic); status omitted lets the database pick; tags attached after.
- `update_ticket { ticket, title?, description?, status?, type?, priority?, feature_id?, milestone_id?, tags? (replaces), branch?, pr_url?, planned_day?, planned_week? }`.

- [ ] Steps as Task 2; check Review Focus 2–4 on the local endpoint.

### Task 4: Planned tickets in the planning tools

**Files:** Modify `src/lib/mcp/planning-tools.ts`.

- `get_today` adds `tickets: { planned, leftover }` using `ticketColumn` / `ticketBadge` from `src/lib/front-tickets.ts` (same rules as Etusivu; active projects only).
- `get_week` adds `tickets` (this week's and carried-over, not cancelled; for another week, that week's), counts them in the `WEEK_ITEM_LIMIT` warning and reports `tickets_done`.
- `plan_item` takes `item_id` or `ticket` (id or `KEY-n`), exactly one, and uses `planValues` for both.

- [ ] Steps as Task 2; check Review Focus 5.
