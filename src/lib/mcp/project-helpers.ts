// Input shaping for the project MCP tools. Pure: no database, no server imports.

import { usageTotals, type RunUsage } from "@/lib/claude";
import { weekStart } from "@/lib/planning";
import {
  checklistItems,
  isValidProjectKey,
  normalizeProjectKey,
  parseTicketKey,
  type ChecklistItem,
  type RichText,
  type TagKind,
  type Ticket,
} from "@/lib/projects";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A description as stored: a Tiptap doc as given, or a plain string as one paragraph per line. */
export function toRichText(input: unknown): RichText {
  if (typeof input === "string") {
    return {
      type: "doc",
      content: input.split(/\r?\n/).map((line) =>
        line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" },
      ),
    };
  }
  if (
    typeof input === "object" &&
    input !== null &&
    (input as { type?: unknown }).type === "doc" &&
    Array.isArray((input as { content?: unknown }).content)
  ) {
    return input as RichText;
  }
  throw new Error('description must be a string or a Tiptap doc ({ "type": "doc", "content": [...] })');
}

export type TicketRef = { id: string } | { key: string; number: number };

export function parseTicketRef(value: string): TicketRef {
  const text = value.trim();
  if (UUID.test(text)) return { id: text.toLowerCase() };
  const parsed = parseTicketKey(text);
  if (!parsed) throw new Error(`Unknown ticket "${value}". Give a ticket id or a key like EPE-12.`);
  return parsed;
}

export type ProjectRef = { id: string } | { key: string };

export function parseProjectRef(value: string): ProjectRef {
  const text = value.trim();
  if (UUID.test(text)) return { id: text.toLowerCase() };
  const key = normalizeProjectKey(text);
  if (!/^[A-Za-z]+$/.test(text) || !isValidProjectKey(key)) {
    throw new Error(`Unknown project "${value}". Give a project id or its key (2-5 letters).`);
  }
  return { key };
}

/** Tag names resolved against a project's tags: ids of the existing ones, names still to create. */
export function splitTagNames(
  names: string[],
  existing: { id: string; name: string }[],
): { ids: string[]; create: string[] } {
  const byName = new Map(existing.map((tag) => [tag.name.trim().toLowerCase(), tag.id]));
  const ids: string[] = [];
  const create: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    const lower = name.toLowerCase();
    if (!name || seen.has(lower)) continue;
    seen.add(lower);
    if (name.length > 40) throw new Error(`Tag name "${name}" is over 40 characters.`);
    const id = byName.get(lower);
    if (id) ids.push(id);
    else create.push(name);
  }
  return { ids, create };
}

/**
 * Label and area names resolved against a project's tags. A name that exists
 * keeps its kind whichever list names it (names are unique per project across
 * both kinds); an unknown one is created with the kind of its list.
 */
export function planTags(
  names: { labels: string[]; areas: string[] },
  existing: { id: string; name: string; kind: TagKind }[],
): { ids: string[]; create: { name: string; kind: TagKind }[] } {
  const areas = splitTagNames(names.areas, existing);
  const labels = splitTagNames(names.labels, existing);
  const newAreas = new Set(areas.create.map((name) => name.toLowerCase()));
  const clash = labels.create.find((name) => newAreas.has(name.toLowerCase()));
  if (clash) throw new Error(`"${clash}" is given as both an area and a label. A name is one or the other.`);
  return {
    ids: [...new Set([...areas.ids, ...labels.ids])],
    create: [
      ...areas.create.map((name) => ({ name, kind: "area" as const })),
      ...labels.create.map((name) => ({ name, kind: "label" as const })),
    ],
  };
}

/**
 * A ticket's tag ids after an update: the kinds in `replace` are dropped from
 * `current`, the rest kept, and `resolved` (the ids the call named) added.
 */
export function nextTicketTagIds(
  current: string[],
  resolved: string[],
  replace: { labels: boolean; areas: boolean },
  tags: { id: string; kind: TagKind }[],
): string[] {
  const kinds = new Map(tags.map((tag) => [tag.id, tag.kind]));
  const kept = current.filter((id) => {
    const kind = kinds.get(id);
    return kind !== undefined && !(kind === "area" ? replace.areas : replace.labels);
  });
  return [...new Set([...kept, ...resolved])];
}

/** A ticket's tag names by kind: `areas`, and `tags` for its labels. */
export function describeTicketTags(
  tagIds: string[],
  tags: Map<string, { name: string; kind: TagKind }>,
): { areas: string[]; tags: string[] } {
  const names = (kind: TagKind) =>
    tagIds
      .flatMap((id) => {
        const tag = tags.get(id);
        return tag && tag.kind === kind ? [tag.name] : [];
      })
      .sort((a, b) => a.localeCompare(b));
  return { areas: names("area"), tags: names("label") };
}

