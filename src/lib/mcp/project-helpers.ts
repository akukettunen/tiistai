// Input shaping for the project MCP tools. Pure: no database, no server imports.

import { weekStart } from "@/lib/planning";
import { normalizeProjectKey, isValidProjectKey, parseTicketKey, type ChecklistItem, type RichText } from "@/lib/projects";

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
