# Projektit: a solo-developer workflow next to personal todos

Date: 2026-12-11. Status: awaiting approval.

## Intent

Tiistai today is one bucket: boards → groups → items with per-board custom
columns, and Etusivu shows every open item from every board. That works for
personal todos and poorly for running software products.

Split Tiistai into two sides:

- **Personal** — boards, items, docs and Etusivu, unchanged.
- **Projektit** — a workflow for one developer running several apps, with
  depth: future features, a product timeline built on milestones, and
  individual tickets with tags.

It should answer three questions for the developer:

1. Where does each app stand, whether it is upcoming or already live?
2. What are we going to build, and in what order?
3. Is the app going to be ready at its deadline, and if not, what do I cut?

## Goals

- A separate Projects area with fixed, purpose-built fields (not custom columns).
- Features as a level above tickets, with a lifecycle from idea to shipped.
- Milestones with target dates as the product timeline.
- Tickets with key, status, priority, type and tags.
- Scope made visible: must / nice per feature, progress counts, scope added
  since a milestone started, a release checklist.
- One bridge to the personal side: a ticket planned onto a day/week shows on Etusivu.
- Everything reachable over the existing MCP server so Claude can file,
  break down, pick up and close tickets.

## Non-goals

- Gantt charts or per-feature start/end dates. (Decided by the user.)
- Pace/velocity forecasting, automatic On track / At risk health. (Decided by
  the user: "forecast is not necessary".)
- Per-ticket estimates, story points, sprints.
- Multi-user: assignees, sharing, comments from others. Rows stay owner-only.
- GitHub sync. A ticket stores a branch name and PR URL as plain text only.
- Migrating existing boards into projects automatically.

## Anti-goals

- Changing how personal boards or Etusivu behave for personal items.
- Work tickets flooding Etusivu. Only tickets explicitly planned appear there.
- Adding ticket special cases to `board-workspace.tsx` (4,100 lines already).

## Constraints

- Next.js 16.3 with breaking changes: read `node_modules/next/dist/docs/`
  before writing code (see `AGENTS.md`).
- Supabase Postgres. Follow the existing conventions: `owner_id` on every
  table, composite `(id, owner_id)` foreign keys, RLS owner-only policies
  using `(select auth.uid()) = owner_id`, revoke from `anon`, indexes on
  foreign keys, `created_at` / `updated_at`.
- UI language is Finnish, matching the existing screens. Dates in
  Europe/Helsinki as `YYYY-MM-DD` (`src/lib/planning.ts`).
- Existing libraries only: dnd-kit for drag and drop, Tiptap for rich text
  (`doc-editor.tsx`), lucide icons, Tailwind 4.

## Approaches

**A. Flag boards as work or personal.** Add `kind` to boards; project boards
get ticket numbers and use groups as milestones. Cheap, but tickets remain
board items with per-board custom columns, so nothing can rely on status,
milestone or priority, and the board workspace gains special cases.

**B. A separate Projects area with its own model. — chosen.** New tables and
screens with fixed fields. Costs more, but milestones can show progress,
features can sit above tickets, and MCP tools get a stable shape. Personal
boards are untouched.

**C. Pull tickets from GitHub Issues.** Least to maintain, but the workflow
lives outside Tiistai, only covers GitHub repos, and reintroduces an external
sync like the calendar integration that was just removed.

The user asked for a proposed split, then asked for more depth on the
solo-developer workflow (future features, product timeline, tickets with
tags), which is B plus the feature level.

## The model

### Project

One product/app.

- `name`, `key` (2–5 uppercase letters, unique per owner, e.g. `TII`), `color`,
  `description`, `repo_url` (optional), `position`, `archived_at`.
- `phase`: `idea` | `building` | `live` | `on_hold`.
  - **idea** — collecting features, no dates. Opens on Features.
  - **building** — pre-launch, working toward a launch milestone. Opens on Roadmap.
  - **live** — in use; bugs and requests arrive, releases are periodic. Opens on Tickets with the triage filter.
  - **on_hold** — parked. Its tickets are hidden from Etusivu.
  - Phase is set by hand. It only changes the default tab and Etusivu visibility.
- `release_checklist`: an ordered list of strings, the template copied into
  each new milestone (e.g. "Migraatiot ajettu", "Testattu tuotannossa",
  "Deploy", "Changelog").
- `next_ticket_number`: counter for ticket keys.

**Logo** (added 2026-12-11, after the core was built). A project can have a
logo, shown as a rounded square in the overview and project header in place of
the colour dot. It is picked from a file in the create dialog or settings,
centre-cropped and resized to 128 px square in the browser, and stored as a PNG
data URL in `projects.logo`. Chosen over a Storage bucket (too much machinery
for a few icons) and over a pasted URL (breaks when the image moves). The
database accepts only small PNG/WebP data URLs.

