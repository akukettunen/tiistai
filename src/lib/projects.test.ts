import { describe, expect, it } from "vitest";
import {
  BOARD_STATUSES,
  EMPTY_FILTERS,
  featureProgress,
  fetchAllRows,
  filterTickets,
  LOGO_MAX_CHARS,
  cropSquare,
  isRecentlyDone,
  isValidLogo,
  mergeSaved,
  mirrorsBuilding,
  restoreRow,
  revertPatch,
  isValidProjectKey,
  nextPosition,
  normalizeProjectKey,
  parseTicketKey,
  shouldOfferShip,
  suggestProjectKey,
  ticketKey,
  ticketsByStatus,
  countdown,
  countdownLabel,
  effectiveMilestoneId,
  inShippedMilestone,
  errorText,
  shortDateFi,
  hasFilters,
  isFeatureFinished,
  milestoneProgress,
  nextMilestone,
  openMilestones,
  shippedMilestones,
  templateToChecklist,
  type Feature,
  type Milestone,
  type Ticket,
} from "./projects";

let seq = 0;
function ticket(patch: Partial<Ticket> = {}): Ticket {
  seq += 1;
  return {
    id: `t${seq}`,
    owner_id: "o",
    project_id: "p",
    number: seq,
    title: `Ticket ${seq}`,
    description: { type: "doc", content: [] },
    status: "todo",
    type: "feature",
    priority: "medium",
    feature_id: null,
    milestone_id: null,
    milestone_added_at: null,
    branch: "",
    pr_url: "",
    planned_week: null,
    planned_day: null,
    completed_at: null,
    position: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    handed_to_claude_at: null,
    tag_ids: [],
    checklist: [],
    ...patch,
  };
}

function feature(patch: Partial<Feature> = {}): Feature {
  seq += 1;
  return {
    id: `f${seq}`,
    area_ids: [],
    owner_id: "o",
    project_id: "p",
    title: `Feature ${seq}`,
    description: { type: "doc", content: [] },
    stage: "planned",
    scope: "must",
    milestone_id: null,
    position: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...patch,
  };
}

function milestone(patch: Partial<Milestone> = {}): Milestone {
  seq += 1;
  return {
    id: `m${seq}`,
    owner_id: "o",
    project_id: "p",
    name: `M${seq}`,
    description: "",
    target_date: null,
    started_at: null,
    shipped_at: null,
    checklist: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...patch,
  };
}

describe("project keys", () => {
  it("normalizes by trimming and uppercasing", () => {
    expect(normalizeProjectKey(" tii ")).toBe("TII");
  });

  it("accepts 2-5 uppercase letters only", () => {
    expect(isValidProjectKey("TII")).toBe(true);
    expect(isValidProjectKey("AB")).toBe(true);
    expect(isValidProjectKey("ABCDE")).toBe(true);
    for (const bad of ["T", "TOOLONG", "T1I", "tii", "T I", ""]) {
      expect(isValidProjectKey(bad)).toBe(false);
    }
  });

  it("suggests the first three A-Z letters of the name", () => {
    expect(suggestProjectKey("Tiistai")).toBe("TII");
    expect(suggestProjectKey("ePesis 2")).toBe("EPE");
    expect(suggestProjectKey("Ö")).toBe("");
    expect(suggestProjectKey("A b")).toBe("AB");
  });
});

describe("ticket keys", () => {
  it("formats KEY-number", () => {
    expect(ticketKey({ key: "TII" }, { number: 42 })).toBe("TII-42");
  });

  it("parses case-insensitively", () => {
    expect(parseTicketKey("tii-42")).toEqual({ key: "TII", number: 42 });
  });

  it("rejects malformed keys", () => {
    for (const bad of ["TII", "TII-", "TII-0", "TII-4x", "-4", ""]) {
      expect(parseTicketKey(bad)).toBeNull();
    }
  });
});

