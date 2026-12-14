import { describe, expect, it } from "vitest";
import { DEPLOY_FAILED, DEPLOYED } from "./claude";
import { failedDeploys, groupWaiting, sectionOf, waitingSince } from "./claude-review";

describe("failedDeploys", () => {
  const m = (ticket_id: string, body: string, created_at: string) => ({ ticket_id, body, created_at });
  it("a ticket whose latest deploy of a repo failed is listed with that message", () => {
    const failed = failedDeploys([
      m("t1", `${DEPLOY_FAILED}web → main: Amplify-ajo 4 päättyi tilaan FAILED.`, "2026-12-15T10:05:00Z"),
      m("t1", `${DEPLOYED}backend → prod (Amplify, 3 min)`, "2026-12-15T10:06:00Z"),
      m("t2", `${DEPLOY_FAILED}main: Amplify-ajo 5 päättyi tilaan FAILED.`, "2026-12-15T10:00:00Z"),
      m("t2", `${DEPLOYED}main (Amplify, 2 min)`, "2026-12-15T10:20:00Z"),
      m("t3", "Yhdistetty mainiin abc", "2026-12-15T10:00:00Z"),
    ]);
    expect([...failed.keys()]).toEqual(["t1"]);
    expect(failed.get("t1")).toEqual([
      { body: `${DEPLOY_FAILED}web → main: Amplify-ajo 4 päättyi tilaan FAILED.`, created_at: "2026-12-15T10:05:00Z" },
    ]);
  });
});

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
