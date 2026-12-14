import { describe, expect, it } from "vitest";
import {
  applyChecklistTicks,
  describeChecklist,
  describeClaude,
  describeTicketTags,
  nextTicketTagIds,
  parseProjectRef,
  parseTicketRef,
  planTags,
  planValues,
  splitTagNames,
  toChecklist,
  toRichText,
} from "./project-helpers";

const UUID = "3f2b8c1e-6a4d-4f0b-9c2e-1a2b3c4d5e6f";
const p = (text?: string) => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });

describe("toRichText", () => {
  it("stores a plain string as one paragraph per line, keeping blank lines", () => {
    expect(toRichText("a\n\nb")).toEqual({ type: "doc", content: [p("a"), p(), p("b")] });
    expect(toRichText("a\r\nb")).toEqual({ type: "doc", content: [p("a"), p("b")] });
  });

  it("stores an empty string as one empty paragraph", () => {
    expect(toRichText("")).toEqual({ type: "doc", content: [p()] });
  });

  it("passes a Tiptap doc through unchanged", () => {
    const doc = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "x" }] }] };
    expect(toRichText(doc)).toBe(doc);
  });

  it("rejects anything else", () => {
    for (const bad of [{ type: "paragraph" }, { type: "doc" }, { type: "doc", content: "x" }, [], 5, null, undefined]) {
      expect(() => toRichText(bad)).toThrow("description must be a string or a Tiptap doc");
    }
  });
});

describe("parseTicketRef", () => {
  it("reads a uuid or a key", () => {
    expect(parseTicketRef(UUID)).toEqual({ id: UUID });
    expect(parseTicketRef(" epe-12 ")).toEqual({ key: "EPE", number: 12 });
  });

  it("rejects other input", () => {
    for (const bad of ["EPE", "12", "EPE-0", ""]) expect(() => parseTicketRef(bad)).toThrow(/ticket/i);
  });
});

describe("parseProjectRef", () => {
  it("reads a uuid or a key", () => {
    expect(parseProjectRef(UUID)).toEqual({ id: UUID });
    expect(parseProjectRef(" epe ")).toEqual({ key: "EPE" });
  });

  it("rejects other input", () => {
    for (const bad of ["E", "TOOLONG", "E1", ""]) expect(() => parseProjectRef(bad)).toThrow(/project/i);
  });
});

describe("splitTagNames", () => {
  const existing = [
    { id: "t1", name: "Backend" },
    { id: "t2", name: "ui" },
  ];

  it("matches existing tags regardless of case and lists the rest to create", () => {
    expect(splitTagNames(["backend", " UI ", "Uusi"], existing)).toEqual({ ids: ["t1", "t2"], create: ["Uusi"] });
  });

  it("drops empties and duplicates, first spelling wins", () => {
    expect(splitTagNames(["", "  ", "Uusi", "uusi", "BACKEND", "backend"], existing)).toEqual({
      ids: ["t1"],
      create: ["Uusi"],
    });
  });

  it("rejects a name over 40 characters", () => {
    expect(() => splitTagNames(["x".repeat(41)], existing)).toThrow(/40/);
  });
});

describe("applyChecklistTicks", () => {
  const list = [
    { text: "Testattu tuotannossa", done: false },
    { text: "Changelog", done: true },
  ];

  it("ticks by index or by text without changing the input", () => {
    const next = applyChecklistTicks(list, [
      { item: 0, done: true },
      { item: " changelog ", done: false },
    ]);
    expect(next).toEqual([
      { text: "Testattu tuotannossa", done: true },
      { text: "Changelog", done: false },
    ]);
    expect(list[0].done).toBe(false);
  });

  it("names the items when one is unknown", () => {
    expect(() => applyChecklistTicks(list, [{ item: 2, done: true }])).toThrow(/Testattu tuotannossa/);
    expect(() => applyChecklistTicks(list, [{ item: "nope", done: true }])).toThrow(/Changelog/);
  });

  it("refuses text that matches two items", () => {
    const twice = [...list, { text: "changelog", done: false }];
    expect(() => applyChecklistTicks(twice, [{ item: "Changelog", done: true }])).toThrow(/ambiguous/i);
  });
});