describe("filterTickets", () => {
  it("returns the input unchanged for empty filters", () => {
    const all = [ticket(), ticket({ status: "cancelled" })];
    expect(filterTickets(all, EMPTY_FILTERS)).toEqual(all);
  });

  it("keeps only tickets that have every selected tag", () => {
    const both = ticket({ tag_ids: ["a", "b"] });
    const one = ticket({ tag_ids: ["a"] });
    expect(filterTickets([both, one], { ...EMPTY_FILTERS, tagIds: ["a", "b"] })).toEqual([both]);
  });

  it("filters by type, priority and feature", () => {
    const bug = ticket({ type: "bug", priority: "urgent", feature_id: "f1" });
    const chore = ticket({ type: "chore" });
    expect(filterTickets([bug, chore], { ...EMPTY_FILTERS, type: "bug" })).toEqual([bug]);
    expect(filterTickets([bug, chore], { ...EMPTY_FILTERS, priority: "urgent" })).toEqual([bug]);
    expect(filterTickets([bug, chore], { ...EMPTY_FILTERS, featureId: "f1" })).toEqual([bug]);
    expect(filterTickets([bug, chore], { ...EMPTY_FILTERS, featureId: "none" })).toEqual([chore]);
  });

  it("matches text against the title, ignoring case and outer spaces", () => {
    const hit = ticket({ title: "Fix Login redirect" });
    const miss = ticket({ title: "Other" });
    expect(filterTickets([hit, miss], { ...EMPTY_FILTERS, text: "  login " })).toEqual([hit]);
  });
});

describe("ticketsByStatus", () => {
  it("returns every status, empty ones included", () => {
    const grouped = ticketsByStatus([]);
    expect(Object.keys(grouped).sort()).toEqual(
      ["backlog", "cancelled", "done", "in_progress", "in_review", "todo", "triage"],
    );
    expect(grouped.todo).toEqual([]);
  });

  it("orders each column by position, then number", () => {
    const a = ticket({ status: "todo", position: 2 });
    const b = ticket({ status: "todo", position: 1 });
    const c = ticket({ status: "todo", position: 1 });
    expect(ticketsByStatus([a, c, b]).todo.map((t) => t.id)).toEqual([b.id, c.id, a.id]);
  });

  it("has six board columns without cancelled", () => {
    expect(BOARD_STATUSES.map((s) => s.id)).toEqual([
      "triage", "backlog", "todo", "in_progress", "in_review", "done",
    ]);
  });
});

describe("nextPosition", () => {
  it("is 0 for no rows and max + 1 otherwise", () => {
    expect(nextPosition([])).toBe(0);
    expect(nextPosition([{ position: 3 }, { position: 7 }])).toBe(8);
  });
});

describe("featureProgress", () => {
  it("counts done over total, leaving cancelled and other features out", () => {
    const tickets = [
      ticket({ feature_id: "f", status: "done" }),
      ticket({ feature_id: "f", status: "todo" }),
      ticket({ feature_id: "f", status: "cancelled" }),
      ticket({ feature_id: "other", status: "done" }),
    ];
    expect(featureProgress("f", tickets)).toEqual({ done: 1, total: 2 });
  });
});

describe("isRecentlyDone", () => {
  it("is true up to 14 days after completion and false after", () => {
    const done = ticket({ status: "done", completed_at: "2026-12-01T10:00:00Z" });
    expect(isRecentlyDone(done, "2026-12-15")).toBe(true);
    expect(isRecentlyDone(done, "2026-12-16")).toBe(false);
  });

  it("is false without a completion time", () => {
    expect(isRecentlyDone(ticket({ status: "done" }), "2026-12-15")).toBe(false);
  });
});

