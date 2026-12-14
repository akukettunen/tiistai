import { describe, expect, it } from "vitest";
import { NO_CLAUDE } from "./claude";
import {
  canDragFeature,
  checklistProgress,
  defaultTab,
  featureAreaIds,
  featureDropPatch,
  featureOptionGroups,
  titlesFromList,
  isEmptyDoc,
  isExpanded,
  liveTagIds,
  type ChecklistItem,
  milestoneProgress,
  nowSummary,
  parseTab,
  planSections,
  tagsOfKind,
  textToDoc,
  type Feature,
  type Milestone,
  type Tag,
  type Ticket,
} from "./projects";

let seq = 0;
function ticket(patch: Partial<Ticket> = {}): Ticket {
  seq += 1;
  return {
    id: `t${seq}`,
    owner_id: "o",
    project_id: "p",
    ...NO_CLAUDE,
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
    tag_ids: [],
    checklist: [],
    ...patch,
  };
}

function feature(patch: Partial<Feature> = {}): Feature {
  seq += 1;
  return {
    id: `f${seq}`,
    owner_id: "o",
    project_id: "p",
    title: `Feature ${seq}`,
    description: { type: "doc", content: [] },
    stage: "planned",
    scope: "must",
    milestone_id: null,
    area_ids: [],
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

function tag(patch: Partial<Tag> = {}): Tag {
  seq += 1;
  return {
    id: `g${seq}`,
    owner_id: "o",
    project_id: "p",
    name: `Tag ${seq}`,
    color: "#64748b",
    kind: "label",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...patch,
  };
}

describe("project tabs", () => {
  it("opens the plan for the old roadmap and features links", () => {
    expect(parseTab("roadmap")).toBe("plan");
    expect(parseTab("features")).toBe("plan");
    expect(parseTab("plan")).toBe("plan");
    expect(parseTab("tickets")).toBe("tickets");
  });

  it("opens the notes page", () => {
    expect(parseTab("notes")).toBe("notes");
  });

  it("never opens a project on the notes page by default", () => {
    expect(defaultTab("idea")).not.toBe("notes");
  });

  it("returns null for anything else", () => {
    expect(parseTab(undefined)).toBeNull();
    expect(parseTab("x")).toBeNull();
  });

  it("opens live projects on tickets and the rest on the plan", () => {
    expect(defaultTab("live")).toBe("tickets");
    expect(defaultTab("building")).toBe("plan");
    expect(defaultTab("idea")).toBe("plan");
    expect(defaultTab("on_hold")).toBe("plan");
  });
});

describe("planSections", () => {
  it("is empty for an empty project", () => {
    expect(planSections([], [], [])).toEqual({
      milestones: [],
      later: [],
      ideas: [],
      shipped: { milestones: [], features: [] },
    });
  });

  it("lists open milestones dated first and keeps shipped ones apart", () => {
    const undated = milestone();
    const dated = milestone({ target_date: "2027-01-15" });
    const shipped = milestone({ shipped_at: "2026-12-01T00:00:00Z" });
    const result = planSections([undated, shipped, dated], [], []);
    expect(result.milestones.map((s) => s.milestone.id)).toEqual([dated.id, undated.id]);
    expect(result.shipped.milestones.map((m) => m.id)).toEqual([shipped.id]);
  });

  it("sorts milestone-less features into later, ideas and shipped", () => {
    const open = milestone();
    const shaped = feature({ stage: "shaped" });
    const building = feature({ stage: "building" });
    const idea = feature({ stage: "idea" });
    const shippedLoose = feature({ stage: "shipped" });
    const shippedInOpen = feature({ stage: "shipped", milestone_id: open.id });
    const result = planSections([open], [shaped, building, idea, shippedLoose, shippedInOpen], []);
    expect(result.later.map((r) => r.feature.id).sort()).toEqual([shaped.id, building.id].sort());
    expect(result.ideas.map((r) => r.feature.id)).toEqual([idea.id]);
    expect(result.shipped.features.map((f) => f.id)).toEqual([shippedLoose.id]);
    expect(result.milestones[0].features.map((r) => r.feature.id)).toEqual([shippedInOpen.id]);
  });

  it("puts must features before nice ones, then by position", () => {
    const open = milestone();
    const nice = feature({ milestone_id: open.id, scope: "nice", position: 0 });
    const must = feature({ milestone_id: open.id, scope: "must", position: 5 });
    const result = planSections([open], [nice, must], []);
    expect(result.milestones[0].features.map((r) => r.feature.id)).toEqual([must.id, nice.id]);
  });

  it("leaves cancelled tickets out of rows and progress", () => {
    const open = milestone();
    const f = feature({ milestone_id: open.id });
    const done = ticket({ feature_id: f.id, status: "done", position: 1 });
    const todo = ticket({ feature_id: f.id, position: 0 });
    const cancelled = ticket({ feature_id: f.id, status: "cancelled" });
    const row = planSections([open], [f], [done, todo, cancelled]).milestones[0].features[0];
    expect(row.tickets.map((t) => t.id)).toEqual([todo.id, done.id]);
    expect(row.progress).toEqual({ done: 1, total: 2 });
    expect(row.unbroken).toBe(false);
  });

  it("flags a must feature with no live tickets only inside a milestone", () => {
    const open = milestone();
    const inMilestone = feature({ milestone_id: open.id, scope: "must" });
    const later = feature({ stage: "shaped", scope: "must" });
    const cancelled = ticket({ feature_id: inMilestone.id, status: "cancelled" });
    const result = planSections([open], [inMilestone, later], [cancelled]);
    expect(result.milestones[0].features[0].unbroken).toBe(true);
    expect(result.later[0].unbroken).toBe(false);
  });

  it("shows a feature's tickets under it in Myöhemmin", () => {
    const f = feature({ stage: "shaped" });
    const t = ticket({ feature_id: f.id });
    expect(planSections([], [f], [t]).later[0].tickets.map((x) => x.id)).toEqual([t.id]);
  });

  it("lists loose tickets under their milestone and leaves unattached ones out", () => {
    const open = milestone();
    const loose = ticket({ milestone_id: open.id });
    const cancelledLoose = ticket({ milestone_id: open.id, status: "cancelled" });
    const unattached = ticket();
    const result = planSections([open], [], [loose, cancelledLoose, unattached]);
    expect(result.milestones[0].looseTickets.map((t) => t.id)).toEqual([loose.id]);
    expect(JSON.stringify(result)).not.toContain(`"${unattached.id}"`);
  });
});

describe("feature drag and drop", () => {
  it("does not let shipped features be dragged", () => {
    expect(canDragFeature({ stage: "shipped" })).toBe(false);
    expect(canDragFeature({ stage: "building" })).toBe(true);
  });

  it("does nothing when dropped where it already is", () => {
    expect(featureDropPatch({ milestone_id: "a", stage: "planned" }, { kind: "milestone", id: "a" })).toEqual({
      patch: null,
      redirected: false,
    });
    expect(featureDropPatch({ milestone_id: null, stage: "shaped" }, { kind: "later" })).toEqual({
      patch: null,
      redirected: false,
    });
    expect(featureDropPatch({ milestone_id: null, stage: "idea" }, { kind: "ideas" })).toEqual({
      patch: null,
      redirected: false,
    });
  });

  it("assigns the milestone it is dropped on", () => {
    expect(featureDropPatch({ milestone_id: "a", stage: "planned" }, { kind: "milestone", id: "b" })).toEqual({
      patch: { milestone_id: "b" },
      redirected: false,
    });
    expect(featureDropPatch({ milestone_id: null, stage: "idea" }, { kind: "milestone", id: "b" })).toEqual({
      patch: { milestone_id: "b" },
      redirected: false,
    });
  });

  it("shapes an idea dropped on Myöhemmin and unassigns a planned feature", () => {
    expect(featureDropPatch({ milestone_id: null, stage: "idea" }, { kind: "later" })).toEqual({
      patch: { stage: "shaped" },
      redirected: false,
    });
    expect(featureDropPatch({ milestone_id: "a", stage: "planned" }, { kind: "later" })).toEqual({
      patch: { milestone_id: null },
      redirected: false,
    });
  });

  it("turns a feature back into an idea when dropped on Ideat", () => {
    expect(featureDropPatch({ milestone_id: "a", stage: "planned" }, { kind: "ideas" })).toEqual({
      patch: { milestone_id: null, stage: "idea" },
      redirected: false,
    });
    expect(featureDropPatch({ milestone_id: null, stage: "shaped" }, { kind: "ideas" })).toEqual({
      patch: { milestone_id: null, stage: "idea" },
      redirected: false,
    });
  });

  it("sends a feature being built to Myöhemmin instead of Ideat", () => {
    expect(featureDropPatch({ milestone_id: "a", stage: "building" }, { kind: "ideas" })).toEqual({
      patch: { milestone_id: null },
      redirected: true,
    });
    expect(featureDropPatch({ milestone_id: null, stage: "building" }, { kind: "ideas" })).toEqual({
      patch: null,
      redirected: true,
    });
  });
});

describe("nowSummary", () => {
  it("reports the next open milestone and counts work in flight", () => {
    const later = milestone({ target_date: "2027-03-01" });
    const next = milestone({ target_date: "2027-01-15" });
    const f = feature({ milestone_id: next.id });
    const tickets = [
      ticket({ feature_id: f.id, status: "done" }),
      ticket({ feature_id: f.id, status: "in_progress" }),
      ticket({ status: "in_progress" }),
      ticket({ status: "triage" }),
      ticket({ status: "triage" }),
    ];
    const result = nowSummary([later, next], [f], tickets);
    expect(result.milestone?.id).toBe(next.id);
    expect(result.progress).toEqual(milestoneProgress(next, [f], tickets));
    expect(result.inProgress).toBe(2);
    expect(result.triage).toBe(2);
  });

  it("has no milestone when none is open", () => {
    const shipped = milestone({ shipped_at: "2026-12-01T00:00:00Z" });
    const result = nowSummary([shipped], [], [ticket({ status: "triage" })]);
    expect(result.milestone).toBeNull();
    expect(result.progress).toBeNull();
    expect(result.triage).toBe(1);
  });
});

describe("isExpanded", () => {
  it("uses the saved toggle when there is one for that id", () => {
    expect(isExpanded(null, "a", true)).toBe(true);
    expect(isExpanded(undefined, "a", false)).toBe(false);
    expect(isExpanded({ a: false }, "a", true)).toBe(false);
    expect(isExpanded({ gone: false }, "a", true)).toBe(true);
  });
});

describe("areas", () => {
  it("splits tags by kind", () => {
    const area = tag({ kind: "area" });
    const label = tag();
    expect(tagsOfKind([area, label], "area")).toEqual([area]);
    expect(tagsOfKind([area, label], "label")).toEqual([label]);
  });

  it("collects a feature's areas from its live tickets", () => {
    const frontend = tag({ kind: "area" });
    const mcp = tag({ kind: "area" });
    const docs = tag({ kind: "area" });
    const label = tag();
    const tickets = [
      ticket({ feature_id: "f", tag_ids: [mcp.id, label.id] }),
      ticket({ feature_id: "f", tag_ids: [frontend.id, mcp.id] }),
      ticket({ feature_id: "f", status: "cancelled", tag_ids: [docs.id] }),
      ticket({ feature_id: "other", tag_ids: [docs.id] }),
    ];
    expect(featureAreaIds({ id: "f", area_ids: [] }, tickets, [frontend, mcp, docs, label])).toEqual([frontend.id, mcp.id]);
  });
});

describe("featureAreaIds with the feature's own areas", () => {
  const frontend = tag({ id: "fe", name: "Frontend", kind: "area" });
  const mcp = tag({ id: "mcp", name: "MCP", kind: "area" });
  const label = tag({ id: "lb", name: "kiire", kind: "label" });
  const tags = [frontend, mcp, label];

  it("shows areas set on a feature that has no tickets yet", () => {
    expect(featureAreaIds({ id: "f", area_ids: ["mcp"] }, [], tags)).toEqual(["mcp"]);
  });

  it("joins its own areas with its tickets' areas, each once", () => {
    const tickets = [ticket({ feature_id: "f", tag_ids: ["fe", "mcp"] })];
    expect(featureAreaIds({ id: "f", area_ids: ["mcp"] }, tickets, tags)).toEqual(["fe", "mcp"]);
  });

  it("ignores ids that are deleted, are labels now, or are missing altogether", () => {
    expect(featureAreaIds({ id: "f", area_ids: ["gone", "lb"] }, [], tags)).toEqual([]);
    expect(featureAreaIds({ id: "f", area_ids: undefined as unknown as string[] }, [], tags)).toEqual([]);
  });
});

describe("featureOptionGroups", () => {
  const m1 = milestone({ id: "m1", name: "v1", target_date: "2027-01-01" });
  const m2 = milestone({ id: "m2", name: "v2", target_date: "2027-02-01" });
  const shipped = milestone({ id: "m0", name: "v0", shipped_at: "2026-11-01T00:00:00Z" });
  const a = feature({ id: "a", title: "A", milestone_id: "m1" });
  const b = feature({ id: "b", title: "B", milestone_id: "m2" });
  const later = feature({ id: "l", title: "L", milestone_id: null, stage: "shaped" });
  const idea = feature({ id: "i", title: "I", milestone_id: null, stage: "idea" });
  const old = feature({ id: "o", title: "O", milestone_id: "m0", stage: "shipped" });
  const all = [a, b, later, idea, old];
  const labels = (groups: { label: string; features: Feature[] }[]) =>
    groups.map((group) => `${group.label}: ${group.features.map((f) => f.title).join(",")}`);

  it("groups by milestone, then Myöhemmin, then Ideat, leaving out shipped milestones", () => {
    expect(labels(featureOptionGroups(all, [m1, m2, shipped], null, null))).toEqual([
      "v1: A",
      "v2: B",
      "Myöhemmin: L",
      "Ideat: I",
    ]);
  });

  it("puts the ticket's milestone first", () => {
    expect(labels(featureOptionGroups(all, [m1, m2, shipped], null, "m2"))[0]).toBe("v2: B");
  });

  it("keeps the current feature listed even when its milestone has shipped", () => {
    expect(labels(featureOptionGroups(all, [m1, m2, shipped], "o", null))).toContain("v0 (julkaistu): O");
  });

  it("has no empty groups", () => {
    expect(featureOptionGroups([a], [m1, m2], null, null)).toHaveLength(1);
  });
});

describe("titlesFromList", () => {
  it("takes one title per non-empty line", () => {
    expect(titlesFromList("Haku\n\n  Suodatus  \nVienti")).toEqual(["Haku", "Suodatus", "Vienti"]);
  });

  it("strips list markers and checkboxes", () => {
    expect(titlesFromList("- Haku\n* Suodatus\n• Vienti\n1. Raportit\n2) Kartta\n- [ ] Ilmoitukset\n[x] Tuonti")).toEqual([
      "Haku",
      "Suodatus",
      "Vienti",
      "Raportit",
      "Kartta",
      "Ilmoitukset",
      "Tuonti",
    ]);
  });

  it("keeps a leading number that is part of the title", () => {
    expect(titlesFromList("2026 kauden tilastot\n3D-kenttä")).toEqual(["2026 kauden tilastot", "3D-kenttä"]);
  });

  it("drops repeats within the list, whatever the case", () => {
    expect(titlesFromList("Haku\nhaku\nHaku ")).toEqual(["Haku"]);
  });

  it("drops titles that already exist", () => {
    expect(titlesFromList("Haku\nVienti", ["haku"])).toEqual(["Vienti"]);
  });

  it("cuts a title at 240 characters", () => {
    expect(titlesFromList("a".repeat(300))[0]).toHaveLength(240);
  });

  it("gives nothing for empty text or bare markers", () => {
    expect(titlesFromList("  \n-\n1.\n")).toEqual([]);
  });
});

describe("checklistProgress", () => {
  it("is null for a ticket with no todos", () => {
    expect(checklistProgress([])).toBeNull();
  });

  it("counts checked todos", () => {
    const item = (done: boolean) => ({ text: "x", done });
    expect(checklistProgress([item(true), item(true), item(true), item(false)])).toEqual({ done: 3, total: 4 });
    expect(checklistProgress([item(false)])).toEqual({ done: 0, total: 1 });
  });
});

describe("checklistProgress with bad data", () => {
  it("treats a missing or non-array checklist as no todos", () => {
    expect(checklistProgress(undefined as unknown as ChecklistItem[])).toBeNull();
    expect(checklistProgress({} as unknown as ChecklistItem[])).toBeNull();
  });

  it("skips entries that are not todos", () => {
    const rows = [null, { text: "a", done: true }, "x"] as unknown as ChecklistItem[];
    expect(checklistProgress(rows)).toEqual({ done: 1, total: 1 });
    expect(checklistProgress([null] as unknown as ChecklistItem[])).toBeNull();
  });
});

describe("featureDropPatch from a milestone to Myöhemmin", () => {
  it("shapes an idea-stage feature so it lands in Myöhemmin, not Ideat", () => {
    expect(featureDropPatch({ milestone_id: "m1", stage: "idea" }, { kind: "later" })).toEqual({
      patch: { milestone_id: null, stage: "shaped" },
      redirected: false,
    });
  });

  it("leaves other stages to the database", () => {
    expect(featureDropPatch({ milestone_id: "m1", stage: "planned" }, { kind: "later" })).toEqual({
      patch: { milestone_id: null },
      redirected: false,
    });
  });
});

describe("liveTagIds", () => {
  const tags = [tag({ id: "a", kind: "area" }), tag({ id: "b", kind: "label" })];

  it("keeps only ids that still exist with the wanted kind", () => {
    expect(liveTagIds(["a", "b", "gone"], tags, "area")).toEqual(["a"]);
    expect(liveTagIds(["a", "b"], tags, "label")).toEqual(["b"]);
    expect(liveTagIds([], tags, "area")).toEqual([]);
  });
});

describe("isEmptyDoc", () => {
  it("is true for a document with no text", () => {
    expect(isEmptyDoc({ type: "doc", content: [] })).toBe(true);
    expect(isEmptyDoc({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true);
    expect(isEmptyDoc({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "  " }] }] })).toBe(
      true,
    );
  });

  it("is false once any nested node has text", () => {
    expect(isEmptyDoc(textToDoc("a"))).toBe(false);
    expect(
      isEmptyDoc({
        type: "doc",
        content: [
          {
            type: "bulletList",
            content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }] }],
          },
        ],
      }),
    ).toBe(false);
  });
});

describe("textToDoc", () => {
  it("gives one empty paragraph for no text", () => {
    expect(textToDoc("")).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
    expect(textToDoc("  \n ")).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("makes one paragraph per non-empty line", () => {
    expect(textToDoc("a\n\n b ")).toEqual({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }] },
        { type: "paragraph", content: [{ type: "text", text: "b" }] },
      ],
    });
  });
});
