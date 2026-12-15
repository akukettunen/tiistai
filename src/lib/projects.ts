// Shared types and helpers for Projektit (projects, features, tickets, tags).
// Isomorphic: safe to import from client components and server code.
//
// Source of truth: supabase/migrations/20261211120000_create_projects_core.sql
// - tickets.number, the default status, completed_at and planned_week are set
//   by database triggers; never compute them in app code
// - a feature moves to "building" in the database when one of its tickets
//   goes in progress
// Milestones: supabase/migrations/20261212100000_add_milestones.sql
// - a feature's stage follows milestone assignment (planned <-> shaped)
// - a ticket under a feature takes the feature's milestone; only a loose
//   ticket carries milestone_id (see effectiveMilestoneId)
// - milestone_added_at and started_at are set by triggers
// - shipping goes through the ship_milestone function

import type { ClaudeInputKind, ClaudeModel, ClaudeRequest, ClaudeState } from "./claude";

export type ProjectPhase = "idea" | "building" | "live" | "on_hold";
export type FeatureStage = "idea" | "shaped" | "planned" | "building" | "shipped";
export type FeatureScope = "must" | "nice";
export type TicketStatus =
  | "triage"
  | "backlog"
  | "todo"
  | "in_progress"
  | "in_review"
  | "done"
  | "cancelled";
export type TicketType = "feature" | "bug" | "chore";
export type TicketPriority = "low" | "medium" | "high" | "urgent";

/** Tiptap document, the same shape as docs.content. */
export type RichText = { type: string; content?: unknown[] };

export type Project = {
  id: string;
  owner_id: string;
  name: string;
  key: string;
  color: string;
  /** Small PNG or WebP data URL (see isValidLogo), or null for the colour dot. */
  logo: string | null;
  description: string;
  /** The free-form planning page (the Muistio tab). */
  notes: RichText;
  repo_url: string;
  phase: ProjectPhase;
  release_checklist: string[];
  /** Claude runner settings; read through parseRunnerSettings. */
  runner: unknown;
  next_ticket_number: number;
  position: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Feature = {
  id: string;
  owner_id: string;
  project_id: string;
  title: string;
  description: RichText;
  stage: FeatureStage;
  scope: FeatureScope;
  /** null = "Myöhemmin". */
  milestone_id: string | null;
  /** Areas set on the feature itself (ids of area tags); its tickets' areas are added when shown. */
  area_ids: string[];
  position: number;
  created_at: string;
  updated_at: string;
};

export type ChecklistItem = { text: string; done: boolean };

export type Milestone = {
  id: string;
  owner_id: string;
  project_id: string;
  name: string;
  description: string;
  /** YYYY-MM-DD. */
  target_date: string | null;
  started_at: string | null;
  shipped_at: string | null;
  checklist: ChecklistItem[];
  created_at: string;
  updated_at: string;
};

/** An area says which part of the product a ticket touches; a label is a free-form tag. */
export type TagKind = "label" | "area";

export type Tag = {
  id: string;
  owner_id: string;
  project_id: string;
  name: string;
  color: string;
  kind: TagKind;
  created_at: string;
  updated_at: string;
};

export type Ticket = {
  id: string;
  owner_id: string;
  project_id: string;
  number: number;
  title: string;
  description: RichText;
  status: TicketStatus;
  type: TicketType;
  priority: TicketPriority;
  feature_id: string | null;
  /** Only for a ticket without a feature; see effectiveMilestoneId. */
  milestone_id: string | null;
  /** When the ticket came under its current milestone. Set by the database. */
  milestone_added_at: string | null;
  branch: string;
  pr_url: string;
  planned_week: string | null;
  planned_day: string | null;
  completed_at: string | null;
  /** Optional todos. They do not affect status or progress. */
  checklist: ChecklistItem[];
  position: number;
  created_at: string;
  updated_at: string;
  /** Claude runner fields; the app changes them only through request_claude (see src/lib/claude.ts). */
  claude_state: ClaudeState | null;
  claude_input_kind: ClaudeInputKind | null;
  claude_request: ClaudeRequest | null;
  claude_model: ClaudeModel | null;
  claude_cost_cap: number | null;
  claude_paused_until: string | null;
  claude_error: string;
  preview_port: number | null;
  /** Running previews of a multi-repo ticket: repo name → port ("" for a single repo). */
  preview_ports: Record<string, number>;
  preview_requested_at: string | null;
  /** From ticket_tags; not a column. */
  tag_ids: string[];
};

// ---------------------------------------------------------------------------
// Enums with Finnish labels
// ---------------------------------------------------------------------------

export const PHASES: { id: ProjectPhase; label: string }[] = [
  { id: "idea", label: "Idea" },
  { id: "building", label: "Rakenteilla" },
  { id: "live", label: "Live" },
  { id: "on_hold", label: "Tauolla" },
];

export const FEATURE_STAGES: { id: FeatureStage; label: string }[] = [
  { id: "idea", label: "Idea" },
  { id: "shaped", label: "Muotoiltu" },
  { id: "planned", label: "Suunniteltu" },
  { id: "building", label: "Työn alla" },
  { id: "shipped", label: "Julkaistu" },
];

/** Kanban columns, in order. Cancelled tickets are not on the board. */
export const BOARD_STATUSES: { id: TicketStatus; label: string }[] = [
  { id: "triage", label: "Triage" },
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "Työn alla" },
  { id: "in_review", label: "Katselmoinnissa" },
  { id: "done", label: "Valmis" },
];

