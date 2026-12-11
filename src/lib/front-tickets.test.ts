import { describe, expect, it } from "vitest";
import {
  isTicketDone,
  plannedTicketFilter,
  ticketBadge,
  ticketColumn,
  ticketCountsTowardWeek,
  ticketHref,
  ticketPlan,
  ticketPlanPatch,
  visibleTickets,
  type FrontTicket,
} from "./front-tickets";

const TODAY = "2026-12-09"; // Wednesday
const MONDAY = "2026-12-07";
const LAST_MONDAY = "2026-11-30";
const OLD_MONDAY = "2026-11-16";
const NEXT_MONDAY = "2026-12-14";

function ticket(patch: Partial<FrontTicket> = {}): FrontTicket {
  return {
    id: "t1",
    project_id: "p1",
    number: 12,
    checklist: [],
    title: "Korjaa haku",
    status: "todo",
    type: "feature",
    priority: "medium",
    planned_week: MONDAY,
    planned_day: null,
    position: 0,
    project: { key: "EPE", name: "ePesis", color: "#6c63ff" },
    ...patch,
  };
}

describe("isTicketDone", () => {
  it("is true only for done", () => {
    expect(isTicketDone(ticket({ status: "done" }))).toBe(true);
    expect(isTicketDone(ticket({ status: "in_review" }))).toBe(false);
    expect(isTicketDone(ticket({ status: "cancelled" }))).toBe(false);
  });
});

describe("ticketColumn", () => {
  it("puts a ticket planned for today in today", () => {
    expect(ticketColumn(ticket({ planned_day: TODAY }), TODAY)).toBe("today");
  });

  it("puts this week's tickets in week, done or not", () => {
    expect(ticketColumn(ticket(), TODAY)).toBe("week");
    expect(ticketColumn(ticket({ status: "done" }), TODAY)).toBe("week");
    expect(ticketColumn(ticket({ planned_day: "2026-12-08" }), TODAY)).toBe("week");
  });

  it("keeps an unfinished ticket from any past week in week", () => {
    expect(ticketColumn(ticket({ planned_week: LAST_MONDAY }), TODAY)).toBe("week");
    expect(ticketColumn(ticket({ planned_week: OLD_MONDAY, planned_day: "2026-11-18" }), TODAY)).toBe("week");
  });

  it("drops finished past work, future weeks, unplanned and cancelled tickets", () => {
    expect(ticketColumn(ticket({ planned_week: LAST_MONDAY, status: "done" }), TODAY)).toBeNull();
    expect(ticketColumn(ticket({ planned_week: NEXT_MONDAY }), TODAY)).toBeNull();
    expect(ticketColumn(ticket({ planned_week: null }), TODAY)).toBeNull();
    expect(ticketColumn(ticket({ status: "cancelled" }), TODAY)).toBeNull();
    expect(ticketColumn(ticket({ status: "cancelled", planned_day: TODAY }), TODAY)).toBeNull();
  });
});

describe("ticketBadge", () => {
  it("marks an unfinished ticket planned for an earlier day as left over", () => {
    expect(ticketBadge(ticket({ planned_day: "2026-12-08" }), TODAY)).toEqual({ text: "jäänyt · ti 8.12.", tone: "warn" });
  });

  it("marks an unfinished ticket from a past week as left over", () => {
    expect(ticketBadge(ticket({ planned_week: OLD_MONDAY }), TODAY)).toEqual({ text: "jäänyt · vko 47", tone: "warn" });
  });

  it("shows the day for a ticket planned later this week", () => {
    expect(ticketBadge(ticket({ planned_day: "2026-12-11" }), TODAY)).toEqual({ text: "pe 11.12." });
  });

  it("shows the day without a warning for a done ticket", () => {
    expect(ticketBadge(ticket({ planned_day: "2026-12-08", status: "done" }), TODAY)).toEqual({ text: "ti 8.12." });
  });

  it("has no badge for today or for a plain week ticket", () => {
    expect(ticketBadge(ticket({ planned_day: TODAY }), TODAY)).toBeUndefined();
    expect(ticketBadge(ticket(), TODAY)).toBeUndefined();
  });
});

