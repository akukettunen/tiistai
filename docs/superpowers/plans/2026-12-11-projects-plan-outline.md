# Projektit — Plan Outline, Guidance, Areas, Colour and Ticket Checklists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Roadmap and Features tabs with one Suunnitelma outline (milestone → feature → ticket), explain every Projects page and every create input, add per-ticket areas and an optional todo checklist on tickets, and give every state one colour.

**Architecture:** Pure logic first: section building, drop rules, the status summary, colour and guidance tables live in `src/lib/` with Vitest tests. Screens only render them and call the existing actions in `ProjectContextValue`. Two new columns: `project_tags.kind` and `tickets.checklist`. No trigger or RPC changes.

**Tech Stack:** Next.js 16.3, React 19, Supabase, Tailwind 4, dnd-kit, Vitest 3.

**Spec:** `docs/superpowers/specs/2026-12-11-projects-plan-outline-design.md`. It builds on `docs/superpowers/specs/2026-12-11-projects-design.md`. Read both.

## Global Constraints

- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (`AGENTS.md`).
- UI language is Finnish. No new runtime dependencies. Do not edit `board-workspace.tsx`.
- Table conventions as in the earlier Projects plans (`owner_id`, composite FKs, owner-only RLS). `project_tags` and `tickets` have table-level grants, so the new columns need no grant.
- The Supabase project is live. **Ask the user before applying the migration.** Run `supabase/tests/*.sql` through Supabase MCP `execute_sql`; each file is wrapped in `begin; … rollback;`.
- The word "scope" stays must/nice. The new field is "Alue" in the UI and `kind = 'area'` in data.
- No screen writes its own hex for a status, stage, phase, priority, or the red/amber/green meanings: use `src/lib/project-colors.ts`. Neutral greys, borders and backgrounds stay as they are.
- Colour is never the only signal: every coloured dot or chip has its text label (or `aria-label`).
- Guidance never blocks an action; a closed guide card stays closed.
- Start from a clean tree on a new branch `projects-plan-outline`. The working tree currently has uncommitted bridge and MCP work (`src/lib/mcp/project-tools.ts` and others); do not touch or commit those files. If the tree is not clean, stop and ask.
- After each task: `npx tsc --noEmit`, `npx eslint src/app/projects src/components/projects src/lib` and `npm test` pass. Commit per task.
- Browser checks use a throwaway project (key `TES`); delete it at the end. Do not touch the user's own projects.

## Review Focus

1. **A project with nothing in it** (no milestones, no features) shows the guide card, `+ Milestone` and Ideat with its input, not a blank page. → Task 3 unit test (`planSections` of empty input), Task 6 browser check.
2. **Dragging onto Ideat a feature that is being built**, or dragging a shipped feature at all: the first lands in Myöhemmin with a toast, the second cannot be picked up; neither silently changes stage. → Task 3 unit tests.
3. **A ticket whose feature has no milestone, and a loose ticket with no milestone**: the first shows under its feature in Myöhemmin, the second shows nowhere in the outline (it lives on the Tiketit tab) and is still counted in the "Nyt" line when in triage or in progress. → Task 3 unit tests.
4. **Old links** `?tab=roadmap` and `?tab=features` open Suunnitelma; a stale `localStorage` collapse entry for a deleted milestone or feature is ignored. → Task 3 unit test (`parseTab`, `isExpanded`), Task 5 browser check.
5. **A tag switched from label to area (or back) while selected on tickets and in the filter** keeps its tickets and moves between the two chip rows; an existing project with no areas shows an empty Alue row with the picker, not an error. → Task 1 SQL test, Task 8 browser check.

---

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261213100000_add_areas_and_ticket_checklist.sql` | `project_tags.kind`, `tickets.checklist` |
| `supabase/tests/projects_areas.sql` | Rolled-back assertions |
| `src/lib/project-colors.ts` (+ `.test.ts`) | Tone table and every value → tone map; tag palette; default areas |
| `src/lib/project-guide.ts` (+ `.test.ts`) | All guidance copy |
| `src/lib/projects.ts` (+ `.test.ts`) | `TagKind`, `ProjectTab`, `parseTab`, `planSections`, `featureDropPatch`, `nowSummary`, `featureAreaIds`, `isExpanded` |
| `src/components/projects/ui.tsx` | `ToneChip`, `ToneDot`, `ProgressBar`, `Hint`, `AddInput` hint prop |
| `src/components/projects/guide-card.tsx` | The per-page Ohje card and its `?` button |
| `src/components/projects/milestone-summary.tsx` | `MilestoneSummary`, moved out of `roadmap-tab.tsx` |
| `src/components/projects/plan-tab.tsx` | The outline |
| `src/components/projects/breadcrumb.tsx` | Panel breadcrumb |
| `src/components/projects/new-ticket-dialog.tsx` | The one way to add a ticket in the Projects area |
| `src/components/projects/checklist.tsx` | `Checklist` editor (moved from `milestone-panel.tsx`) and `ChecklistCount` |
| `src/components/projects/project-workspace.tsx` | Tabs, "Nyt" line, `createFeature` / `createTag` options |
| `src/components/projects/{feature,milestone,ticket}-panel.tsx`, `tag-picker.tsx`, `ticket-card.tsx`, `tickets-tab.tsx`, `project-settings.tsx`, `projects-overview.tsx`, `src/components/quick-add.tsx` | Colours, hints, areas, breadcrumbs |
| `src/components/projects/roadmap-tab.tsx`, `features-tab.tsx` | Deleted in Task 6 |
| `src/app/projects/[key]/page.tsx` | Tab param via `parseTab` |

---

### Task 1: Database — tag kind and ticket checklist

**Files:** Create `supabase/migrations/20261213100000_add_areas_and_ticket_checklist.sql`, `supabase/tests/projects_areas.sql`.

**Interfaces — Produces:** `project_tags.kind text not null default 'label' check (kind in ('label', 'area'))`. `tickets.checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array')`, items shaped `{ text, done }` like `milestones.checklist`. Nothing else changes; the unique index on `(project_id, lower(name))` still spans both kinds.