describe("planValues", () => {
  it("derives the week from the day", () => {
    expect(planValues({ planned_day: "2026-12-09" })).toEqual({ planned_day: "2026-12-09", planned_week: "2026-12-07" });
  });

  it("normalises a week to its Monday", () => {
    expect(planValues({ planned_week: "2026-12-10" })).toEqual({ planned_week: "2026-12-07" });
  });

  it("clears the day only, or both", () => {
    expect(planValues({ planned_day: null })).toEqual({ planned_day: null });
    expect(planValues({ planned_day: null, planned_week: null })).toEqual({ planned_day: null, planned_week: null });
  });

  it("rejects a day outside the given week, clearing the week under a day, and no input", () => {
    expect(() => planValues({ planned_day: "2026-12-09", planned_week: "2026-12-14" })).toThrow(/not in the week/);
    expect(() => planValues({ planned_day: "2026-12-09", planned_week: null })).toThrow(/cannot be cleared/);
    expect(() => planValues({})).toThrow("Give planned_day and/or planned_week.");
  });
});

describe("planValues with the row's current day", () => {
  it("clears a day that lies outside the newly planned week", () => {
    expect(planValues({ planned_week: "2026-12-14" }, "2026-12-09")).toEqual({ planned_week: "2026-12-14", planned_day: null });
  });

  it("keeps a day inside the planned week, and ignores the current day when a day is given", () => {
    expect(planValues({ planned_week: "2026-12-08" }, "2026-12-09")).toEqual({ planned_week: "2026-12-07" });
    expect(planValues({ planned_day: "2026-12-15" }, "2026-12-09")).toEqual({ planned_day: "2026-12-15", planned_week: "2026-12-14" });
    expect(planValues({ planned_week: null }, "2026-12-09")).toEqual({ planned_week: null });
  });
});

describe("planTags", () => {
  const existing = [
    { id: "a1", name: "Frontend", kind: "area" as const },
    { id: "l1", name: "ui", kind: "label" as const },
  ];

  it("creates an unknown name with the kind of the list it came in", () => {
    expect(planTags({ labels: ["Uusi"], areas: ["MCP"] }, existing)).toEqual({
      ids: [],
      create: [
        { name: "MCP", kind: "area" },
        { name: "Uusi", kind: "label" },
      ],
    });
  });

  it("keeps the kind of a name that already exists, whichever list names it", () => {
    expect(planTags({ labels: ["frontend"], areas: ["UI", "Docs"] }, existing)).toEqual({
      ids: ["l1", "a1"],
      create: [{ name: "Docs", kind: "area" }],
    });
  });

  it("drops empties and duplicates within a list", () => {
    expect(planTags({ labels: ["", "Uusi", "uusi"], areas: [" mcp ", "MCP"] }, existing)).toEqual({
      ids: [],
      create: [
        { name: "mcp", kind: "area" },
        { name: "Uusi", kind: "label" },
      ],
    });
  });

  it("refuses a new name given as both an area and a label", () => {
    expect(() => planTags({ labels: ["MCP"], areas: ["mcp"] }, existing)).toThrow(/both an area and a label/);
    // An existing name has one kind already, so naming it twice is harmless.
    expect(planTags({ labels: ["Frontend"], areas: ["frontend"] }, existing)).toEqual({ ids: ["a1"], create: [] });
  });

  it("rejects a name over 40 characters", () => {
    expect(() => planTags({ labels: [], areas: ["x".repeat(41)] }, existing)).toThrow(/40/);
  });
});

