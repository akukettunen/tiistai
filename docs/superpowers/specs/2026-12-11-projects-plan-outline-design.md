# Projektit: one plan outline, guidance, areas, colour coding and ticket checklists

Date: 2026-12-11. Status: awaiting approval.
Builds on `2026-12-11-projects-design.md` (the Projects model and screens).

## Intent

The Projects side works, but it is hard to understand and hard to plan in.
The user's words: the elements "seem a bit scattered", and the trouble is
"understanding the app, planning and organizing the work", not finding or
filing single things.

The cause: the hierarchy Milestone → Feature → Ticket is never visible in one
place. Roadmap shows milestone → feature, Features shows stage → feature,
Tickets shows status → ticket, and the only way to see all three levels is to
stack three side panels. Nothing on screen says what a milestone, feature or
ticket is for, or what a good one looks like.

Five changes:

1. **One plan outline.** Roadmap and Features merge into a single tab,
   Suunnitelma, that shows the whole hierarchy as a tree and lets the user
   plan in place.
2. **Guidance in the app.** Every Projects page explains what its things are,
   and every place that creates something says what a good one looks like.
3. **Areas.** A ticket says which part of the product it touches (frontend,
   MCP, docs, ...). The user asked for "scope: is this mcp, docs,
   instructions, frontend, full stack, new feature"; "new feature" is already
   the ticket `type`, the rest is the new area.
4. **Colour coding for everything.** Every state and category has one colour
   that means the same thing on every screen.
5. **Ticket checklists.** A ticket can carry a list of todos; its card shows
   how many are checked.

## Goals

- See where a project stands by reading one page top to bottom.
- Plan and organize without opening panels: move features between
  milestones, break a feature into tickets, add ideas.
- A new user (or the owner after a month away) can tell what a project,
  milestone, feature and ticket are, and how they relate, from the page itself.
- When creating a ticket, feature, milestone or project, the form says what a
  good one looks like.
- Tell at a glance which part of the product a ticket touches, and filter by it.
- Read state from colour: the same colour means "being worked on", "done" or
  "needs attention" wherever it appears.

## Non-goals

- Schema changes beyond two columns: `project_tags.kind` for areas and
  `tickets.checklist`. Triggers and RPCs stay as they are.