- [ ] **Step 1: Write `supabase/tests/projects_areas.sql`** in the style of `supabase/tests/projects_milestones.sql` (same `begin; do $$ … $$; rollback;` wrapper, same owner/JWT setup, project key `ZZA`). Assertions:
  - a tag inserted without `kind` reads back `'label'`;
  - a tag inserted with `kind = 'area'` reads back `'area'`;
  - inserting `kind = 'other'` raises (check violation);
  - inserting an area named `frontend` when a label `Frontend` exists raises (unique violation);
  - updating a tag that is on a ticket from `'label'` to `'area'` succeeds and its `ticket_tags` row is still there;
  - a new ticket's `checklist` reads back `'[]'`; updating it to `'[{"text":"a","done":true}]'` reads back the same; updating it to `'{}'` raises (check violation); setting status `done` leaves the checklist unchanged.
- [ ] **Step 2: Run it through `execute_sql`.** Expected: fails with `column "kind" of relation "project_tags" does not exist`.
- [ ] **Step 3: Write the migration** (the two `alter table` statements above, each with a comment line saying what it is for).
- [ ] **Step 4: Ask the user, then apply the migration and re-run the test.** Expected: completes with no exception.
- [ ] **Step 5: Commit** `Add tag kind and ticket checklist columns.`

---

### Task 2: Colour and guidance tables

**Files:** Create `src/lib/project-colors.ts`, `src/lib/project-colors.test.ts`, `src/lib/project-guide.ts`, `src/lib/project-guide.test.ts`. Modify `src/lib/projects.ts` (remove `color` from `PRIORITIES`; callers move to `PRIORITY_TONE` in Tasks 7–8, so in this task only add, and delete the field in Task 8).

**Interfaces — Produces (`project-colors.ts`):**

```ts
export type Tone = "grey" | "blue" | "violet" | "teal" | "green" | "amber" | "red";
/** strong: dots, bars, icons. tint: chip background. text: text on tint or white. */
export const TONES: Record<Tone, { strong: string; tint: string; text: string }> = {
  grey:   { strong: "#8b8998", tint: "#f2f2f7", text: "#4a4858" },
  blue:   { strong: "#2f7de1", tint: "#e8f1fd", text: "#1d5fb4" },
  violet: { strong: "#6c63ff", tint: "#eeedff", text: "#5b52e6" },
  teal:   { strong: "#0f9d94", tint: "#e3f6f4", text: "#0b6f69" },
  green:  { strong: "#16a34a", tint: "#e6f6ec", text: "#15803d" },
  amber:  { strong: "#f59e0b", tint: "#fff4dd", text: "#b45309" },
  red:    { strong: "#e5484d", tint: "#fdecee", text: "#c62f3a" },
};
export const STATUS_TONE: Record<TicketStatus, Tone>;   // triage amber, backlog grey, todo blue, in_progress violet, in_review teal, done green, cancelled grey
export const STAGE_TONE: Record<FeatureStage, Tone>;    // idea grey, shaped blue, planned blue, building violet, shipped green
export const PHASE_TONE: Record<ProjectPhase, Tone>;    // idea grey, building violet, live green, on_hold amber
export const PRIORITY_TONE: Record<TicketPriority, Tone | null>; // low grey, medium null, high amber, urgent red
/** Red when overdue, amber when due today or within 7 days, otherwise null. */
export function milestoneDateTone(value: Countdown): Tone | null;
/** Colours offered for areas and labels. Ten, none equal to a TONES strong value. */
export const TAG_PALETTE: string[];
export const DEFAULT_AREAS: { name: string; color: string }[]; // Frontend, Backend, MCP, Docs, four distinct TAG_PALETTE colours
```

**Interfaces — Produces (`project-guide.ts`):**

```ts
export type GuideThing = "project" | "milestone" | "feature" | "idea" | "ticket";
/** hint: one line beside a create input. good: shown above an empty description. */
export const GUIDE: Record<GuideThing, { name: string; what: string; hint: string; good: string }>;
export type GuidePage = "overview" | "plan" | "tickets" | "quickAdd";
export const PAGE_GUIDE: Record<GuidePage, { title: string; body: string[]; legend: { tone: Tone; label: string }[] }>;
export const STATUS_MEANING: Record<TicketStatus, string>;
/** Shown beside the fields of the new-ticket dialog. */
export const TICKET_DIALOG_GUIDE: { title: string; examples: { good: string; bad: string }[]; notes: string };
```

Copy that is fixed (use verbatim):