export const ALL_STATUSES: { id: TicketStatus; label: string }[] = [
  ...BOARD_STATUSES,
  { id: "cancelled", label: "Peruttu" },
];

export const TICKET_TYPES: { id: TicketType; label: string }[] = [
  { id: "feature", label: "Feature" },
  { id: "bug", label: "Bugi" },
  { id: "chore", label: "Chore" },
];

export const PRIORITIES: { id: TicketPriority; label: string }[] = [
  { id: "low", label: "Matala" },
  { id: "medium", label: "Normaali" },
  { id: "high", label: "Korkea" },
  { id: "urgent", label: "Kiireellinen" },
];

export function labelOf<T extends string>(list: { id: T; label: string }[], id: T): string {
  return list.find((entry) => entry.id === id)?.label ?? id;
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export function normalizeProjectKey(input: string): string {
  return input.trim().toUpperCase();
}

export function isValidProjectKey(key: string): boolean {
  return /^[A-Z]{2,5}$/.test(key);
}

/** First three A–Z letters of the name, uppercased; "" when there are fewer than two. */
export function suggestProjectKey(name: string): string {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  return letters.length >= 2 ? letters : "";
}

export function ticketKey(project: Pick<Project, "key">, ticket: Pick<Ticket, "number">): string {
  return `${project.key}-${ticket.number}`;
}

export function parseTicketKey(value: string): { key: string; number: number } | null {
  const match = /^([A-Za-z]{2,5})-([1-9]\d*)$/.exec(value.trim());
  if (!match) return null;
  return { key: match[1].toUpperCase(), number: Number(match[2]) };
}

// ---------------------------------------------------------------------------
// Logos
// ---------------------------------------------------------------------------

/** Logos are resized to this many pixels square in the browser before saving. */
export const LOGO_SIZE = 128;
/** Upper bound on the stored data URL; matches the database check. */
export const LOGO_MAX_CHARS = 200_000;

/**
 * A logo is a PNG or WebP data URL produced by the browser's canvas. Nothing
 * else is stored, so an uploaded SVG or remote URL never reaches an <img>.
 */
export function isValidLogo(value: string): boolean {
  return value.length <= LOGO_MAX_CHARS && /^data:image\/(png|webp);base64,/.test(value);
}

/** Source rectangle for a centred square crop of a width × height image. */
export function cropSquare(width: number, height: number): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height);
  return { sx: (width - size) / 2, sy: (height - size) / 2, size };
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

/** The milestone a ticket counts toward: its feature's, or its own when it has no feature. */
export function effectiveMilestoneId(
  ticket: Pick<Ticket, "feature_id" | "milestone_id">,
  features: Pick<Feature, "id" | "milestone_id">[],
): string | null {
  if (ticket.feature_id === null) return ticket.milestone_id;
  return features.find((feature) => feature.id === ticket.feature_id)?.milestone_id ?? null;
}

/** A shipped milestone takes nothing new, so neither does a feature that sits in one. */
export function inShippedMilestone(
  feature: Pick<Feature, "milestone_id">,
  milestones: Pick<Milestone, "id" | "shipped_at">[],
): boolean {
  if (feature.milestone_id === null) return false;
  return milestones.some((m) => m.id === feature.milestone_id && m.shipped_at !== null);
}