describe("nextTicketTagIds", () => {
  const tags = [
    { id: "a1", kind: "area" as const },
    { id: "a2", kind: "area" as const },
    { id: "l1", kind: "label" as const },
    { id: "l2", kind: "label" as const },
  ];

  it("replaces only the kinds that were given", () => {
    expect(nextTicketTagIds(["a1", "l1"], ["l2"], { labels: true, areas: false }, tags).sort()).toEqual(["a1", "l2"]);
    expect(nextTicketTagIds(["a1", "l1"], ["a2"], { labels: false, areas: true }, tags).sort()).toEqual(["a2", "l1"]);
    expect(nextTicketTagIds(["a1", "l1"], [], { labels: true, areas: true }, tags)).toEqual([]);
  });

  it("adds a resolved tag of the other kind without clearing that kind", () => {
    // tags: ["Frontend"] where Frontend is an area: labels are replaced (by nothing), the area is added.
    expect(nextTicketTagIds(["a1", "l1"], ["a2"], { labels: true, areas: false }, tags).sort()).toEqual(["a1", "a2"]);
  });

  it("lists each id once and keeps a current tag that no longer exists out", () => {
    expect(nextTicketTagIds(["a1", "gone"], ["a1"], { labels: true, areas: false }, tags)).toEqual(["a1"]);
  });
});

describe("describeTicketTags", () => {
  const tags = new Map([
    ["a1", { name: "MCP", kind: "area" as const }],
    ["a2", { name: "Backend", kind: "area" as const }],
    ["l1", { name: "ui", kind: "label" as const }],
  ]);

  it("separates areas from labels, each sorted by name, skipping unknown ids", () => {
    expect(describeTicketTags(["l1", "a1", "gone", "a2"], tags)).toEqual({ areas: ["Backend", "MCP"], tags: ["ui"] });
    expect(describeTicketTags([], tags)).toEqual({ areas: [], tags: [] });
  });
});

describe("describeChecklist", () => {
  it("numbers the todos and drops malformed entries", () => {
    expect(describeChecklist([{ text: "a", done: true }, { text: 5 }, "x", { text: "b", done: false }])).toEqual([
      { index: 0, text: "a", done: true },
      { index: 1, text: "b", done: false },
    ]);
    expect(describeChecklist(null)).toEqual([]);
    expect(describeChecklist(undefined)).toEqual([]);
  });
});

describe("toChecklist", () => {
  it("trims the text and keeps only text and done", () => {
    expect(toChecklist([{ text: " Testit ", done: true }, { text: "Docs", done: false }])).toEqual([
      { text: "Testit", done: true },
      { text: "Docs", done: false },
    ]);
    expect(toChecklist([])).toEqual([]);
  });

  it("rejects anything that is not an array of { text, done }", () => {
    const bad: unknown[] = [
      "x",
      { text: "a", done: true },
      [{ text: "a" }],
      [{ text: "a", done: "yes" }],
      [{ text: 1, done: true }],
      [{ text: "   ", done: false }],
      ["a"],
      [null],
      [{ text: "x".repeat(201), done: false }],
      Array.from({ length: 51 }, () => ({ text: "a", done: false })),
    ];
    for (const value of bad) expect(() => toChecklist(value), JSON.stringify(value)?.slice(0, 40)).toThrow(/checklist/);
  });
});

describe("describeClaude", () => {
  const none = {
    claude_state: null,
    claude_input_kind: null,
    claude_model: null,
    claude_cost_cap: null,
    claude_paused_until: null,
  } as const;
  const run = (cost: number, tokens: number) => ({
    input_tokens: tokens,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: cost,
  });

  it("is null for a ticket Claude has not touched", () => {
    expect(describeClaude(none, [])).toBeNull();
  });

  it("sums usage across runs", () => {
    const described = describeClaude(
      { ...none, claude_state: "review", claude_model: "claude-opus-5-5", claude_cost_cap: 10 },
      [run(1.25, 1000), run(0.75, 500)],
    );
    expect(described).toMatchObject({
      state: "review",
      model: "claude-opus-5-5",
      cost_cap: 10,
      usage: { runs: 2, tokens: 1500, cost_usd: 2 },
    });
  });

  it("leaves usage out when runs were not loaded", () => {
    expect(describeClaude({ ...none, claude_state: "queued" }, null)).not.toHaveProperty("usage");
  });
});