| Key | Text |
|---|---|
| `project.hint` | Yksi tuote tai sovellus. Avain (2–5 kirjainta) tulee jokaisen tiketin eteen, esim. TII-42, eikä sitä voi muuttaa. |
| `milestone.hint` | Julkaisu, jonka voisit oikeasti julkaista. Nimeä versiolla tai tavoitteella (v0.3, Launch) ja anna tavoitepäivä. |
| `milestone.good` | Kerro, mitä tämä julkaisu saa aikaan. Pidä must-featureita vain kourallinen: kaikki, mitä ilman voi julkaista, on nice. |
| `feature.hint` | Pala tuotetta, jonka käyttäjä huomaa. Isompi kuin päivän työ, ja pilkotaan tiketeiksi. |
| `feature.good` | Kerro kolme asiaa: mikä ongelma ratkeaa, milloin tämä on valmis ja mitä jätetään pois. Pilko tiketeiksi ennen kuin työ alkaa. |
| `idea.hint` | Pelkkä otsikko riittää. Muotoile myöhemmin. |
| `ticket.hint` | Yksi koodaustyö, päivä tai alle. Aloita verbillä: "Lisää tagisuodatin tikettilistaan". |
| `ticket.good` | Kerro, milloin tämä on valmis. Bugista: mitä tapahtui, mitä piti tapahtua ja miten sen saa toistettua. Merkitse alue. Tiketin sisäiset vaiheet sopivat tehtävälistaan. Jos työ tai yksi tehtävä on päivää isompi, pilko se omaksi tiketiksi tai tee siitä feature. |
| `TICKET_DIALOG_GUIDE.title` | Hyvä otsikko kertoo muutoksen ja alkaa verbillä. Sen pitää aueta ilman kuvausta vielä kuukauden päästä. |
| `TICKET_DIALOG_GUIDE.examples` | good "Lisää tagisuodatin tikettilistaan" / bad "Tagit"; good "Korjaa: logo ei tallennu Safarissa" / bad "Logo-bugi" |
| `TICKET_DIALOG_GUIDE.notes` | Hyvät muistiinpanot kertovat, milloin tämä on valmis. Lisää se, mitä et halua selvittää uudelleen: tiedosto, rajaus, linkki. Bugista: mitä tapahtui, mitä piti tapahtua ja miten sen saa toistettua. |
| `STATUS_MEANING` | triage: Saapuneet, ei vielä päätetty tehdäänkö tai milloin. backlog: Hyväksytty, ei aikataulutettu. todo: Seuraavaksi vuorossa. in_progress: Työn alla juuri nyt. in_review: Koodi kirjoitettu, odottaa katselmointia, testausta tai mergeä. done: Mergetty ja toimii. cancelled: Ei tehdä. |

Write the remaining `what` texts and `PAGE_GUIDE` bodies from the spec's "Guidance" section and the Projects design's model section: short sentences, no more than five `body` lines per page. `PAGE_GUIDE.plan.body` must say that a ticket gets its milestone from its feature and what Myöhemmin, Ideat and Irtotiketit are. Each page's `legend` lists only the tones that page shows.

- [ ] **Step 1: Write the failing tests.**

```ts
// project-colors.test.ts
it("gives every status, stage, phase and priority a tone", () => {
  for (const s of ALL_STATUSES) expect(TONES[STATUS_TONE[s.id]]).toBeDefined();
  for (const s of FEATURE_STAGES) expect(TONES[STAGE_TONE[s.id]]).toBeDefined();
  for (const p of PHASES) expect(TONES[PHASE_TONE[p.id]]).toBeDefined();
  for (const p of PRIORITIES) expect(p.id in PRIORITY_TONE).toBe(true);
});
it("uses one ramp across the three lifecycles", () => {
  expect([STATUS_TONE.in_progress, STAGE_TONE.building, PHASE_TONE.building]).toEqual(["violet", "violet", "violet"]);
  expect([STATUS_TONE.done, STAGE_TONE.shipped, PHASE_TONE.live]).toEqual(["green", "green", "green"]);
  expect(STATUS_TONE.triage).toBe("amber");
});
it("colours a milestone date only when it needs attention", () => {
  expect(milestoneDateTone({ kind: "overdue", days: 1 })).toBe("red");
  expect(milestoneDateTone({ kind: "today" })).toBe("amber");
  expect(milestoneDateTone({ kind: "left", days: 7 })).toBe("amber");
  expect(milestoneDateTone({ kind: "left", days: 8 })).toBeNull();
  expect(milestoneDateTone({ kind: "none" })).toBeNull();
});
it("keeps tag colours apart from status tones", () => {
  const strong = Object.values(TONES).map((t) => t.strong);
  expect(TAG_PALETTE).toHaveLength(10);
  expect(new Set(TAG_PALETTE).size).toBe(10);
  expect(TAG_PALETTE.some((c) => strong.includes(c))).toBe(false);
  expect(DEFAULT_AREAS.map((a) => a.name)).toEqual(["Frontend", "Backend", "MCP", "Docs"]);
  expect(DEFAULT_AREAS.every((a) => TAG_PALETTE.includes(a.color))).toBe(true);
});

// project-guide.test.ts
it("has text for every thing, page and status", () => {
  for (const g of Object.values(GUIDE)) for (const v of Object.values(g)) expect(v.trim()).not.toBe("");
  for (const p of Object.values(PAGE_GUIDE)) {
    expect(p.body.length).toBeGreaterThan(0);
    expect(p.body.length).toBeLessThanOrEqual(5);
  }
  for (const s of ALL_STATUSES) expect(STATUS_MEANING[s.id].trim()).not.toBe("");
  expect(TICKET_DIALOG_GUIDE.examples).toHaveLength(2);
});
it("never calls the area 'scope'", () => {
  expect(JSON.stringify([GUIDE, PAGE_GUIDE]).toLowerCase()).not.toContain("scope");
});
```

