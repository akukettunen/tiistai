// Shared types and helpers for Projektit (projects, features, tickets, tags).
// Isomorphic: safe to import from client components and server code.
//
// Source of truth: supabase/migrations/20261211120000_create_projects_core.sql
// - tickets.number, the default status, completed_at and planned_week are set
//   by database triggers; never compute them in app code
// - a feature moves to "building" in the database when one of its tickets
//   goes in progress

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
  repo_url: string;
  phase: ProjectPhase;
  release_checklist: string[];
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
  position: number;
  created_at: string;
  updated_at: string;
};

export type Tag = {
  id: string;
  owner_id: string;
  project_id: string;
  name: string;
  color: string;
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
  branch: string;
  pr_url: string;
  planned_week: string | null;
  planned_day: string | null;
  completed_at: string | null;
  position: number;
  created_at: string;
  updated_at: string;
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

export const PRIORITIES: { id: TicketPriority; label: string; color: string }[] = [
  { id: "low", label: "Matala", color: "#a8a6b5" },
  { id: "medium", label: "Normaali", color: "#6c63ff" },
  { id: "high", label: "Korkea", color: "#f59e0b" },
  { id: "urgent", label: "Kiireellinen", color: "#e5484d" },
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
// Views
// ---------------------------------------------------------------------------

export type ProjectTab = "features" | "tickets";

/** Tab a project opens on. (The roadmap tab arrives with milestones.) */
export function defaultTab(phase: ProjectPhase): ProjectTab {
  return phase === "live" ? "tickets" : "features";
}

export type TicketFilters = {
  /** A ticket must carry every selected tag. */
  tagIds: string[];
  type: TicketType | null;
  priority: TicketPriority | null;
  /** A feature id, "none" for tickets without a feature, or null for any. */
  featureId: string | "none" | null;
  text: string;
};

export const EMPTY_FILTERS: TicketFilters = {
  tagIds: [],
  type: null,
  priority: null,
  featureId: null,
  text: "",
};

export function hasFilters(filters: TicketFilters): boolean {
  return (
    filters.tagIds.length > 0 ||
    filters.type !== null ||
    filters.priority !== null ||
    filters.featureId !== null ||
    filters.text.trim() !== ""
  );
}

export function filterTickets(tickets: Ticket[], filters: TicketFilters): Ticket[] {
  const text = filters.text.trim().toLowerCase();
  return tickets.filter((ticket) => {
    if (filters.type && ticket.type !== filters.type) return false;
    if (filters.priority && ticket.priority !== filters.priority) return false;
    if (filters.featureId === "none" && ticket.feature_id !== null) return false;
    if (filters.featureId && filters.featureId !== "none" && ticket.feature_id !== filters.featureId) {
      return false;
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
  saved: Pick<Ticket, "completed_at" | "planned_week" | "updated_at">,
): Ticket {
  return {
    ...local,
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