/** Open milestones in roadmap order: by target date, undated last, then oldest first. */
export function openMilestones(milestones: Milestone[]): Milestone[] {
  return milestones
    .filter((milestone) => milestone.shipped_at === null)
    .sort((a, b) => {
      if (a.target_date !== b.target_date) {
        if (a.target_date === null) return 1;
        if (b.target_date === null) return -1;
        return a.target_date < b.target_date ? -1 : 1;
      }
      return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
    });
}

/** Shipped milestones, newest first. */
export function shippedMilestones(milestones: Milestone[]): Milestone[] {
  return milestones
    .filter((milestone) => milestone.shipped_at !== null)
    .sort((a, b) => (a.shipped_at! < b.shipped_at! ? 1 : a.shipped_at! > b.shipped_at! ? -1 : 0));
}

export function nextMilestone(milestones: Milestone[]): Milestone | null {
  return openMilestones(milestones)[0] ?? null;
}

export type Countdown =
  | { kind: "none" }
  | { kind: "left"; days: number }
  | { kind: "today" }
  | { kind: "overdue"; days: number };

/** Days to the target date. `today` is YYYY-MM-DD. Shipped or undated milestones have none. */
export function countdown(milestone: Pick<Milestone, "target_date" | "shipped_at">, today: string): Countdown {
  if (milestone.shipped_at !== null || milestone.target_date === null) return { kind: "none" };
  const days = Math.round((Date.parse(milestone.target_date) - Date.parse(today)) / 86_400_000);
  if (days > 0) return { kind: "left", days };
  if (days === 0) return { kind: "today" };
  return { kind: "overdue", days: -days };
}

export function countdownLabel(value: Countdown): string {
  if (value.kind === "left") return `${value.days} pv jäljellä`;
  if (value.kind === "today") return "tänään";
  if (value.kind === "overdue") return `myöhässä ${value.days} pv`;
  return "";
}

export type MilestoneProgress<F = Feature> = {
  must: { done: number; total: number };
  nice: { done: number; total: number };
  /** Tickets that came under the milestone after it started; 0 when not started. */
  added: number;
  /** Must features with no live tickets yet: scope nobody has broken down. */
  unbrokenMust: F[];
  checklist: { done: number; total: number };
  /** Must and nice tickets not yet done. */
  openTickets: number;
};

/**
 * Where a milestone stands. Tickets count by effective milestone; cancelled
 * tickets are left out; a ticket under a nice feature is nice, everything else
 * (must features, loose tickets) is must.
 */
export function milestoneProgress<F extends Pick<Feature, "id" | "milestone_id" | "scope" | "stage">>(
  milestone: Pick<Milestone, "id" | "started_at" | "checklist">,
  features: F[],
  tickets: Pick<Ticket, "status" | "feature_id" | "milestone_id" | "milestone_added_at">[],
): MilestoneProgress<F> {
  const own = features.filter((feature) => feature.milestone_id === milestone.id);
  const scopeOf = new Map(own.map((feature) => [feature.id, feature.scope]));
  const must = { done: 0, total: 0 };
  const nice = { done: 0, total: 0 };
  const withTickets = new Set<string>();
  let added = 0;

  for (const ticket of tickets) {
    if (ticket.status === "cancelled") continue;
    if (effectiveMilestoneId(ticket, features) !== milestone.id) continue;
    if (ticket.feature_id !== null) withTickets.add(ticket.feature_id);
    const bucket = ticket.feature_id !== null && scopeOf.get(ticket.feature_id) === "nice" ? nice : must;
    bucket.total += 1;
    if (ticket.status === "done") bucket.done += 1;
    if (
      milestone.started_at !== null &&
      ticket.milestone_added_at !== null &&
      Date.parse(ticket.milestone_added_at) > Date.parse(milestone.started_at)
    ) {
      added += 1;
    }
  }

  return {
    must,
    nice,
    added,
    unbrokenMust: own.filter(
      (feature) => feature.scope === "must" && feature.stage !== "shipped" && !withTickets.has(feature.id),
    ),
    checklist: {
      done: milestone.checklist.filter((item) => item.done).length,
      total: milestone.checklist.length,
    },
    openTickets: must.total - must.done + (nice.total - nice.done),
  };
}

/**
 * Whether shipping the milestone keeps this feature in it. The same rule as
 * the ship_milestone database function: already shipped, or at least one done
 * ticket and none outside done/cancelled.
 */