- [ ] **Step 2: Run `npm test`.** Expected: both files fail on missing modules.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `Add colour and guidance tables for Projektit.`

---

### Task 3: Outline logic in `src/lib/projects.ts`

**Files:** Modify `src/lib/projects.ts`, `src/lib/projects.test.ts`.

**Interfaces — Produces:**

```ts
export type TagKind = "label" | "area";
// Tag gains: kind: TagKind
export function tagsOfKind(tags: Tag[], kind: TagKind): Tag[];
/** Distinct area tag ids on the feature's non-cancelled tickets, in `tags` order. */
export function featureAreaIds(featureId: string, tickets: Ticket[], tags: Tag[]): string[];

// Ticket gains: checklist: ChecklistItem[]
/** null when the list is empty, so callers render nothing. */
export function checklistProgress(items: ChecklistItem[]): { done: number; total: number } | null;

/** Plain text to a Tiptap doc, one paragraph per non-empty line; "" gives one empty paragraph. */
export function textToDoc(text: string): RichText;

export type ProjectTab = "plan" | "tickets";
/** "plan" for plan, roadmap and features; "tickets" for tickets; null for anything else. */
export function parseTab(value: string | undefined): ProjectTab | null;
export function defaultTab(phase: ProjectPhase): ProjectTab; // live → tickets, else plan

export type PlanFeatureRow = {
  feature: Feature;
  /** Not cancelled, sorted with byPosition. */
  tickets: Ticket[];
  progress: { done: number; total: number };
  /** Must feature in an open milestone with no live tickets. */
  unbroken: boolean;
};
export type PlanSections = {
  /** Open milestones in openMilestones order. Features sorted must first, then position. */
  milestones: { milestone: Milestone; progress: MilestoneProgress; features: PlanFeatureRow[]; looseTickets: Ticket[] }[];
  /** No milestone, stage not idea or shipped. */
  later: PlanFeatureRow[];
  /** No milestone, stage idea. */
  ideas: PlanFeatureRow[];
  /** Shipped milestones newest first; shipped features with no milestone. */
  shipped: { milestones: Milestone[]; features: Feature[] };
};
export function planSections(milestones: Milestone[], features: Feature[], tickets: Ticket[]): PlanSections;

export type PlanDropTarget = { kind: "milestone"; id: string } | { kind: "later" } | { kind: "ideas" };
export function canDragFeature(feature: Pick<Feature, "stage">): boolean; // false for shipped
/** patch null = nothing to do. redirected = dropped on Ideat but sent to Myöhemmin. */
export function featureDropPatch(
  feature: Pick<Feature, "milestone_id" | "stage">,
  target: PlanDropTarget,
): { patch: Partial<Pick<Feature, "milestone_id" | "stage">> | null; redirected: boolean };

export type NowSummary = {
  milestone: Milestone | null;
  progress: MilestoneProgress | null;
  inProgress: number;
  triage: number;
};
export function nowSummary(milestones: Milestone[], features: Feature[], tickets: Ticket[]): NowSummary;

/** Saved toggle for `id` if there is one, otherwise `fallback`. */
export function isExpanded(saved: Record<string, boolean> | null | undefined, id: string, fallback: boolean): boolean;
```

Drop rules (the database does the rest: assigning a milestone moves idea/shaped to planned, removing it moves planned to shaped):

| Feature | Target | patch | redirected |
|---|---|---|---|
| in milestone A | milestone A | null | false |
| anything draggable | milestone B | `{ milestone_id: B }` | false |
| no milestone, stage not idea | later | null | false |
| no milestone, stage idea | later | `{ stage: "shaped" }` | false |
| in a milestone | later | `{ milestone_id: null }` | false |
| no milestone, stage idea | ideas | null | false |
| stage building | ideas | as "later" for that feature | true |
| any other | ideas | `{ milestone_id: null, stage: "idea" }` | false |

- [ ] **Step 1: Write the failing tests** in `projects.test.ts`, using the file's existing row factories. One `it` per line below, with these assertions:
  - `parseTab`: `"roadmap"`, `"features"`, `"plan"` → `"plan"`; `"tickets"` → `"tickets"`; `undefined`, `"x"` → `null`. `defaultTab("live")` is `"tickets"`; idea, building, on_hold are `"plan"`.
  - `planSections([], [], [])` equals `{ milestones: [], later: [], ideas: [], shipped: { milestones: [], features: [] } }`.
  - sections: two open milestones (one undated) come dated first; a shipped milestone is only in `shipped.milestones`; a no-milestone `shaped` and `building` feature are in `later`; a no-milestone `idea` is in `ideas`; a no-milestone `shipped` feature is only in `shipped.features`; a `shipped` feature inside an open milestone stays in that milestone's `features`.
  - rows: within a milestone a nice feature at position 0 sorts after a must feature at position 5; a cancelled ticket is not in `tickets` and not in `progress.total`; a must feature with only a cancelled ticket has `unbroken: true`; the same feature in `later` has `unbroken: false`.
  - loose tickets: a feature-less ticket with `milestone_id` of an open milestone is in that milestone's `looseTickets`; a feature-less ticket with no milestone appears nowhere in the result.
  - `canDragFeature({ stage: "shipped" })` is false, `"building"` true.
  - `featureDropPatch`: one assertion per row of the table above.
  - `nowSummary`: with two open milestones `milestone` is the earlier one and `progress` matches `milestoneProgress` for it; `inProgress` and `triage` count all tickets in those statuses, including a loose ticket with no milestone; with no open milestone, `milestone` and `progress` are null.
  - `isExpanded(null, "a", true)` is true; `isExpanded({ a: false }, "a", true)` is false; `isExpanded({ gone: false }, "a", true)` is true.
  - `featureAreaIds`: returns area ids only (not labels), each once, skipping a cancelled ticket's areas.
  - `textToDoc("")` equals `{ type: "doc", content: [{ type: "paragraph" }] }`; `textToDoc("a\n\n b ")` has exactly two paragraphs with texts `"a"` and `"b"`.
  - `checklistProgress([])` is null; three done of four gives `{ done: 3, total: 4 }`; one undone item gives `{ done: 0, total: 1 }`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL (missing exports).
