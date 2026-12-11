import { describe, expect, it } from "vitest";
import {
  BOARD_STATUSES,
  EMPTY_FILTERS,
  defaultTab,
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
  type Feature,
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
    branch: "",
    pr_url: "",
    planned_week: null,
    planned_day: null,
    completed_at: null,
    position: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    tag_ids: [],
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

describe("defaultTab", () => {
  it("opens live projects on tickets and the rest on features", () => {
    expect(defaultTab("live")).toBe("tickets");
    expect(defaultTab("building")).toBe("features");
    expect(defaultTab("idea")).toBe("features");
    expect(defaultTab("on_hold")).toBe("features");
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
    owner_id: "o",
    project_id: "p",
    title: "F",
    description: { type: "doc", content: [] },
    stage: "building",
    scope: "must",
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