### Milestone

A release or checkpoint. Belongs to a project.

- `name` (e.g. `v0.3`, `Launch`), `target_date` (nullable), `description`.
- `started_at` — set when the first of its tickets moves to in progress, or by
  hand. Used only to count scope added since start.
- `shipped_at` — set when the user marks it shipped.
- `checklist`: `[{ text, done }]`, copied from the project template on create,
  editable per milestone.
- Open milestones are ordered by `target_date` (undated last).

### Feature

A piece of product bigger than a ticket. Belongs to a project.

- `title`, `description` (Tiptap JSON, same format as `docs.content`), `position`.
- `stage`: `idea` → `shaped` → `planned` → `building` → `shipped`.
  - **idea** — a title is enough.
  - **shaped** — the description says what the problem is, what done looks
    like and what is out. Set by hand; the app does not validate the text.
  - **planned** — has a milestone. Assigning a milestone to an idea/shaped
    feature moves it to planned; removing the milestone moves it back to shaped.
  - **building** — set automatically when one of its tickets goes in progress.
  - **shipped** — set by hand, or offered when its last open ticket is closed
    and when its milestone is shipped.
- `milestone_id` (nullable). No milestone = "Myöhemmin" (Later).
- `scope`: `must` | `nice`. Only meaningful with a milestone. Default `must`.

### Ticket

One unit of coding work, a day or less by convention. Belongs to a project.

- `number` → shown as `TII-42`. Assigned from the project counter in the
  database (trigger or RPC) so UI and MCP cannot collide.
- `title`, `description` (Tiptap JSON), `position`.
- `status`: `triage` | `backlog` | `todo` | `in_progress` | `in_review` | `done` | `cancelled`.
- `type`: `feature` | `bug` | `chore`.
- `priority`: `low` | `medium` | `high` | `urgent`.
- `feature_id` (nullable). A ticket with a feature takes its milestone and
  must/nice from the feature.
- `milestone_id` (nullable) — only for tickets without a feature (bugs and
  chores that must go out with a release). These count as must.
- Tags: many-to-many with per-project tags (`name`, `color`).
- `branch`, `pr_url` — plain text.
- `planned_day`, `planned_week` — same meaning and trigger rule as on `items`
  (`planned_week` is the Monday, derived from `planned_day`).
- `completed_at` — set by a trigger when status becomes `done` or `cancelled`,
  cleared when it leaves. `archived_at` not needed; cancelled covers it.
- `milestone_added_at` — when the ticket came under its current milestone
  (directly or via its feature); used for "added since start".

**Triage.** A new ticket's default status, when none is given: `todo` if it
has a feature (from any source, including MCP breakdowns); otherwise `triage`
from quick-add and MCP, and the column it was added in from the Tickets board.
Triage is the first column of the ticket kanban.

### Removing things

- **Project**: archive (hidden everywhere, restorable). Hard delete also
  possible from the archived state and cascades to everything in it.
- **Milestone**: hard delete. Its features go to Myöhemmin (stage back to
  `shaped`, or stay `building`/`shipped` if already there); its loose tickets
  lose the milestone. Nothing else is deleted.
- **Feature**: hard delete. Its tickets stay, detached (no feature).
- **Ticket**: `cancelled` is the normal way out; hard delete exists for
  mis-filed ones. Gaps in `TII-n` numbering are fine; numbers are never reused.
- **Tag**: hard delete, removed from its tickets.
- Project `key` cannot be changed after creation.

## Screens

Top bar gains one tab: `Etusivu | Tiistai | Projektit`. Routes under `/projects`.

### Projektit (overview) — `/projects`

All non-archived projects, grouped by phase, each row showing: name and key,
phase, the next open milestone with target date and days left, its must
progress (`9/21`), open bug count, and tickets waiting in triage. Create
project from here.

```
Projektit
 Tiistai    Live       v0.3 · 15.1. · 35 pv     Must 9/21    2 bugia · 0 triagessa
 PutkiAjo   Building   Launch · 1.2. · 52 pv    Must 4/30    0 bugia
 ePesis     Live       ei milestonea                         5 triagessa
 Uusi appi  Idea       7 featurea
```

### Project — `/projects/[key]` with three tabs

**Roadmap.** Open milestones as columns left to right by target date, then a
"Myöhemmin" column for features with no milestone. Feature cards show title,
stage, must/nice and ticket progress. Drag a feature between columns to
change its milestone. Each milestone column has a header:

```
v0.3 · 15.1. · 35 pv jäljellä
Must 9/21 · Nice 1/6 · +6 lisätty aloituksen jälkeen
Checklist 0/4
```

- Must / Nice counts are tickets (done ÷ total, cancelled excluded) from
  features with that scope, plus feature-less tickets on the milestone as must.
  A must feature with no tickets yet is flagged "ei tikettejä" so missing
  breakdown is visible.