- [ ] **Step 3: Implement.** Reuse `openMilestones`, `shippedMilestones`, `milestoneProgress`, `featureProgress`, `byPosition`. Update every existing `ProjectTab` use so `tsc` passes; the tab components themselves change in Tasks 5–6, so in this task map the old tab ids at the two call sites with the smallest edit that compiles.
- [ ] **Step 4: Run `npm test` and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 5: Commit** `Add plan outline, drop and summary helpers.`

---

### Task 4: Shared pieces — chips, hints, guide card

**Files:** Modify `src/components/projects/ui.tsx`. Create `src/components/projects/guide-card.tsx`, `src/components/projects/milestone-summary.tsx`. Modify `roadmap-tab.tsx` and `milestone-panel.tsx` imports only.

**Interfaces — Consumes:** `TONES`, `Tone`, `milestoneDateTone`, `GUIDE`, `PAGE_GUIDE`, `GuidePage`.

**Interfaces — Produces:**

```ts
// ui.tsx
export function ToneChip(props: { tone: Tone; children: ReactNode; solid?: boolean }): JSX.Element; // tint bg + text colour; solid = strong bg, white text
export function ToneDot(props: { tone: Tone; label: string }): JSX.Element;                         // 8px dot, aria-label = label
export function ProgressBar(props: { done: number; total: number; label: string }): JSX.Element | null; // green fill on grey, role="progressbar"; null when total is 0
export function Hint(props: { children: ReactNode }): JSX.Element;                                   // small grey text
// AddInput gains: hint?: string  → rendered below the input only while it has focus
// guide-card.tsx
export function useGuide(page: GuidePage): { open: boolean; toggle(): void };  // localStorage key `tiistai.guide.${page}`, value "closed"; open until closed
export function GuideButton(props: { open: boolean; onToggle(): void }): JSX.Element;   // "?" icon button, aria-label "Ohje", aria-expanded
export function GuideCard(props: { page: GuidePage; onClose(): void }): JSX.Element;    // title, body lines, legend of ToneDots, close button
// milestone-summary.tsx
export function MilestoneSummary(props: { milestone: Milestone; hideName?: boolean; inline?: boolean }): JSX.Element;
```

`MilestoneSummary` keeps its current content; `inline` puts it on one wrapping line for the outline header. The date takes `milestoneDateTone`; the `+N lisätty` and `ei tikettejä` texts take the amber tone; a `ProgressBar` for must sits beside the must count.

`useGuide` must not cause a hydration mismatch: render closed on the server and read `localStorage` in an effect (check the Next docs on client components first).

- [ ] **Step 1: Implement the components above.**
- [ ] **Step 2: Move `MilestoneSummary`** and point `roadmap-tab.tsx` and `milestone-panel.tsx` at the new file.
- [ ] **Step 3: Verify.** `npx tsc --noEmit`, eslint and `npm test` pass. In the browser, the Roadmap tab and milestone panel look as before apart from the coloured date and the progress bar.
- [ ] **Step 4: Commit** `Add tone chips, hints and guide card.`

---

### Task 5: Workspace — tabs, "Nyt" line, create options, new-ticket dialog

**Files:** Create `src/components/projects/new-ticket-dialog.tsx`. Modify `src/components/projects/project-workspace.tsx`, `feature-panel.tsx`, `milestone-panel.tsx`, `tickets-tab.tsx`, `src/app/projects/[key]/page.tsx`.

**Interfaces — Consumes:** `parseTab`, `defaultTab`, `nowSummary`, `TagKind`, `DEFAULT_AREAS`, `ToneChip`, `PHASE_TONE`, `milestoneDateTone`.

**Interfaces — Produces (changes to `ProjectContextValue`):**

```ts
createFeature(title: string, options?: { milestone_id?: string | null; stage?: "idea" | "shaped" }): Promise<Feature | null>;
createTag(name: string, options?: { color?: string; kind?: TagKind }): Promise<Tag | null>;
updateTag(id: string, patch: Partial<Pick<Tag, "name" | "color" | "kind">>): Promise<boolean>;
/** Inserts the DEFAULT_AREAS that the project does not already have by name. */
addDefaultAreas(): Promise<void>;
selectTab(tab: ProjectTab): void;
// createTicket's input gains: description?: RichText; tag_ids?: string[]  (tags are attached after the insert)
export type NewTicketPreset = { status?: TicketStatus; feature_id?: string | null; milestone_id?: string | null };
/** Opens the new-ticket dialog. The workspace renders the one dialog. */
newTicket(preset: NewTicketPreset): void;
```