export function isFeatureFinished(feature: Pick<Feature, "id" | "stage">, tickets: Ticket[]): boolean {
  if (feature.stage === "shipped") return true;
  const own = tickets.filter((ticket) => ticket.feature_id === feature.id);
  return (
    own.some((ticket) => ticket.status === "done") &&
    own.every((ticket) => ticket.status === "done" || ticket.status === "cancelled")
  );
}

/** "2027-01-15" -> "15.1." */
export function shortDateFi(date: string): string {
  const [, month, day] = date.split("-");
  return `${Number(day)}.${Number(month)}.`;
}

/** Database errors the user can cause, in Finnish; anything else passes through. */
export function errorText(message: string): string {
  if (message.includes("milestone is shipped")) return "Milestone on jo julkaistu.";
  return message;
}

export function templateToChecklist(template: string[]): ChecklistItem[] {
  return template.map((text) => ({ text, done: false }));
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type ProjectTab = "plan" | "tickets" | "notes";

/** The tab a `?tab=` value names. Old roadmap and features links open the plan. */
export function parseTab(value: string | undefined): ProjectTab | null {
  if (value === "plan" || value === "roadmap" || value === "features") return "plan";
  return value === "tickets" || value === "notes" ? value : null;
}

/** Tab a project opens on: live handles incoming tickets, everything else is planned. */
export function defaultTab(phase: ProjectPhase): ProjectTab {
  return phase === "live" ? "tickets" : "plan";
}

// ---------------------------------------------------------------------------
// The plan outline: milestone → feature → ticket
// ---------------------------------------------------------------------------

export type PlanFeatureRow = {
  feature: Feature;
  /** Not cancelled, in board order. */
  tickets: Ticket[];
  progress: { done: number; total: number };
  /** Must feature in an open milestone with no live tickets: scope nobody has broken down. */
  unbroken: boolean;
};

export type PlanSections = {
  /** Open milestones in roadmap order. Features must first, then by position. */
  milestones: {
    milestone: Milestone;
    progress: MilestoneProgress;
    features: PlanFeatureRow[];
    /** Tickets tied to the milestone without a feature. */
    looseTickets: Ticket[];
  }[];
  /** No milestone, and past the idea stage. */
  later: PlanFeatureRow[];
  /** No milestone, still an idea. */
  ideas: PlanFeatureRow[];
  /** History: shipped milestones newest first, and shipped features with no milestone. */
  shipped: { milestones: Milestone[]; features: Feature[] };
};

function byScopeThenPosition(a: Feature, b: Feature): number {
  if (a.scope !== b.scope) return a.scope === "must" ? -1 : 1;
  return a.position - b.position;
}

/** Everything the plan outline shows, grouped the way it shows it. */
export function planSections(milestones: Milestone[], features: Feature[], tickets: Ticket[]): PlanSections {
  const live = tickets.filter((ticket) => ticket.status !== "cancelled");

  function row(feature: Feature, unbrokenMust: Set<string>): PlanFeatureRow {
    const own = live.filter((ticket) => ticket.feature_id === feature.id).sort(byPosition);
    return {
      feature,
      tickets: own,
      progress: { done: own.filter((ticket) => ticket.status === "done").length, total: own.length },
      unbroken: unbrokenMust.has(feature.id),
    };
  }

  const none = new Set<string>();
  const loose = features.filter((feature) => feature.milestone_id === null).sort(byScopeThenPosition);

  return {
    milestones: openMilestones(milestones).map((milestone) => {
      const progress = milestoneProgress(milestone, features, tickets);
      const unbroken = new Set(progress.unbrokenMust.map((feature) => feature.id));
      return {
        milestone,
        progress,
        features: features
          .filter((feature) => feature.milestone_id === milestone.id)
          .sort(byScopeThenPosition)
          .map((feature) => row(feature, unbroken)),
        looseTickets: live
          .filter((ticket) => ticket.feature_id === null && ticket.milestone_id === milestone.id)
          .sort(byPosition),
      };
    }),
    later: loose
      .filter((feature) => feature.stage !== "idea" && feature.stage !== "shipped")
      .map((feature) => row(feature, none)),
    ideas: loose.filter((feature) => feature.stage === "idea").map((feature) => row(feature, none)),
    shipped: {
      milestones: shippedMilestones(milestones),
      features: loose.filter((feature) => feature.stage === "shipped"),
    },
  };
}

export type PlanDropTarget = { kind: "milestone"; id: string } | { kind: "later" } | { kind: "ideas" };

/** Shipped features are history: their milestone is changed from the feature panel, not by dragging. */
export function canDragFeature(feature: Pick<Feature, "stage">): boolean {
  return feature.stage !== "shipped";
}

/**
 * What dropping a feature on a plan section changes. `patch` is null when
 * there is nothing to do. The database does the rest: assigning a milestone
 * moves idea/shaped to planned, removing it moves planned back to shaped.
 * `redirected` means the drop was on Ideat but the feature is being built,
 * so it goes to Myöhemmin instead.
 */
export function featureDropPatch(
  feature: Pick<Feature, "milestone_id" | "stage">,
  target: PlanDropTarget,
): { patch: Partial<Pick<Feature, "milestone_id" | "stage">> | null; redirected: boolean } {
  if (target.kind === "milestone") {
    return {
      patch: feature.milestone_id === target.id ? null : { milestone_id: target.id },
      redirected: false,
    };
  }
  const toLater = target.kind === "later" || feature.stage === "building";
  if (toLater) {
    const redirected = target.kind === "ideas";
    if (feature.milestone_id !== null) {
      // The database only rewrites "planned"; an idea would otherwise land in Ideat.
      const patch = feature.stage === "idea" ? { milestone_id: null, stage: "shaped" as const } : { milestone_id: null };
      return { patch, redirected };
    }
    return { patch: feature.stage === "idea" ? { stage: "shaped" } : null, redirected };
  }
  if (feature.milestone_id === null && feature.stage === "idea") return { patch: null, redirected: false };
  return { patch: { milestone_id: null, stage: "idea" }, redirected: false };
}

export type NowSummary = {
  /** The next open milestone. */
  milestone: Milestone | null;
  progress: MilestoneProgress | null;
  inProgress: number;
  triage: number;
};

/** The project's state in one line: the next milestone and the work in flight. */
export function nowSummary(milestones: Milestone[], features: Feature[], tickets: Ticket[]): NowSummary {
  const milestone = nextMilestone(milestones);
  return {
    milestone,
    progress: milestone ? milestoneProgress(milestone, features, tickets) : null,
    inProgress: tickets.filter((ticket) => ticket.status === "in_progress").length,
    triage: tickets.filter((ticket) => ticket.status === "triage").length,
  };
}

/** A remembered open/closed toggle for `id`, or `fallback` when there is none. */
export function isExpanded(
  saved: Record<string, boolean> | null | undefined,
  id: string,
  fallback: boolean,
): boolean {
  return saved && typeof saved[id] === "boolean" ? saved[id] : fallback;
}

// ---------------------------------------------------------------------------
// Areas, checklists, plain-text descriptions
// ---------------------------------------------------------------------------

export function tagsOfKind(tags: Tag[], kind: TagKind): Tag[] {
  return tags.filter((tag) => tag.kind === kind);
}

/**
 * The areas a feature touches: those set on it plus those of its live tickets,
 * each once, in `tags` order. Ids that no longer name an area are ignored.
 */
export function featureAreaIds(feature: Pick<Feature, "id" | "area_ids">, tickets: Ticket[], tags: Tag[]): string[] {
  const used = new Set<string>(feature.area_ids ?? []);
  for (const ticket of tickets) {
    if (ticket.feature_id !== feature.id || ticket.status === "cancelled") continue;
    for (const id of ticket.tag_ids) used.add(id);
  }
  return tagsOfKind(tags, "area")
    .filter((tag) => used.has(tag.id))
    .map((tag) => tag.id);
}

/** Checked todos out of all; null for an empty list, so callers show nothing. */
export function checklistProgress(items: ChecklistItem[]): { done: number; total: number } | null {
  const list = checklistItems(items);
  if (list.length === 0) return null;
  return { done: list.filter((item) => item.done).length, total: list.length };
}

/** A stored checklist as a list of todos; a missing value or a malformed entry is dropped, never thrown on. */
export function checklistItems(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ChecklistItem =>
      typeof item === "object" && item !== null && typeof item.text === "string" && typeof item.done === "boolean",
  );
}

