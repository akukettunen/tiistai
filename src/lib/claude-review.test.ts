import { describe, expect, it } from "vitest";
import { groupWaiting, sectionOf, waitingSince } from "./claude-review";

describe("sectionOf", () => {
  it("puts questions, reviews and failures in their sections", () => {
    expect(sectionOf("needs_input")).toBe("questions");
    expect(sectionOf("review")).toBe("review");
    expect(sectionOf("failed")).toBe("failed");
  });

  it("leaves out tickets that are not waiting on the user", () => {
    for (const state of ["queued", "running", "merging", "merged", "cancelled", null] as const) {
      expect(sectionOf(state)).toBeNull();
    }
  });
});

describe("waitingSince", () => {
  it("is the latest message time, else the ticket's update time", () => {
    expect(waitingSince({ updated_at: "2026-12-15T10:00:00Z" }, "2026-12-15T09:00:00Z")).toBe("2026-12-15T09:00:00Z");
    expect(waitingSince({ updated_at: "2026-12-15T10:00:00Z" }, undefined)).toBe("2026-12-15T10:00:00Z");
  });
});

describe("groupWaiting", () => {
  it("groups by section, oldest waiting first, and drops the rest", () => {
    const t = (id: string, claude_state: string | null, since: string) =>
      ({ id, claude_state, since }) as { id: string; claude_state: never; since: string };
    const groups = groupWaiting([
      t("a", "review", "2026-12-15T10:00:00Z"),
      t("b", "needs_input", "2026-12-15T11:00:00Z"),
      t("c", "review", "2026-12-15T08:00:00Z"),
      t("d", "running", "2026-12-15T07:00:00Z"),
      t("e", "failed", "2026-12-15T09:00:00Z"),
    ]);
    expect(groups.questions.map((x) => x.id)).toEqual(["b"]);
    expect(groups.review.map((x) => x.id)).toEqual(["c", "a"]);
    expect(groups.failed.map((x) => x.id)).toEqual(["e"]);
  });
});