Also create `src/components/projects/new-ticket-dialog.tsx`:
`export function NewTicketDialog(props: { preset: NewTicketPreset; onClose(): void }): JSX.Element`,
built on the existing `Dialog` from `ui.tsx`. Behaviour is the spec's "New ticket dialog" section: title autofocused, type, areas (a `TagPicker` of kind `area` once Task 8 lands; until then leave the row out), notes textarea saved through `textToDoc`, read-only context line from the preset, buttons `Peruuta`, `Luo ja uusi`, `Luo`, Enter in the title and Cmd/Ctrl+Enter anywhere submit, guidance from `TICKET_DIALOG_GUIDE` beside the fields. While a create is in flight the buttons are disabled so a double Enter cannot make two tickets. A failed create keeps the dialog open with its text.

- [ ] **Step 1: Tabs.** `TABS` becomes `[{ id: "plan", label: "Suunnitelma" }, { id: "tickets", label: "Tiketit" }]`. `page.tsx` uses `parseTab(tabParam) ?? defaultTab(project.phase)`. Until Task 6, the plan tab renders the existing `RoadmapTab`.
- [ ] **Step 2: "Nyt" line** in the project header, after the phase chip, wrapping below on narrow screens. Format: `Nyt: <name> · <date> · <countdown> · Must d/t · N työn alla · N triagessa`. Milestone part is a button that calls `openMilestone`; its date takes `milestoneDateTone`. The two counts are buttons that call `selectTab("tickets")`, coloured violet and amber; a zero count is not rendered. No open milestone: `Ei milestonea`. The phase chip becomes a `ToneChip` with `PHASE_TONE`.
- [ ] **Step 3: Create options.** `createFeature` passes `milestone_id` and `stage` through to the insert when given. `createTag` / `updateTag` carry `kind`; all current callers of `createTag(name, color)` are updated to the options form. `addDefaultAreas` inserts in one statement and merges into `tags`.
- [ ] **Step 3b: New ticket dialog.** Build `NewTicketDialog`, hold its preset in workspace state, render it after the panels so it sits on top, and replace the add-ticket `AddInput`s in `feature-panel.tsx`, `milestone-panel.tsx` and the kanban columns in `tickets-tab.tsx` with a `+ Tiketti` button calling `newTicket` (`{ feature_id }`, `{ milestone_id }`, `{ status }`).
- [ ] **Step 4: Verify.** Browser: `+ Tiketti` in a kanban column opens the dialog with the cursor in the title and "Sarake: Todo" at the top; Enter creates it in that column; `Luo ja uusi` twice from a feature panel makes two tickets under the feature with focus back in the title each time; Esc closes only the dialog, not the panel under it; an empty title does nothing. Also: tsc, eslint, tests pass; `/projects/TES?tab=roadmap` and `?tab=features` both open Suunnitelma; a live project opens on Tiketit; the "Nyt" counts match the Tiketit board; clicking the triage count switches tab.
- [ ] **Step 5: Commit** `Two project tabs, a Nyt status line and the new-ticket dialog.`

---

### Task 6: The outline

**Files:** Create `src/components/projects/plan-tab.tsx`. Delete `roadmap-tab.tsx`, `features-tab.tsx`. Modify `project-workspace.tsx` (render `PlanTab`).

**Interfaces — Consumes:** `planSections`, `PlanFeatureRow`, `featureDropPatch`, `canDragFeature`, `PlanDropTarget`, `isExpanded`, `featureAreaIds`, `MilestoneSummary`, `ToneChip`, `ToneDot`, `ProgressBar`, `AddInput` with `hint`, `GuideCard`, `useGuide`, `GUIDE`, `STATUS_TONE`, `STAGE_TONE`, and from context `createFeature`, `newTicket`, `createMilestone`, `updateFeature`, `updateTicket`, `openMilestone`, `openFeature`, `openTicket`, `notify`.

**Interfaces — Produces:** `export function PlanTab(): JSX.Element`.

Layout and behaviour are the spec's "Suunnitelma: the outline" section; follow its sketch. Decisions the spec leaves here:

- Section ids for drop targets and collapse state: the milestone id, `"later"`, `"ideas"`, `"shipped"`.
- Collapse state: one `localStorage` entry per project, key `tiistai.plan.${project.id}`, value `{ sections: Record<string, boolean>, features: Record<string, boolean> }`, read in an effect. Defaults through `isExpanded`: first open milestone, `later`, `ideas` → true; other milestones and `shipped` → false; a feature → true only when its stage is `building`.
- Drag: `DndContext` with the sensors the current roadmap uses. A feature row is draggable only when `canDragFeature`. Each section header and body is one droppable, so a collapsed section accepts drops. On drop: `featureDropPatch`; when `patch` is not null call `updateFeature`; when `redirected` call `notify("Työn alla olevaa featurea ei voi palauttaa ideaksi. Siirretty Myöhemmin-osioon.")`.
- Feature row: chevron button (`aria-expanded`), Must/Nice chip inside a milestone (Must `solid` violet, Nice outlined grey), title button that opens the panel, area chips from `featureAreaIds`, stage `ToneChip` (inside a milestone only for `building` and `shipped`; always in Myöhemmin), `ProgressBar` + `done/total`, or the amber `ei tikettejä` when `unbroken`.
- Ticket row: `ToneDot` for status, key, `TypeIcon`, title button that opens the panel, `ChecklistCount` (Task 8; until then render nothing), a compact status `<select>` (all of `ALL_STATUSES`) that calls `updateTicket`. Done tickets muted.
- Adding: a `+ Tiketti` button under an expanded feature calling `newTicket({ feature_id })` (not rendered when `inShippedMilestone`); `+ Lisää feature…` at the end of each milestone (`createFeature(title, { milestone_id })`) and of Myöhemmin (`{ stage: "shaped" }`), hint `GUIDE.feature.hint`; `Uusi idea…` under Ideat, hint `GUIDE.idea.hint`; `+ Milestone` form after the milestone sections, with `GUIDE.milestone.hint` as an always-visible `Hint`.
- Guide: `GuideButton` at the top right of the tab, `GuideCard page="plan"` above the first section.
- Julkaistu: the current shipped-milestone list, then shipped no-milestone features as plain rows that open the feature panel.