/**
 * The features a ticket can be moved to, grouped the way the outline shows
 * them: each open milestone (the ticket's own first), then Myöhemmin, then
 * Ideat. A feature in a shipped milestone takes no new tickets, so it is
 * listed only when it is the ticket's current feature.
 */
export function featureOptionGroups(
  features: Feature[],
  milestones: Milestone[],
  currentFeatureId: string | null,
  preferredMilestoneId: string | null,
): { key: string; label: string; features: Feature[] }[] {
  const open = openMilestones(milestones);
  const ordered = [
    ...open.filter((m) => m.id === preferredMilestoneId),
    ...open.filter((m) => m.id !== preferredMilestoneId),
  ];
  const groups = ordered.map((m) => ({
    key: m.id,
    label: m.name,
    features: features.filter((f) => f.milestone_id === m.id),
  }));
  const current = features.find((f) => f.id === currentFeatureId);
  const shipped = current ? milestones.find((m) => m.id === current.milestone_id && m.shipped_at !== null) : undefined;
  if (current && shipped) groups.unshift({ key: shipped.id, label: `${shipped.name} (julkaistu)`, features: [current] });
  const loose = features.filter((f) => f.milestone_id === null);
  groups.push({ key: "later", label: "Myöhemmin", features: loose.filter((f) => f.stage !== "idea") });
  groups.push({ key: "ideas", label: "Ideat", features: loose.filter((f) => f.stage === "idea") });
  return groups.filter((group) => group.features.length > 0);
}