describe("fetchAllRows", () => {
  it("reads past the 1000-row page limit", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const calls: [number, number][] = [];
    const result = await fetchAllRows<number>(async (from, to) => {
      calls.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    });
    expect(result).toHaveLength(2500);
    expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("rejects when a page fails", async () => {
    await expect(
      fetchAllRows(async () => ({ data: null, error: { message: "boom" } })),
    ).rejects.toThrow("boom");
  });
});

describe("shouldOfferShip", () => {
  const feature: Feature = {
    id: "f",
    area_ids: [],
    owner_id: "o",
    project_id: "p",
    title: "F",
    description: { type: "doc", content: [] },
    stage: "building",
    scope: "must",
    milestone_id: null,
    position: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  it("offers when every ticket is closed and at least one is done", () => {
    const tickets = [
      ticket({ feature_id: "f", status: "done" }),
      ticket({ feature_id: "f", status: "cancelled" }),
    ];
    expect(shouldOfferShip(feature, tickets)).toBe(true);
  });

  it("does not offer while a ticket is open", () => {
    const tickets = [
      ticket({ feature_id: "f", status: "done" }),
      ticket({ feature_id: "f", status: "in_review" }),
    ];
    expect(shouldOfferShip(feature, tickets)).toBe(false);
  });

  it("does not offer when every ticket was cancelled", () => {
    expect(shouldOfferShip(feature, [ticket({ feature_id: "f", status: "cancelled" })])).toBe(false);
  });

  it("does not offer for a feature that is already shipped", () => {
    const tickets = [ticket({ feature_id: "f", status: "done" })];
    expect(shouldOfferShip({ ...feature, stage: "shipped" }, tickets)).toBe(false);
  });

  it("ignores other features' tickets", () => {
    const tickets = [
      ticket({ feature_id: "f", status: "done" }),
      ticket({ feature_id: "other", status: "todo" }),
    ];
    expect(shouldOfferShip(feature, tickets)).toBe(true);
  });
});

describe("mergeSaved", () => {
  it("takes only database-owned fields from the saved row", () => {
    // A response to an older request: it still carries the old status and title.
    const local = ticket({ status: "in_progress", title: "New title" });
    const saved = {
      ...local,
      status: "todo" as const,
      title: "Old title",
      completed_at: "2026-12-11T10:00:00Z",
      planned_week: "2026-12-07",
      updated_at: "2026-12-11T10:00:00Z",
    };
    const merged = mergeSaved(local, saved);
    expect(merged.status).toBe("in_progress");
    expect(merged.title).toBe("New title");
    expect(merged.completed_at).toBe("2026-12-11T10:00:00Z");
    expect(merged.planned_week).toBe("2026-12-07");
    expect(merged.updated_at).toBe("2026-12-11T10:00:00Z");
    expect(merged.tag_ids).toBe(local.tag_ids);
  });

  it("takes the Claude handoff time the database cleared (done or cancelled)", () => {
    const local = ticket({ status: "in_progress", handed_to_claude_at: "2026-12-15T12:00:00Z" });
    expect(mergeSaved(local, { ...local, handed_to_claude_at: null }).handed_to_claude_at).toBeNull();
  });
});

describe("revertPatch", () => {
  it("restores only the patched keys, keeping other newer edits", () => {
    const previous = ticket({ status: "todo", title: "Old" });
    // Since then the status edit (failing) and a title edit (succeeded) were applied.
    const current = { ...previous, status: "done" as const, title: "New" };
    expect(revertPatch(current, previous, { status: "done" })).toEqual({ ...current, status: "todo" });
  });
});

describe("mirrorsBuilding", () => {
  const saved = { status: "in_progress" as const, feature_id: "f" };

  it("is true when the status or feature was part of the change", () => {
    expect(mirrorsBuilding({ status: "in_progress" }, saved)).toBe(true);
    expect(mirrorsBuilding({ feature_id: "f" }, saved)).toBe(true);
  });

  it("is false for other edits to an in-progress ticket", () => {
    expect(mirrorsBuilding({ title: "x" }, saved)).toBe(false);
    expect(mirrorsBuilding({ description: { type: "doc" } }, saved)).toBe(false);
  });

  it("is false without a feature or when not in progress", () => {
    expect(mirrorsBuilding({ status: "in_progress" }, { status: "in_progress", feature_id: null })).toBe(false);
    expect(mirrorsBuilding({ status: "todo" }, { status: "todo", feature_id: "f" })).toBe(false);
  });
});

describe("restoreRow", () => {
  it("puts a removed row back without dropping rows added since", () => {
    const removed = ticket();
    const addedLater = ticket();
    expect(restoreRow([addedLater], removed)).toEqual([addedLater, removed]);
  });

  it("does not duplicate a row that is already there", () => {
    const row = ticket();
    expect(restoreRow([row], row)).toEqual([row]);
  });
});

describe("isValidLogo", () => {
  it("accepts small PNG and WebP data URLs", () => {
    expect(isValidLogo("data:image/png;base64,AAAA")).toBe(true);
    expect(isValidLogo("data:image/webp;base64,AAAA")).toBe(true);
  });

  it("rejects other formats, plain URLs and empty strings", () => {
    for (const bad of [
      "",
      "https://example.com/logo.png",
      "data:image/svg+xml;base64,AAAA",
      "data:text/html;base64,AAAA",
      "data:image/png,AAAA",
    ]) {
      expect(isValidLogo(bad)).toBe(false);
    }
  });

  it("rejects values over the size cap", () => {
    const prefix = "data:image/png;base64,";
    expect(isValidLogo(prefix + "A".repeat(LOGO_MAX_CHARS - prefix.length))).toBe(true);
    expect(isValidLogo(prefix + "A".repeat(LOGO_MAX_CHARS - prefix.length + 1))).toBe(false);
  });
});

describe("cropSquare", () => {
  it("centre-crops a wide image", () => {
    expect(cropSquare(400, 200)).toEqual({ sx: 100, sy: 0, size: 200 });
  });

  it("centre-crops a tall image", () => {
    expect(cropSquare(100, 300)).toEqual({ sx: 0, sy: 100, size: 100 });
  });

  it("keeps a square image whole", () => {
    expect(cropSquare(64, 64)).toEqual({ sx: 0, sy: 0, size: 64 });
  });
});

describe("milestone order", () => {
  const jan = milestone({ target_date: "2027-01-15" });
  const mar = milestone({ target_date: "2027-03-01" });
  const undatedOld = milestone({ created_at: "2026-11-01T00:00:00Z" });
  const undatedNew = milestone({ created_at: "2026-12-05T00:00:00Z" });
  const shippedOld = milestone({ target_date: "2026-10-01", shipped_at: "2026-10-02T00:00:00Z" });
  const shippedNew = milestone({ shipped_at: "2026-11-20T00:00:00Z" });
  const all = [undatedNew, shippedOld, mar, undatedOld, shippedNew, jan];

  it("lists open milestones by target date, undated last", () => {
    expect(openMilestones(all)).toEqual([jan, mar, undatedOld, undatedNew]);
  });

  it("lists shipped milestones newest first", () => {
    expect(shippedMilestones(all)).toEqual([shippedNew, shippedOld]);
  });

  it("picks the next open milestone, or none", () => {
    expect(nextMilestone(all)).toBe(jan);
    expect(nextMilestone([shippedOld])).toBeNull();
    expect(nextMilestone([])).toBeNull();
  });
});

describe("countdown", () => {
  const today = "2026-12-11";

  it("counts days left", () => {
    const c = countdown({ target_date: "2027-01-15", shipped_at: null }, today);
    expect(c).toEqual({ kind: "left", days: 35 });
    expect(countdownLabel(c)).toBe("35 pv jäljellä");
  });

  it("says today on the day", () => {
    const c = countdown({ target_date: "2026-12-11", shipped_at: null }, today);
    expect(c).toEqual({ kind: "today" });
    expect(countdownLabel(c)).toBe("tänään");
  });

  it("reports overdue as a positive number of days", () => {
    const c = countdown({ target_date: "2026-12-08", shipped_at: null }, today);
    expect(c).toEqual({ kind: "overdue", days: 3 });
    expect(countdownLabel(c)).toBe("myöhässä 3 pv");
  });

  it("has no countdown without a date or once shipped", () => {
    expect(countdown({ target_date: null, shipped_at: null }, today)).toEqual({ kind: "none" });
    expect(countdown({ target_date: "2026-12-08", shipped_at: "2026-12-09T00:00:00Z" }, today)).toEqual({
      kind: "none",
    });
    expect(countdownLabel({ kind: "none" })).toBe("");
  });
});

describe("effectiveMilestoneId", () => {
  it("uses the feature's milestone for a ticket under a feature", () => {
    const f = feature({ milestone_id: "m1" });
    expect(effectiveMilestoneId(ticket({ feature_id: f.id, milestone_id: "other" }), [f])).toBe("m1");
    const loose = feature({ milestone_id: null });
    expect(effectiveMilestoneId(ticket({ feature_id: loose.id }), [loose])).toBeNull();
  });

  it("uses a loose ticket's own milestone", () => {
    expect(effectiveMilestoneId(ticket({ milestone_id: "m2" }), [])).toBe("m2");
    expect(effectiveMilestoneId(ticket(), [])).toBeNull();
  });
});

describe("milestoneProgress", () => {
  it("counts must and nice tickets, loose tickets as must, cancelled excluded", () => {
    const m = milestone();
    const must = feature({ milestone_id: m.id, scope: "must" });
    const nice = feature({ milestone_id: m.id, scope: "nice" });
    const tickets = [
      ticket({ feature_id: must.id, status: "done" }),
      ticket({ feature_id: must.id, status: "todo" }),
      ticket({ feature_id: must.id, status: "cancelled" }),
      ticket({ feature_id: nice.id, status: "done" }),
      ticket({ milestone_id: m.id, status: "done" }),
      ticket({ milestone_id: "elsewhere", status: "todo" }),
      ticket({ status: "todo" }),
    ];
    const progress = milestoneProgress(m, [must, nice], tickets);
    expect(progress.must).toEqual({ done: 2, total: 3 });
    expect(progress.nice).toEqual({ done: 1, total: 1 });
    expect(progress.openTickets).toBe(1);
  });

  it("counts tickets added after the milestone started", () => {
    const started = milestone({ started_at: "2026-12-01T00:00:00Z" });
    const f = feature({ milestone_id: started.id });
    const tickets = [
      ticket({ feature_id: f.id, milestone_added_at: "2026-11-30T10:00:00Z" }),
      ticket({ feature_id: f.id, milestone_added_at: "2026-12-05T10:00:00Z" }),
      ticket({ feature_id: f.id, milestone_added_at: "2026-12-06T10:00:00Z", status: "cancelled" }),
    ];
    expect(milestoneProgress(started, [f], tickets).added).toBe(1);
    expect(milestoneProgress({ ...started, started_at: null }, [f], tickets).added).toBe(0);
  });

  it("flags must features that have no live tickets", () => {
    const m = milestone();
    const empty = feature({ milestone_id: m.id, scope: "must" });
    const onlyCancelled = feature({ milestone_id: m.id, scope: "must" });
    const niceEmpty = feature({ milestone_id: m.id, scope: "nice" });
    const broken = feature({ milestone_id: m.id, scope: "must" });
    const shippedEmpty = feature({ milestone_id: m.id, scope: "must", stage: "shipped" });
    const tickets = [
      ticket({ feature_id: onlyCancelled.id, status: "cancelled" }),
      ticket({ feature_id: broken.id }),
    ];
    const progress = milestoneProgress(m, [empty, onlyCancelled, niceEmpty, broken, shippedEmpty], tickets);
    expect(progress.unbrokenMust).toEqual([empty, onlyCancelled]);
  });

  it("does not read as complete when must features have no tickets", () => {
    const m = milestone();
    const empty = feature({ milestone_id: m.id });
    const progress = milestoneProgress(m, [empty], []);
    expect(progress.must).toEqual({ done: 0, total: 0 });
    expect(progress.unbrokenMust).toHaveLength(1);
  });

  it("counts the checklist", () => {
    const m = milestone({
      checklist: [
        { text: "a", done: true },
        { text: "b", done: false },
      ],
    });
    expect(milestoneProgress(m, [], []).checklist).toEqual({ done: 1, total: 2 });
  });
});

describe("isFeatureFinished", () => {
  it("is finished when shipped, even with no tickets", () => {
    expect(isFeatureFinished(feature({ stage: "shipped" }), [])).toBe(true);
  });

  it("is finished when every ticket is done or cancelled and one is done", () => {
    const f = feature();
    const tickets = [ticket({ feature_id: f.id, status: "done" }), ticket({ feature_id: f.id, status: "cancelled" })];
    expect(isFeatureFinished(f, tickets)).toBe(true);
  });

  it("is unfinished with an open ticket, no tickets, or only cancelled ones", () => {
    const open = feature();
    expect(
      isFeatureFinished(open, [ticket({ feature_id: open.id, status: "done" }), ticket({ feature_id: open.id })]),
    ).toBe(false);
    expect(isFeatureFinished(feature(), [])).toBe(false);
    const cancelled = feature();
    expect(isFeatureFinished(cancelled, [ticket({ feature_id: cancelled.id, status: "cancelled" })])).toBe(false);
  });
});

describe("templateToChecklist", () => {
  it("makes unchecked items in order", () => {
    expect(templateToChecklist(["A", "B"])).toEqual([
      { text: "A", done: false },
      { text: "B", done: false },
    ]);
  });
});

describe("filterTickets by milestone", () => {
  const f = feature({ milestone_id: "m1" });
  const featured = ticket({ feature_id: f.id });
  const loose = ticket({ milestone_id: "m1" });
  const other = ticket({ milestone_id: "m2" });
  const none = ticket();
  const all = [featured, loose, other, none];

  it("matches featured and loose tickets by effective milestone", () => {
    expect(filterTickets(all, { ...EMPTY_FILTERS, milestoneId: "m1" }, [f])).toEqual([featured, loose]);
  });

  it("matches tickets with no milestone", () => {
    expect(filterTickets(all, { ...EMPTY_FILTERS, milestoneId: "none" }, [f])).toEqual([none]);
  });

  it("counts as an active filter", () => {
    expect(EMPTY_FILTERS.milestoneId).toBeNull();
    expect(hasFilters({ ...EMPTY_FILTERS, milestoneId: "m1" })).toBe(true);
  });
});

describe("mergeSaved with milestones", () => {
  it("takes milestone_added_at from the saved row", () => {
    const local = ticket({ title: "local edit" });
    const merged = mergeSaved(local, {
      completed_at: null,
      planned_week: null,
      handed_to_claude_at: null,
      updated_at: "2026-12-11T00:00:00Z",
      milestone_added_at: "2026-12-11T00:00:00Z",
    });
    expect(merged.milestone_added_at).toBe("2026-12-11T00:00:00Z");
    expect(merged.title).toBe("local edit");
  });
});

describe("shortDateFi", () => {
  it("formats an ISO date without leading zeros", () => {
    expect(shortDateFi("2027-01-15")).toBe("15.1.");
    expect(shortDateFi("2026-12-05")).toBe("5.12.");
  });
});

describe("errorText", () => {
  it("translates the shipped-milestone refusal and passes other messages through", () => {
    expect(errorText("milestone is shipped")).toBe("Milestone on jo julkaistu.");
    expect(errorText("something else")).toBe("something else");
  });
});

describe("inShippedMilestone", () => {
  const open = milestone();
  const shipped = milestone({ shipped_at: "2026-12-01T00:00:00Z" });

  it("is true only for a feature whose milestone is shipped", () => {
    expect(inShippedMilestone(feature({ milestone_id: shipped.id }), [open, shipped])).toBe(true);
    expect(inShippedMilestone(feature({ milestone_id: open.id }), [open, shipped])).toBe(false);
    expect(inShippedMilestone(feature({ milestone_id: null }), [open, shipped])).toBe(false);
  });
});