- [ ] **Step 1: Build `PlanTab`** and render it for the plan tab.
- [ ] **Step 2: Delete the two old tab files** and any imports of them.
- [ ] **Step 3: Verify.** tsc, eslint, tests pass. Browser, on throwaway project `TES`:
  - empty project: guide card open, `+ Milestone`, Ideat with its input, nothing else;
  - add an idea, drag it to Myöhemmin (becomes Muotoiltu), then onto a new milestone (shows Must, no stage chip), expand it, add two tickets, set one to Työn alla from the row: the feature shows Työn alla and the milestone header counts update;
  - drag that building feature onto Ideat: it lands in Myöhemmin with the toast;
  - mark a feature Julkaistu in its panel: its row has no drag handle;
  - collapse a milestone, reload: still collapsed; drop a feature on the collapsed header: it moves;
  - close the guide card, reload: still closed; the `?` button reopens it;
  - at 375 px width the outline reads without horizontal scrolling.
- [ ] **Step 4: Commit** `Replace Roadmap and Features with the Suunnitelma outline.`

---

### Task 7: Panels — breadcrumbs, description guidance, colours

**Files:** Create `src/components/projects/breadcrumb.tsx`. Modify `feature-panel.tsx`, `milestone-panel.tsx`, `ticket-panel.tsx`.

**Interfaces — Produces:**

```ts
export type Crumb = { label: string; onOpen?: () => void }; // last crumb has no onOpen
export function Breadcrumb(props: { crumbs: Crumb[] }): JSX.Element; // <nav aria-label="Sijainti">, "›" separators, neutral colours
```

- [ ] **Step 1: Breadcrumbs** as each panel's `header`:
  - milestone panel: `Milestone` (plus the existing "julkaistu …" suffix);
  - feature panel: `<milestone name | Myöhemmin> › Feature`. The milestone crumb closes the feature panel and opens the milestone panel; `Myöhemmin` is not a link;
  - ticket panel: `<milestone> › <feature title> › TII-42`, leaving out the levels the ticket lacks. A crumb opens that parent's panel and closes the ticket panel (and, for the milestone crumb, the feature panel).
- [ ] **Step 2: Description guidance.** While the description is empty (Tiptap doc with no text; plain string empty for milestones), show `GUIDE.<thing>.good` as a `Hint` above the editor. The feature panel's heading becomes `Kuvaus`.
- [ ] **Step 3: Colours.** Stage and status selects show a `ToneDot` of the current value beside them; ticket rows inside the feature and milestone panels show the status as a `ToneChip`.
- [ ] **Step 4: Verify.** tsc, eslint, tests pass. Browser: open a ticket from an expanded feature in a milestone; the crumbs read `v… › feature › TES-n`; clicking the feature crumb shows the feature panel alone; Esc closes it. A new ticket's panel shows the guidance; typing one word in the description hides it.
- [ ] **Step 5: Commit** `Panels show where they are and what good looks like.`

---

### Task 8: Areas, checklists and colour on tickets

**Files:** Create `checklist.tsx`. Modify `tag-picker.tsx`, `ticket-panel.tsx`, `ticket-card.tsx`, `tickets-tab.tsx`, `plan-tab.tsx`, `milestone-panel.tsx`, `project-settings.tsx`, `src/components/front-page/ticket-card.tsx`, `src/lib/projects.ts` (drop `PRIORITIES[].color`).

**Interfaces — Consumes:** `tagsOfKind`, `TagKind`, `TAG_PALETTE`, `createTag` / `updateTag` with `kind`, `addDefaultAreas`, `STATUS_TONE`, `PRIORITY_TONE`, `STATUS_MEANING`.

**Interfaces — Produces:**

```ts
// tag-picker.tsx: TagPicker gains  kind: TagKind
//   lists and creates only that kind; onChange still receives the ticket's full tag id list
// ticket-card.tsx
export function AreaChip(props: { name: string; color: string }): JSX.Element; // tinted background in the area's colour, dark text
// TagChip keeps its look (white chip, coloured dot) and is used for labels only
// checklist.tsx
export function Checklist(props: { items: ChecklistItem[]; readOnly?: boolean; onChange(items: ChecklistItem[]): void }): JSX.Element; // moved unchanged from milestone-panel.tsx
/** Check icon + "3/4"; green tone when all done; renders nothing for an empty list. aria-label "Tehtävät 3/4". */
export function ChecklistCount(props: { items: ChecklistItem[] }): JSX.Element | null;
```