/** The ids that still name a tag of this kind: a deleted or re-kinded tag drops out. */
export function liveTagIds(ids: string[], tags: Tag[], kind: TagKind): string[] {
  return ids.filter((id) => tags.some((tag) => tag.id === id && tag.kind === kind));
}

/** Whether a Tiptap document has no text anywhere in it. */
export function isEmptyDoc(doc: RichText): boolean {
  function hasText(node: unknown): boolean {
    if (typeof node !== "object" || node === null) return false;
    const { text, content } = node as { text?: unknown; content?: unknown };
    if (typeof text === "string" && text.trim() !== "") return true;
    return Array.isArray(content) && content.some(hasText);
  }
  return !hasText(doc);
}

/**
 * Titles from a pasted list, one per line: list markers and checkboxes are
 * stripped, repeats and titles that already exist (in any case) are dropped.
 */
export function titlesFromList(text: string, existing: string[] = []): string[] {
  const seen = new Set(existing.map((title) => title.trim().toLowerCase()));
  const titles: string[] = [];
  for (const line of text.split("\n")) {
    const title = line
      .trim()
      .replace(/^(?:[-*•–]|\d+[.)])(?:\s+|$)/, "")
      .replace(/^\[[ xX]?\]\s*/, "")
      .trim()
      .slice(0, 240);
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
  }
  return titles;
}

/** Plain text as a Tiptap document, one paragraph per non-empty line. */
export function textToDoc(text: string): RichText {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return { type: "doc", content: [{ type: "paragraph" }] };
  return {
    type: "doc",
    content: lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
  };
}

export type TicketFilters = {
  /** A ticket must carry every selected tag. */
  tagIds: string[];
  type: TicketType | null;
  priority: TicketPriority | null;
  /** A feature id, "none" for tickets without a feature, or null for any. */
  featureId: string | "none" | null;
  /** A milestone id, "none" for tickets under no milestone, or null for any. */
  milestoneId: string | "none" | null;
  text: string;
};

export const EMPTY_FILTERS: TicketFilters = {
  tagIds: [],
  type: null,
  priority: null,
  featureId: null,
  milestoneId: null,
  text: "",
};

export function hasFilters(filters: TicketFilters): boolean {
  return (
    filters.tagIds.length > 0 ||
    filters.type !== null ||
    filters.priority !== null ||
    filters.featureId !== null ||
    filters.milestoneId !== null ||
    filters.text.trim() !== ""
  );
}

/** `features` is needed only for the milestone filter, which goes by effective milestone. */
export function filterTickets(tickets: Ticket[], filters: TicketFilters, features: Feature[] = []): Ticket[] {
  const text = filters.text.trim().toLowerCase();
  return tickets.filter((ticket) => {
    if (filters.type && ticket.type !== filters.type) return false;
    if (filters.priority && ticket.priority !== filters.priority) return false;
    if (filters.featureId === "none" && ticket.feature_id !== null) return false;
    if (filters.featureId && filters.featureId !== "none" && ticket.feature_id !== filters.featureId) {
      return false;
    }
    if (filters.milestoneId) {
      const effective = effectiveMilestoneId(ticket, features);
      if (filters.milestoneId === "none" ? effective !== null : effective !== filters.milestoneId) return false;
    }
    if (!filters.tagIds.every((id) => ticket.tag_ids.includes(id))) return false;
    if (text && !ticket.title.toLowerCase().includes(text)) return false;
    return true;
  });
}