- "+N" counts tickets whose `milestone_added_at` is after `started_at`.
- Overdue: target date passed and not shipped → date shown in red. That is
  the only health signal.
- Opening a milestone shows its features, loose tickets and checklist, and a
  **Merkitse julkaistuksi** action. If must tickets are open or checklist
  items unchecked, it asks to confirm and offers to move unfinished features
  to another milestone or to Myöhemmin. Shipped milestones collapse into a
  "Julkaistu" list below the roadmap.
- A shipped milestone is a live view, not a snapshot. On shipping, every
  unfinished feature (must or nice) moves as a whole, done tickets included,
  to the chosen target, and unfinished loose tickets move with them; so what
  remains under the shipped milestone is finished work. Nothing can be added
  to a shipped milestone. Shipping can be undone (clears `shipped_at`); moved
  features are not moved back.

**Features.** All features listed by stage. Quick-add an idea with just a
title. Opening a feature shows the description editor, stage, milestone,
must/nice, and its tickets with an add-ticket row.

**Tickets.** Kanban by status (Triage, Backlog, Todo, In progress, In review,
Done; cancelled hidden) with drag between columns, and a list toggle. Filters:
tag, type, priority, feature, milestone. Opening a ticket shows a side panel
(as Etusivu's item panel does) with all fields, including plan-for-day.
Done shows recent tickets only (builder's call on the cut-off).

### Quick add

`/quick-add` gains a target switch: a board (as today) or a project. For a
project it asks only for title and type and creates a `triage` ticket.

## Etusivu bridge

- Tickets with `planned_week` / `planned_day` set, in projects not `on_hold`
  and not archived, appear in Etusivu's "Tällä viikolla" and "Tänään" columns
  alongside items, shown with their key and project color.
- They do **not** appear in "Kaikki", and they count toward the weekly limit
  (`WEEK_ITEM_LIMIT`) like items.
- From Etusivu a ticket can be: moved between week and today, unplanned,
  marked done (status → `done`), un-done (back to `todo`), or opened
  (navigates to the ticket in its project). Full editing happens in the project.
- Carry-over works as for items: an unfinished ticket planned for a past week
  stays in "Tällä viikolla" with the "jäänyt" badge, so it cannot silently
  drop out of sight.
- Etusivu's board / status / severity filters are not extended. When any of
  them is active, tickets are hidden. Tickets are a thin overlay: do not
  generalise `FrontItem` or the item code paths more than these behaviours need.
- Planning a ticket happens from the ticket panel or over MCP.

## MCP

New tools alongside the existing board/doc/planning tools, same auth and
owner scoping (`src/lib/mcp/`):

- `list_projects`, `get_project` (with milestones, features, tags and counts),
  `create_project`, `update_project`
- `create_feature`, `update_feature`
- `create_milestone`, `update_milestone`
- `search_tickets` (filters: project, status, tag, type, feature, milestone, text),
  `get_ticket` (by id or key), `create_ticket`, `update_ticket`
- `get_today` / `get_week` include planned tickets; `plan_item` accepts a ticket.

- Descriptions follow the existing doc tools: Tiptap JSON in and out. In
  addition, a plain string is accepted on write and stored as one paragraph
  per line. No Markdown conversion and no new dependency.
- `create_ticket` accepts a list, so Claude can draft a breakdown under a
  feature in one call.
- Tags are given by name; unknown names are created in the project.
- Ticking checklist items and shipping go through `update_milestone`;
  cancelling through `update_ticket`. No delete tools.
- Rules that must hold from both UI and MCP (ticket numbering, completed_at,
  feature stage changes, milestone_added_at, the ship flow) live in the
  database or in shared server code, not in client components.

## Build order

Each step is usable on its own.

1. **Core**: schema, overview, project page with Features and Tickets tabs,
   tags, ticket panel, top-bar tab.
2. **Roadmap**: milestones, must/nice, progress counts, scope-added count,
   checklist, ship flow.
3. **Bridge**: Etusivu shows planned tickets; quick-add to a project.
4. **MCP tools.**

## Left to the builder

- Exact table/column names, indexes, trigger vs RPC for ticket numbering.
- Component breakdown and file layout under `src/components/projects/`.
- Visual design, following the existing look (top bar, cards, colors).
- Finnish wording of labels.
- Whether milestone/feature detail is a side panel or its own route.
- Done-column cut-off; list-view columns.

## Calls made by Claude, not explicitly decided by the user

Everything in "The model", "Screens", "Etusivu bridge" and "MCP" beyond: a
separate projects side, milestones instead of Gantt, no forecast, features +
timeline + tickets with tags. In particular: the four project phases, the
five feature stages, must/nice, the release checklist, the "+N added" count,
the triage status, and that planned tickets count toward the weekly limit.