- Checklist items driving ticket status, or counting toward milestone or
  feature progress. Progress stays counted in tickets. (Claude's call.)
- Areas on features or milestones as stored data; a feature shows the areas
  of its tickets.
- User-chosen colours for statuses, stages or phases. Only projects, areas
  and labels have a colour the user picks.
- Building the MCP tools (still step 4 of the Projects design). This design
  only says what they should do with areas when they are built.
- Simplifying feature stages (making `planned` / `building` derived). Worth
  doing later; it touches triggers and the planned MCP tools. (Claude's call.)
- Reordering features within a section by drag, or dragging tickets between
  features. Ticket moves stay in the ticket panel. (Claude's call.)
- Changing the Tickets tab's board/list, filters, or the Etusivu bridge.
- Guidance on the personal side (boards, docs, Etusivu) or PutkiAjo. "Every
  page" is read as every Projects page. (Claude's call; say if wrong.)
- A guided tour, onboarding wizard or tooltips on every control.

## Anti-goals

- Guidance that gets in the way of daily use: it must be dismissible and stay
  dismissed, and never block an action.
- A fourth place to look. The outline replaces two tabs; it does not add one.
- Guidance text that drifts from the real rules (e.g. says a ticket has a
  milestone field when it gets it from its feature).
- A rainbow. Colour that carries no meaning, or the same colour meaning two
  things on two screens.
- Colour as the only signal. Every coloured thing also has its text label.
- Calling the new field "scope": that word already means must/nice on a feature.

## Constraints

- As in the Projects design: Next.js 16.3 (read `node_modules/next/dist/docs/`
  first), Finnish UI, existing libraries only (dnd-kit, Tiptap, lucide,
  Tailwind 4), dates via `src/lib/planning.ts`.
- Rules that decide data stay in the database; the outline only reads and
  calls the existing actions in `ProjectContextValue`.
- Pure logic goes in `src/lib/projects.ts` with vitest tests, as today.

## Approaches

**A. One plan outline. — chosen by the user.** Roadmap and Features merge
into a tree: milestones as sections, features as expandable rows, tickets
inline. Biggest change; roadmap columns go away.

**B. Add a "Tilanne" landing tab, keep the rest.** Best at-a-glance status,
cheapest, but planning still happens across three tabs and stacked panels,
and it adds one more place to look.

**C. Keep roadmap columns, expand features in place.** Smaller change, but
256 px columns are cramped for ticket lists and side-scrolling hides later
milestones.

The user picked A. B's status summary is folded into A as one "Nyt" line in
the project header.

## The design

### Tabs

`/projects/[key]` has two tabs: **Suunnitelma** (`?tab=plan`) and **Tiketit**
(`?tab=tickets`). `ProjectTab` becomes `"plan" | "tickets"`. Old
`?tab=roadmap` and `?tab=features` open Suunnitelma. `defaultTab`: `live` →
tickets, everything else → plan.

### Project header: the "Nyt" line

Shown on both tabs, right of the name/key/phase, wrapping below on narrow
screens:

```
Nyt: v0.3 · 15.1. · 35 pv · Must 9/21 · 3 työn alla · 2 triagessa
```

- Next open milestone (`nextMilestone`) with date, countdown (red when
  overdue) and must progress. Clicking it opens the milestone panel.
- Tickets in progress, and tickets in triage; each clicks through to the
  Tickets tab (triage with the triage column in view).
- No open milestone: `Ei milestonea` and the two ticket counts. Parts with a
  zero count are left out.

### Suunnitelma: the outline

A single column, max width about 4xl, sections top to bottom:

```
▾ v0.3 · 15.1. · 35 pv        Must 9/21 · Nice 1/6 · +6 lisätty · Checklist 0/4
   ▾ Must  Etusivun silta                  Työn alla   3/5
        TII-41  Tiketit viikkonäkymään     In progress
        TII-42  Jäänyt-merkki              Todo
        [+ Tiketti]
   ▸ Must  Pikalisäys projektiin           ei tikettejä
   ▸ Nice  Tagisuodatin                    1/2
   Irtotiketit
        TII-50  Bugi: logo ei tallennu     Todo
   + Lisää feature…
▸ Launch · 1.2. · 52 pv       Must 4/30
+ Milestone
▾ Myöhemmin · 2
   ▸ MCP-työkalut                          Muotoiltu
   + Lisää feature…
▾ Ideat · 4
   Tumma teema
   + Uusi idea…
▸ Julkaistu · 3
```

**Sections**

- **Open milestones**, in `openMilestones` order. The header is the existing
  milestone summary on one line (name, date, countdown, must/nice, +N added,
  unbroken must count, checklist). Chevron toggles; clicking the name opens
  the milestone panel. Then a `+ Milestone` row (name + optional date, as the
  current `NewMilestone`).
- **Myöhemmin**: features with no milestone whose stage is not `idea` or
  `shipped`.
- **Ideat**: features with no milestone and stage `idea`. Rows are a title
  only (ideas have no tickets by convention; if one has tickets it still
  expands).
- **Julkaistu**, collapsed by default: shipped milestones newest first (name,
  must count, shipped date, click opens the panel), then shipped features
  that have no milestone.

**Feature rows**

- Must/Nice badge (only inside a milestone), title, stage label, ticket
  progress `done/total` or the amber `ei tikettejä` flag for an unbroken must
  feature. Stage label is shown when it adds information: `building` and
  `shipped` inside a milestone (not `planned`); always in Myöhemmin.
- Sorted must first, then `position`, as today.
- Chevron expands the feature's tickets in place. Clicking the title opens
  the feature panel.

**Ticket rows** (under an expanded feature, and under "Irtotiketit" for a
milestone's loose tickets)

- Key, type icon, title, status. Cancelled tickets are hidden; done ones are
  muted. Sorted by `byPosition`.
- Status is a compact select so a ticket can be moved along without opening
  it. Clicking the title opens the ticket panel.
- A `+ Tiketti` button under each expanded feature opens the new-ticket
  dialog (below) preset to that feature (hidden when the feature is in a
  shipped milestone, as in the feature panel). Loose tickets are still added
  from the milestone panel.

**Adding features**

- `+ Lisää feature…` under a milestone creates a feature in that milestone
  (the database moves it to `planned`). Under Myöhemmin it creates one with
  stage `shaped`. `Uusi idea…` under Ideat creates an `idea`.
  `createFeature` gains optional `milestone_id` and `stage`.

**Drag and drop**

- Feature rows drag between sections; each open milestone, Myöhemmin and
  Ideat is a drop target (dnd-kit, same sensors as the current roadmap).
  - onto a milestone: `milestone_id` = that milestone.
  - onto Myöhemmin: `milestone_id` = null; a feature that was `idea` becomes
    `shaped`.
  - onto Ideat: `milestone_id` = null and stage `idea`, unless the feature is
    `building` or `shipped`, in which case it lands in Myöhemmin and a toast
    says why.
- Features in stage `shipped` are history and do not drag, wherever they
  sit; their milestone is changed from the feature panel. So the only
  redirect is a `building` feature dropped on Ideat.
- A collapsed section still accepts drops. No reordering within a section.

**Collapse state**

- Defaults: the first open milestone, Myöhemmin and Ideat are expanded; other
  milestones and Julkaistu are collapsed; features are collapsed except those
  in stage `building`.
- The user's toggles are remembered per project in `localStorage`.

**Empty project**: no milestones and no features shows the guide card (below)
open, `+ Milestone`, and Ideat with its input.

### New ticket dialog

Requested by the user: adding a ticket is a plus button and a dialog, not an
inline input, and the dialog teaches what a good ticket is.

Every place that adds a ticket in the Projects area (under a feature in the
outline, the feature panel, the milestone panel's loose tickets, each kanban
column) shows a `+ Tiketti` button that opens the same dialog. `/quick-add`
keeps its own form.

```
Uusi tiketti                                  Feature: Etusivun silta
┌───────────────────────────────┐  Hyvä otsikko
│ Otsikko  (kursori tässä)      │   kertoo muutoksen, alkaa verbillä
└───────────────────────────────┘   ✓ Lisää tagisuodatin tikettilistaan
Tyyppi  (Feature) Bugi  Chore       ✗ Tagit
Alue    [Frontend] [+]
┌───────────────────────────────┐  Hyvät muistiinpanot
│ Muistiinpanot                 │   milloin valmis; bugista mitä
│                               │   tapahtui / piti tapahtua / toisto
└───────────────────────────────┘
              Peruuta   Luo ja uusi   Luo
```

- The title field has focus when the dialog opens. Enter in the title, or
  Cmd/Ctrl+Enter anywhere, creates the ticket. Esc closes.
- Fields: title (required), type, areas, notes. Notes are plain text and
  become the ticket's description, one paragraph per line. Everything else
  is edited in the ticket panel afterwards.
- Where it was opened from decides the rest and is shown read-only at the
  top: the feature, the milestone (loose ticket), or the kanban column's
  status. Default status follows the existing rule (todo with a feature,
  otherwise the column, otherwise triage).
- **Luo** creates and closes. **Luo ja uusi** creates, clears title and
  notes, keeps type, areas and context, and puts focus back in the title, so
  breaking a feature into several tickets stays quick.
- The guidance sits beside the fields (below them on narrow screens): what a
  good title is with a good and a bad example, and what good notes are. It is
  always visible in the dialog and has no dismiss.
- A failed create keeps the dialog open with the typed text and shows the error.

### Panels: say where you are

The three side panels stay, and keep stacking as they do now. Each panel's
header label becomes a breadcrumb of its parents:

```
v0.3  ›  Etusivun silta  ›  TII-42
```

- Milestone panel: `Milestone`. Feature panel: `<milestone or Myöhemmin> ›
  Feature`. Ticket panel: `<milestone> › <feature> › TII-42`, leaving out
  levels the ticket does not have.
- A crumb opens that parent's panel and closes the current one, so the panel
  on screen always matches the last crumb.
- The ticket panel's Milestone row keeps "(featuren kautta)".

### Guidance

One module holds all the copy, in Finnish: `src/lib/project-guide.ts`. Each
entry has a short "what it is" and a "what a good one looks like". Screens
only render it, so the wording lives in one place.

**Per page: a guide card.** A `?` button ("Ohje") in the page header toggles
a card at the top of the page. It is open the first time a page is visited
and remembers being closed (`localStorage`, per page kind, not per project).

- **Projektit overview**: what a project is; the picture
  `Projekti → Milestone → Feature → Tiketti` in one line each; what the four
  phases mean and that phase only changes the opening tab and Etusivu
  visibility.
- **Suunnitelma**: what milestones, features and tickets are and how they
  nest; that a ticket gets its milestone from its feature; must vs nice; what
  Myöhemmin, Ideat and Irtotiketit are; how to plan (drag a feature onto a
  milestone, expand it, break it into tickets).
- **Tiketit**: what each status means, in order (below); that planning a
  ticket for a day/week shows it on Etusivu.
  - Triage: inbox, not yet decided whether or when to do it.
  - Backlog: accepted, not scheduled.
  - Todo: next up.
  - Työn alla: being worked on now.
  - Katselmoinnissa: code written, waiting for review, testing or merge.
  - Valmis: merged and working. Peruttu: will not be done.
- **Quick add** (project target): one line on what lands where (a triage
  ticket in the project).

**At creation: a one-line hint.** Small grey text next to the input or under
the form field, no dismissal needed. In dialogs and side panels it is always
visible. For inputs that repeat on a page (the add-feature input under each
milestone in the outline) it shows only while that input has focus, so the
same sentence is never on screen several times:

- New project dialog: what a project is, and what the key is used for.
- New milestone: good milestone hint.
- Add feature / new idea inputs: good feature hint (an idea needs only a title).
- New ticket: the dialog above carries the guidance. Quick add shows the
  good ticket hint under its title field.

**In panels: guidance for the description.** While a description is empty,
the panel shows the "good one" text above the editor; it disappears once
there is content. The feature panel's current heading ("Kuvaus: ongelma,
milloin valmis, mitä jää pois") is replaced by this. The milestone panel
shows its hint the same way above its description field.

**What "good" means** (Claude's wording of the Projects design; the builder
translates to Finnish and the user can edit the module):

- **Project** — one product or app. The key is 2–5 letters and prefixes
  every ticket (`TII-42`); it cannot change later.
- **Milestone** — a release or checkpoint you could actually ship. Named by
  version or outcome (`v0.3`, `Launch`), with a target date. Holds a handful
  of must features; everything you could ship without is nice.
- **Feature** — a piece of the product a user would notice, bigger than a
  day's work. The description answers three things: what problem it solves,
  when it is done, and what is left out. Break it into tickets before
  building starts.
- **Ticket** — one piece of coding work, a day or less. The title says the
  change, starting with a verb ("Lisää tagisuodatin tikettilistaan"). The
  description says when it is done. A bug says what happened, what should
  have happened, and how to reproduce it. If it is bigger than a day, it is
  a feature or needs splitting.

### Areas (Alue)

An area is a tag with a kind. `project_tags` gains
`kind text not null default 'label' check (kind in ('label', 'area'))`.
Everything else about tags (per project, many per ticket, name + colour,
`ticket_tags`) is unchanged, so "full stack" is simply Frontend + Backend.

- **Per project.** Areas are added, renamed, recoloured and deleted in the
  area picker, exactly as tags are in the tag picker today; the picker's edit
  row can also switch a tag between area and label. A new project is created
  with four areas: Frontend, Backend, MCP, Docs. Existing projects get none
  automatically; project settings offers "Lisää oletusalueet" when a project
  has no areas. Names stay unique per project across both kinds.
- **Ticket panel.** A row "Alue" above "Tagit", each with its own picker
  showing only its kind. Unknown names typed in a picker are created in that
  kind.
- **Ticket cards and outline ticket rows.** Area chips come first, then labels.
- **Feature rows and the feature panel** show the distinct areas of the
  feature's non-cancelled tickets, read-only.
- **Tiketit tab filters.** An area chip row above the existing tag chip
  row; the tag row lists labels only. Both feed the same "must carry every
  selected tag" filter.
- **Quick add** to a project stays title + type; area is set in triage.
- **MCP, when built.** `create_ticket` / `update_ticket` take `areas` by name
  next to `tags`, `search_tickets` filters by area, and `get_project` lists
  the project's areas, so Claude can pick up "all MCP tickets" and knows
  which part of the codebase a ticket is about.
- **Guidance.** "What a good ticket looks like" gains: it names its area.

### Ticket checklist

Optional todos under a ticket. `tickets` gains
`checklist jsonb not null default '[]' check (jsonb_typeof(checklist) = 'array')`,
the same `[{ text, done }]` shape as a milestone's checklist.

- **Ticket panel.** A section "Tehtävät" between the fields and the
  description, using the checklist editor the milestone panel already has
  (add, tick, rename, remove), moved to a shared component. Empty by default.
- **Ticket card** (kanban), the list view, and outline ticket rows show a
  small check icon with `3/4` when the ticket has one or more todos, and
  nothing when it has none. The count turns green when all are checked.
- **Etusivu's ticket card** shows the same count.
- Ticking items never changes the ticket's status, and moving a ticket to
  Valmis does not tick its items. A done ticket with open todos keeps showing
  its count as it is.
- **MCP, when built:** `get_ticket` returns the checklist and `update_ticket`
  accepts one.
- **Guidance.** The good-ticket text gains: use todos for steps inside one
  ticket; if a todo is a day's work, make it its own ticket.

### Colour coding

One module, `src/lib/project-colors.ts`, maps every enumerated value to a
colour, and shared chip/dot components in `ui.tsx` render them. No screen
picks its own hex for a state. Each colour is a pair: a strong tone for dots,
bars and text, and a pale tint for chip backgrounds, with text contrast at
WCAG AA.

**One ramp for "how far along", used by all three lifecycles:**

| Meaning | Colour | Ticket status | Feature stage | Project phase |
|---|---|---|---|---|
| not started / parked | grey | Backlog, Peruttu | Idea | Idea |
| ready | blue | Todo | Muotoiltu, Suunniteltu | |
| being worked on | violet (brand) | Työn alla | Työn alla | Rakenteilla |
| being checked | teal | Katselmoinnissa | | |
| finished | green | Valmis | Julkaistu | Live |
| needs a decision | amber | Triage | | Tauolla |

**Reserved colours**

- **Red** only for problems: an overdue milestone date, bugs, urgent priority.
- **Amber** only for "look at this": triage, `ei tikettejä`, `+N lisätty`,
  high priority, a milestone due within 7 days.
- **Green** only for finished: done tickets, shipped features and
  milestones, progress fill.

**Other categories**

- **Type**: bug red icon, chore grey icon, feature none (as today).
- **Priority**: low grey, normal no marker, high amber, urgent red (as today).
- **Must / Nice**: Must is a filled brand-violet chip, Nice an outlined grey one.
- **Areas**: a tinted chip in the area's own colour. **Labels**: a white chip
  with a coloured dot (as tags look today). So the two are told apart by
  shape, not only colour. Area and label colours come from one fixed palette
  of about ten colours that avoids the exact status tones; default areas get
  distinct palette colours.
- **Project**: its own colour or logo, used for the project dot, the
  ticket-key chip on Etusivu, and a thin accent on the project header.

**Where it shows**

- Outline: a status dot on each ticket row and a coloured status select; a
  stage chip on feature rows; a thin progress bar (green fill on grey) on
  milestone headers and feature rows next to the `done/total` count; milestone
  date in red or amber as above.
- Kanban: a status dot in each column header; list view status as a chip.
- Panels: status, stage and phase selects show their colour; breadcrumbs stay
  neutral.
- Projects overview: phase chip in its colour, and the same progress bar.
- "Nyt" line: counts take the colour of what they count (violet in progress,
  amber triage, red when the milestone is overdue).
- Each guide card ends with a small legend of the colours used on that page.

Existing one-off hexes for these meanings (`PRIORITIES[].color`, the red and
amber literals in the projects components) move into the module. The neutral
greys, borders and backgrounds of the existing look are not touched.

## What changes in the code

- `src/lib/projects.ts`: `ProjectTab`, `defaultTab`; a pure
  `planSections(milestones, features, tickets)` that returns the sections and
  rows above; a pure drop-result function for the drag rules; tests for both.
- `src/lib/project-guide.ts`: the guidance copy.
- `src/lib/project-colors.ts`: the colour map; tests that every status, stage,
  phase and priority has an entry.
- `supabase/migrations/`: `project_tags.kind` and `tickets.checklist`;
  `supabase/tests/` covers the check constraints and defaults. Default areas are inserted by the client when
  it creates a project (and by `create_project` in MCP later).
- `Tag` type gains `kind`; `tag-picker.tsx` takes a kind; `project-settings.tsx`
  offers the default areas; `TicketFilters` is unchanged.
- `src/components/projects/`: new `plan-tab.tsx` (outline), a guide card and
  hint component in `ui.tsx` or its own file; `roadmap-tab.tsx` and
  `features-tab.tsx` removed, with `MilestoneSummary` moved somewhere both
  the outline and the milestone panel import from; breadcrumbs in the three
  panels; "Nyt" line and tab list in `project-workspace.tsx`; hints in the
  create dialog in `projects-overview.tsx`, `tickets-tab.tsx` and
  `quick-add.tsx`.
- `src/app/projects/[key]/page.tsx`: tab param handling.

## Left to the builder

- File and component breakdown, exact Finnish wording, visual details
  (indent, row height, badge styles), following the existing look.
- The `localStorage` key names and shape.
- How the "Nyt" line wraps on small screens.
- Whether the guide card is one shared component with per-page content or
  per-page components.

## Calls made by Claude, not explicitly decided by the user

The user decided: approach A (one outline, with the status line); guidance
on every page plus "what good looks like" when creating; a per-ticket field
for which part of the product it touches (confirmed as proposed: areas as
flagged tags); colour coding for everything; and an optional todo checklist
on a ticket with a checked count on its card. Everything
else here is Claude's call, in particular:

- Two tabs named Suunnitelma and Tiketit; old tab URLs redirect.
- Splitting no-milestone features into Myöhemmin and Ideat by stage.
- Inline status select on ticket rows.
- No drag reordering within a section; no dragging tickets.
- Collapse defaults and remembering them per project.
- Keeping stacked panels and adding breadcrumbs, rather than one panel.
- Leaving feature stages as they are.
- Guidance scoped to the Projects pages; guide card open on first visit,
  hints always visible, description guidance only while empty.
- The definitions of a good project, milestone, feature and ticket, and the
  meaning of each ticket status.
- Shipped features do not drag; repeated add inputs show their hint on focus.
- New ticket dialog (the user asked for a plus button, a dialog with
  autofocus and the instructions in it): its fields, plain-text notes, the
  read-only context line, "Luo ja uusi", and that features, ideas and
  milestones keep their inline inputs.
- Ticket checklist: stored on the ticket as JSON like the milestone checklist;
  no effect on status or progress; also shown on outline rows, the list view
  and Etusivu.
- Areas: the name "Alue"; tags with a `kind` rather than a new table or a
  fixed enum; several per ticket; tickets only, features derive them; the four
  defaults; no automatic backfill for existing projects.
- Colour: the shared ramp and which value gets which colour; red/amber/green
  reserved; areas as tinted chips vs labels as dotted chips; progress bars;
  the legend in the guide card; statuses not user-colourable.
