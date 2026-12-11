// Project tickets on Etusivu. A thin overlay: tickets show in "Tämä viikko"
// and "Tänään" only, and these rules are all Etusivu knows about them.

import { isoWeekNumber, weekStart } from "@/lib/planning";
import {
  shortDateFi,
  type ChecklistItem,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from "@/lib/projects";

export type FrontTicket = {
  id: string;
  project_id: string;
  number: number;
  title: string;
  status: TicketStatus;
  type: TicketType;
  priority: TicketPriority;
  planned_week: string | null;
  planned_day: string | null;
  position: number;
  checklist: ChecklistItem[];
  project: { key: string; name: string; color: string };
};

export const FRONT_TICKET_FIELDS =
  "id, project_id, number, title, status, type, priority, planned_week, planned_day, position, checklist, project:projects!inner(key, name, color)";

/**
 * PostgREST `or` filter for loading planned tickets up to the week of `monday`:
 * that week's tickets, and older ones only while unfinished. Without it every
 * ticket ever planned would be loaded. `monday` must be a YYYY-MM-DD date.
 */
export function plannedTicketFilter(monday: string): string {
  return `planned_week.eq.${monday},status.neq.done`;
}

export type TicketColumn = "week" | "today";
type Planned = Pick<FrontTicket, "status" | "planned_week" | "planned_day">;

export function isTicketDone(ticket: Pick<FrontTicket, "status">): boolean {
  return ticket.status === "done";
}

/** Planned for a week before `monday` and still open: carried over until done or unplanned. */
function isCarriedOver(ticket: Planned, monday: string): boolean {
  return ticket.planned_week !== null && ticket.planned_week < monday && !isTicketDone(ticket);
}

/** The Etusivu column a ticket shows in, or null when it does not show at all. */
export function ticketColumn(ticket: Planned, today: string): TicketColumn | null {
  if (ticket.status === "cancelled") return null;
  if (ticket.planned_day === today) return "today";
  const monday = weekStart(today);
  if (ticket.planned_week === monday || isCarriedOver(ticket, monday)) return "week";
  return null;
}

const WEEKDAYS_FI = ["su", "ma", "ti", "ke", "to", "pe", "la"];

function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${WEEKDAYS_FI[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${shortDateFi(date)}`;
}

export function ticketBadge(ticket: Planned, today: string): { text: string; tone?: "warn" } | undefined {
  const done = isTicketDone(ticket);
  if (!done && ticket.planned_day && ticket.planned_day < today) {
    return { text: `jäänyt · ${dayLabel(ticket.planned_day)}`, tone: "warn" };
  }
  if (isCarriedOver(ticket, weekStart(today))) {
    return { text: `jäänyt · vko ${isoWeekNumber(ticket.planned_week!)}`, tone: "warn" };
  }
  if (ticket.planned_day && ticket.planned_day !== today) return { text: dayLabel(ticket.planned_day) };
  return undefined;
}

/** Whether the ticket takes up room in the week starting `monday` (see WEEK_ITEM_LIMIT). */
export function ticketCountsTowardWeek(ticket: Planned, monday: string): boolean {
  if (ticket.status === "cancelled") return false;
  return ticket.planned_week === monday || isCarriedOver(ticket, monday);
}

/** The plan as the ticket panel's switch shows it; "other" is a plan outside this week. */
export function ticketPlan(
  ticket: Pick<FrontTicket, "planned_week" | "planned_day">,
  today: string,
): "none" | "week" | "today" | "other" {
  if (ticket.planned_day === today) return "today";
  if (ticket.planned_week === null) return "none";
  return ticket.planned_week === weekStart(today) ? "week" : "other";
}

export function ticketPlanPatch(
  column: "all" | "week" | "today",
  today: string,
): { planned_day: string | null; planned_week: string | null } {
  if (column === "today") return { planned_day: today, planned_week: weekStart(today) };
  if (column === "week") return { planned_day: null, planned_week: weekStart(today) };
  return { planned_day: null, planned_week: null };
}

export function ticketLabel(ticket: Pick<FrontTicket, "number" | "project">): string {
  return `${ticket.project.key}-${ticket.number}`;
}

/**
 * Tickets Etusivu shows under its current filters. Its board, status and
 * severity filters are about board items, so any of them hides every ticket.
 */
export function visibleTickets(
  tickets: FrontTicket[],
  opts: { showDone: boolean; text: string; itemFiltersActive: boolean },
): FrontTicket[] {
  if (opts.itemFiltersActive) return [];
  const text = opts.text.trim().toLowerCase();
  return tickets.filter((ticket) => {
    if (ticket.status === "cancelled") return false;
    if (!opts.showDone && isTicketDone(ticket)) return false;
    if (!text) return true;
    return `${ticket.title} ${ticketLabel(ticket)} ${ticket.project.name}`.toLowerCase().includes(text);
  });
}

export function ticketHref(ticket: Pick<FrontTicket, "number" | "project">): string {
  return `/projects/${ticket.project.key}?tab=tickets&ticket=${ticketLabel(ticket)}`;
}
