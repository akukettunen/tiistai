import { describe, expect, it } from "vitest";
import {
  applyChecklistTicks,
  parseProjectRef,
  parseTicketRef,
  planValues,
  splitTagNames,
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
