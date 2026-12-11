import { describe, expect, it } from "vitest";
import { GUIDE, PAGE_GUIDE, STATUS_MEANING, TICKET_DIALOG_GUIDE } from "./project-guide";
import { ALL_STATUSES } from "./projects";

describe("project guide", () => {
  it("has text for every thing, page and status", () => {
    for (const g of Object.values(GUIDE)) for (const v of Object.values(g)) expect(v.trim()).not.toBe("");
    for (const p of Object.values(PAGE_GUIDE)) {
      expect(p.title.trim()).not.toBe("");
      expect(p.body.length).toBeGreaterThan(0);
      expect(p.body.length).toBeLessThanOrEqual(5);
    }
    for (const s of ALL_STATUSES) expect(STATUS_MEANING[s.id].trim()).not.toBe("");
    expect(TICKET_DIALOG_GUIDE.examples).toHaveLength(2);
  });

  it("never calls the area 'scope'", () => {
    expect(JSON.stringify([GUIDE, PAGE_GUIDE, TICKET_DIALOG_GUIDE]).toLowerCase()).not.toContain("scope");
  });

  it("says on the plan page where a ticket's milestone comes from", () => {
    expect(PAGE_GUIDE.plan.body.join(" ")).toMatch(/featuren/i);
    expect(PAGE_GUIDE.plan.body.join(" ")).toMatch(/Myöhemmin/);
    expect(PAGE_GUIDE.plan.body.join(" ")).toMatch(/Ideat/);
    expect(PAGE_GUIDE.plan.body.join(" ")).toMatch(/Irtotiketit/);
  });
});