- [ ] **Step 1: Picker.** `TagPicker` filters by `kind`, creates with that kind, offers `TAG_PALETTE` colours, and its edit row gains a switch "Alue / Tagi" that calls `updateTag(id, { kind })`. Confirm text for deleting an area says "alue".
- [ ] **Step 2: Ticket panel and dialog.** Add the `Alue` row to `NewTicketDialog` (a `TagPicker` of kind `area`, passed to `createTicket` as `tag_ids`). In the ticket panel, a row `Alue` above `Tagit`, each a `TagPicker` of its kind. Both write through `setTicketTags` with the union of the other kind's selected ids and this picker's.
- [ ] **Step 3: Cards and list.** `TicketCard` shows `AreaChip`s first, then label `TagChip`s; priority colour from `PRIORITY_TONE`. Kanban column headers get a `ToneDot` with `STATUS_TONE` and a `title` of `STATUS_MEANING`; the list view's status cell is a `ToneChip`.
- [ ] **Step 4: Filters.** Two chip rows: `Alueet` (areas, `AreaChip`) above `Tagit` (labels), both toggling `filters.tagIds`. A row with no tags of its kind is not rendered. Add `GuideButton` + `GuideCard page="tickets"` to the tab; the card lists the statuses with `STATUS_MEANING`.
- [ ] **Step 5: Settings.** When the project has no tags of kind `area`, project settings shows a line "Projektilla ei ole alueita." and a button `Lisää oletusalueet` that calls `addDefaultAreas`.
- [ ] **Step 6: Remove `color` from `PRIORITIES`** and fix remaining readers with `PRIORITY_TONE`.
- [ ] **Step 6b: Ticket checklist.** Move `Checklist` from `milestone-panel.tsx` to `checklist.tsx` and import it back. In the ticket panel add a section `Tehtävät` between the field rows and `Kuvaus`, saving with `updateTicket(id, { checklist })`. Render `ChecklistCount` on `TicketCard`, in the list view row, on the outline ticket row (`plan-tab.tsx`) and on Etusivu's `src/components/front-page/ticket-card.tsx` (add `checklist` to `FRONT_TICKET_FIELDS` and its row type; do not change anything else on Etusivu).
- [ ] **Step 7: Verify.** tsc, eslint, tests pass. Browser on `TES`: settings adds the four areas; give a ticket Frontend + Backend: both chips show on its card and on its feature row in the outline; filter by Frontend; in the picker switch a label to an area while it is selected in the filter: it moves to the Alueet row, stays selected, the ticket keeps it. A ticket with no todos shows no count on its card; add four todos and tick three: the card, list row and outline row show `3/4`; tick the fourth: `4/4` in green; the ticket's status has not changed.
- [ ] **Step 8: Commit** `Ticket areas, checklists and status colours.`

---

### Task 9: Overview, create dialog, quick add

**Files:** Modify `src/components/projects/projects-overview.tsx`, `src/components/quick-add.tsx`.

**Interfaces — Consumes:** `DEFAULT_AREAS`, `GUIDE`, `PHASE_TONE`, `ToneChip`, `ProgressBar`, `milestoneDateTone`, `Hint`, `GuideButton`, `GuideCard`, `useGuide`.

- [ ] **Step 1: Overview.** Phase as a `ToneChip`; the next milestone's date takes `milestoneDateTone`; a `ProgressBar` beside the must count; open-bug count red and triage count amber when above zero. `GuideButton` in the page header, `GuideCard page="overview"` above the list.
- [ ] **Step 2: Create project dialog.** `GUIDE.project.hint` as a `Hint` under the name field (the key field's own label stays). After the project insert succeeds, insert `DEFAULT_AREAS` as `project_tags` rows with `kind: "area"`; if that insert fails, keep the project and show the error (areas can be added from settings).
- [ ] **Step 3: Quick add.** With a project target selected, show `GUIDE.ticket.hint` under the title field and `PAGE_GUIDE.quickAdd.body[0]` under the target switch.
- [ ] **Step 4: Verify.** tsc, eslint, tests pass. Browser: create project `TES2`: it has the four areas; overview colours match the project page; quick add to a project shows both lines and still creates a triage ticket.
- [ ] **Step 5: Commit** `Guidance and colour on the overview, create dialog and quick add.`

---

### Task 10: Whole-flow check and cleanup

- [ ] **Step 1: Search for stray colours.** `grep -rnE "#(c62f3a|b45309|e5484d|f59e0b|92400e)" src/components/projects` returns nothing outside comments; any hit moves to `TONES`.
- [ ] **Step 2: Search for dead references.** `grep -rnE "roadmap-tab|features-tab|RoadmapTab|FeaturesTab|\"roadmap\"|\"features\"" src` returns only `parseTab` and its test.
- [ ] **Step 3: Walk the spec's four changes in the browser** on `TES` at desktop and 375 px width: outline, guide cards on overview / Suunnitelma / Tiketit, hints at every create input (focus-only on repeated ones), areas, colours consistent between outline, kanban, panels and overview. Check Etusivu still shows a planned ticket as before.
- [ ] **Step 4: Delete `TES` and `TES2`.** `npx tsc --noEmit`, eslint, `npm test`, `npm run build` pass.
- [ ] **Step 5: Commit** any fixes as `Tidy plan outline.`