describe("ticketCountsTowardWeek", () => {
  it("counts this week's tickets, done or not", () => {
    expect(ticketCountsTowardWeek(ticket(), MONDAY)).toBe(true);
    expect(ticketCountsTowardWeek(ticket({ status: "done" }), MONDAY)).toBe(true);
  });

  it("counts unfinished tickets from any past week", () => {
    expect(ticketCountsTowardWeek(ticket({ planned_week: OLD_MONDAY }), MONDAY)).toBe(true);
  });

  it("does not count finished past work, future weeks, unplanned or cancelled tickets", () => {
    expect(ticketCountsTowardWeek(ticket({ planned_week: LAST_MONDAY, status: "done" }), MONDAY)).toBe(false);
    expect(ticketCountsTowardWeek(ticket({ planned_week: NEXT_MONDAY }), MONDAY)).toBe(false);
    expect(ticketCountsTowardWeek(ticket({ planned_week: null }), MONDAY)).toBe(false);
    expect(ticketCountsTowardWeek(ticket({ status: "cancelled" }), MONDAY)).toBe(false);
  });
});

describe("ticketPlanPatch", () => {
  it("plans for today, this week, or not at all", () => {
    expect(ticketPlanPatch("today", TODAY)).toEqual({ planned_day: TODAY, planned_week: MONDAY });
    expect(ticketPlanPatch("week", TODAY)).toEqual({ planned_day: null, planned_week: MONDAY });
    expect(ticketPlanPatch("all", TODAY)).toEqual({ planned_day: null, planned_week: null });
  });
});

describe("visibleTickets", () => {
  const open = ticket({ id: "a" });
  const done = ticket({ id: "b", status: "done" });
  const cancelled = ticket({ id: "c", status: "cancelled" });
  const other = ticket({ id: "d", number: 3, title: "Kirjautuminen", project: { key: "PAI", name: "PesisAI", color: "#000" } });
  const all = [open, done, cancelled, other];
  const ids = (list: FrontTicket[]) => list.map((t) => t.id);

  it("hides done and cancelled tickets by default", () => {
    expect(ids(visibleTickets(all, { showDone: false, text: "", itemFiltersActive: false }))).toEqual(["a", "d"]);
  });

  it("shows done but never cancelled tickets with showDone", () => {
    expect(ids(visibleTickets(all, { showDone: true, text: "", itemFiltersActive: false }))).toEqual(["a", "b", "d"]);
  });

  it("hides every ticket while a board, status or severity filter is active", () => {
    expect(visibleTickets(all, { showDone: true, text: "", itemFiltersActive: true })).toEqual([]);
  });

  it("matches text against title, key and project name", () => {
    const opts = { showDone: false, itemFiltersActive: false };
    expect(ids(visibleTickets(all, { ...opts, text: "  HAKU " }))).toEqual(["a"]);
    expect(ids(visibleTickets(all, { ...opts, text: "pai-3" }))).toEqual(["d"]);
    expect(ids(visibleTickets(all, { ...opts, text: "pesisai" }))).toEqual(["d"]);
  });
});

describe("ticketHref", () => {
  it("opens the ticket in its project", () => {
    expect(ticketHref(ticket())).toBe("/projects/EPE?tab=tickets&ticket=EPE-12");
  });
});

describe("ticketPlan", () => {
  it("names the plan the ticket panel shows", () => {
    expect(ticketPlan(ticket({ planned_week: null }), TODAY)).toBe("none");
    expect(ticketPlan(ticket(), TODAY)).toBe("week");
    expect(ticketPlan(ticket({ planned_day: "2026-12-11" }), TODAY)).toBe("week");
    expect(ticketPlan(ticket({ planned_day: TODAY }), TODAY)).toBe("today");
  });

  it("is other for a plan outside this week", () => {
    expect(ticketPlan(ticket({ planned_week: LAST_MONDAY }), TODAY)).toBe("other");
    expect(ticketPlan(ticket({ planned_week: NEXT_MONDAY, planned_day: "2026-12-15" }), TODAY)).toBe("other");
  });
});

describe("plannedTicketFilter", () => {
  it("keeps this week's tickets and older unfinished ones, so finished history is never loaded", () => {
    expect(plannedTicketFilter(MONDAY)).toBe("planned_week.eq.2026-12-07,status.neq.done");
  });
});