export function byPosition(a: Pick<Ticket, "position" | "number">, b: Pick<Ticket, "position" | "number">) {
  return a.position - b.position || a.number - b.number;
}

export function ticketsByStatus(tickets: Ticket[]): Record<TicketStatus, Ticket[]> {
  const grouped: Record<TicketStatus, Ticket[]> = {
    triage: [],
    backlog: [],
    todo: [],
    in_progress: [],
    in_review: [],
    done: [],
    cancelled: [],
  };
  for (const ticket of tickets) grouped[ticket.status].push(ticket);
  for (const list of Object.values(grouped)) list.sort(byPosition);
  return grouped;
}

export function nextPosition(rows: { position: number }[]): number {
  return rows.length === 0 ? 0 : Math.max(...rows.map((row) => row.position)) + 1;
}

/** Done over total for a feature's tickets; cancelled tickets are left out. */
export function featureProgress(featureId: string, tickets: Ticket[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const ticket of tickets) {
    if (ticket.feature_id !== featureId || ticket.status === "cancelled") continue;
    total += 1;
    if (ticket.status === "done") done += 1;
  }
  return { done, total };
}

/**
 * True when a feature's tickets are all closed with at least one done, and the
 * feature is not shipped yet: the moment to offer marking it shipped.
 */
export function shouldOfferShip(feature: Pick<Feature, "id" | "stage">, tickets: Ticket[]): boolean {
  if (feature.stage === "shipped") return false;
  const own = tickets.filter((ticket) => ticket.feature_id === feature.id);
  const open = own.some((ticket) => ticket.status !== "done" && ticket.status !== "cancelled");
  return !open && own.some((ticket) => ticket.status === "done");
}

// ---------------------------------------------------------------------------
// Optimistic updates
// ---------------------------------------------------------------------------

/**
 * Applies a saved ticket row to local state. Only fields the database owns are
 * taken: a response can belong to an older request than the latest local edit,
 * so copying the whole row would undo newer edits.
 */
export function mergeSaved(
  local: Ticket,
  saved: Pick<Ticket, "completed_at" | "planned_week" | "updated_at" | "milestone_added_at">,
): Ticket {
  return {
    ...local,
    milestone_added_at: saved.milestone_added_at,
    completed_at: saved.completed_at,
    planned_week: saved.planned_week,
    updated_at: saved.updated_at,
  };
}

/** Undoes a failed patch: restores only the patched keys, keeping other edits made since. */
export function revertPatch<T extends object>(current: T, previous: T, patch: Partial<T>): T {
  const next = { ...current };
  for (const key of Object.keys(patch) as (keyof T)[]) next[key] = previous[key];
  return next;
}

/**
 * Whether the database moved the ticket's feature to "building" for this save.
 * Its trigger fires only when status or feature_id is written.
 */
export function mirrorsBuilding(
  patch: object,
  saved: Pick<Ticket, "status" | "feature_id">,
): boolean {
  const touched = "status" in patch || "feature_id" in patch;
  return touched && saved.status === "in_progress" && saved.feature_id !== null;
}

/** Puts a removed row back after a failed delete, keeping rows added since. */
export function restoreRow<T extends { id: string }>(rows: T[], row: T): T[] {
  return rows.some((existing) => existing.id === row.id) ? rows : [...rows, row];
}

/** The Done column shows tickets completed within this many days. */
export const DONE_COLUMN_DAYS = 14;

/** `today` is YYYY-MM-DD; compares calendar dates in UTC, which is close enough for a cut-off. */
export function isRecentlyDone(ticket: Pick<Ticket, "completed_at">, today: string): boolean {
  if (!ticket.completed_at) return false;
  const completed = Date.parse(ticket.completed_at.slice(0, 10));
  const now = Date.parse(today);
  return (now - completed) / 86_400_000 <= DONE_COLUMN_DAYS;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads every row of a query in 1000-row pages (Supabase caps a response at
 * 1000 rows). `page(from, to)` must apply `.range(from, to)` and a stable order.
 */
export async function fetchAllRows<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const size = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}