/** A stored checklist with each todo's 0-based index; malformed entries are dropped. */
export function describeChecklist(value: unknown): ({ index: number } & ChecklistItem)[] {
  return checklistItems(value).map((item, index) => ({ index, text: item.text, done: item.done }));
}

/** A checklist as stored: an array of up to 50 `{ text, done }`, text trimmed. Anything else is refused. */
export function toChecklist(value: unknown): ChecklistItem[] {
  const shape = 'checklist must be an array of { "text": string, "done": boolean }';
  if (!Array.isArray(value)) throw new Error(`${shape}.`);
  if (value.length > 50) throw new Error("checklist takes at most 50 items.");
  return value.map((item, index) => {
    if (typeof item !== "object" || item === null) throw new Error(`${shape}; item ${index} is not an object.`);
    const { text, done } = item as { text?: unknown; done?: unknown };
    if (typeof text !== "string" || typeof done !== "boolean") throw new Error(`${shape}; item ${index} is not.`);
    const trimmed = text.trim();
    if (!trimmed) throw new Error(`checklist item ${index} has no text.`);
    if (trimmed.length > 200) throw new Error(`checklist item ${index} is over 200 characters.`);
    return { text: trimmed, done };
  });
}

export type ChecklistTick = { item: string | number; done: boolean };

/** `checklist` with each tick applied; an item is named by 0-based index or by its text. */
export function applyChecklistTicks(checklist: ChecklistItem[], ticks: ChecklistTick[]): ChecklistItem[] {
  const next = checklist.map((entry) => ({ ...entry }));
  const available = () => next.map((entry, i) => `${i}: ${entry.text}`).join("; ") || "(empty checklist)";
  for (const tick of ticks) {
    let index: number;
    if (typeof tick.item === "number") {
      index = tick.item;
      if (!Number.isInteger(index) || index < 0 || index >= next.length) {
        throw new Error(`No checklist item ${tick.item}. Items: ${available()}`);
      }
    } else {
      const wanted = tick.item.trim().toLowerCase();
      const matches = next.flatMap((entry, i) => (entry.text.trim().toLowerCase() === wanted ? [i] : []));
      if (matches.length === 0) throw new Error(`No checklist item "${tick.item}". Items: ${available()}`);
      if (matches.length > 1) throw new Error(`Checklist item "${tick.item}" is ambiguous; use its index. Items: ${available()}`);
      index = matches[0];
    }
    next[index].done = tick.done;
  }
  return next;
}

/**
 * Column values for planning an item or a ticket. planned_day also sets its
 * week. The database derives the week from the day, so planning a week alone
 * would be undone by a day the row already has in another week: with
 * `currentDay` given, such a day is cleared.
 */
export function planValues(
  input: { planned_day?: string | null; planned_week?: string | null },
  currentDay: string | null = null,
): Record<string, string | null> {
  const { planned_day, planned_week } = input;
  if (planned_day === undefined && planned_week === undefined) throw new Error("Give planned_day and/or planned_week.");
  if (planned_day && planned_week && weekStart(planned_day) !== weekStart(planned_week)) {
    throw new Error(`planned_day ${planned_day} is not in the week of ${weekStart(planned_week)}.`);
  }
  if (planned_day && planned_week === null) throw new Error("planned_week cannot be cleared while setting planned_day.");
  const values: Record<string, string | null> = {};
  if (planned_day !== undefined) values.planned_day = planned_day;
  if (planned_day) values.planned_week = weekStart(planned_day);
  else if (planned_week !== undefined) values.planned_week = planned_week ? weekStart(planned_week) : null;
  if (planned_day === undefined && planned_week && currentDay && weekStart(currentDay) !== weekStart(planned_week)) {
    values.planned_day = null;
  }
  return values;
}

/**
 * A ticket's Claude runner state for the MCP tools; null when Claude has never
 * had the ticket. `runs` null = not loaded, so usage is left out.
 */
export function describeClaude(
  ticket: Pick<Ticket, "claude_state" | "claude_input_kind" | "claude_model" | "claude_cost_cap" | "claude_paused_until">,
  runs: RunUsage[] | null,
) {
  if (ticket.claude_state === null) return null;
  const described = {
    state: ticket.claude_state,
    input_kind: ticket.claude_input_kind,
    model: ticket.claude_model,
    cost_cap: ticket.claude_cost_cap === null ? null : Number(ticket.claude_cost_cap),
    paused_until: ticket.claude_paused_until,
  };
  if (!runs) return described;
  const totals = usageTotals(runs);
  return {
    ...described,
    usage: { runs: totals.runs, tokens: totals.tokens, cost_usd: Math.round(totals.cost_usd * 100) / 100 },
  };
}
