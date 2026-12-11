import { describe, expect, it } from "vitest";
import {
  DEFAULT_AREAS,
  PHASE_TONE,
  PRIORITY_TONE,
  STAGE_TONE,
  STATUS_TONE,
  TAG_PALETTE,
  TONES,
  milestoneDateTone,
} from "./project-colors";
import { ALL_STATUSES, FEATURE_STAGES, PHASES, PRIORITIES } from "./projects";

describe("project colours", () => {
  it("gives every status, stage, phase and priority a tone", () => {
    for (const s of ALL_STATUSES) expect(TONES[STATUS_TONE[s.id]]).toBeDefined();
    for (const s of FEATURE_STAGES) expect(TONES[STAGE_TONE[s.id]]).toBeDefined();
    for (const p of PHASES) expect(TONES[PHASE_TONE[p.id]]).toBeDefined();
    for (const p of PRIORITIES) expect(p.id in PRIORITY_TONE).toBe(true);
  });

  it("uses one ramp across the three lifecycles", () => {
    expect([STATUS_TONE.in_progress, STAGE_TONE.building, PHASE_TONE.building]).toEqual([
      "violet",
      "violet",
      "violet",
    ]);
    expect([STATUS_TONE.done, STAGE_TONE.shipped, PHASE_TONE.live]).toEqual(["green", "green", "green"]);
    expect(STATUS_TONE.triage).toBe("amber");
  });

  it("colours a milestone date only when it needs attention", () => {
    expect(milestoneDateTone({ kind: "overdue", days: 1 })).toBe("red");
    expect(milestoneDateTone({ kind: "today" })).toBe("amber");
    expect(milestoneDateTone({ kind: "left", days: 7 })).toBe("amber");
    expect(milestoneDateTone({ kind: "left", days: 8 })).toBeNull();
    expect(milestoneDateTone({ kind: "none" })).toBeNull();
  });

  it("keeps tag colours apart from status tones", () => {
    const strong = Object.values(TONES).map((t) => t.strong);
    expect(TAG_PALETTE).toHaveLength(10);
    expect(new Set(TAG_PALETTE).size).toBe(10);
    expect(TAG_PALETTE.some((c) => strong.includes(c))).toBe(false);
    expect(DEFAULT_AREAS.map((a) => a.name)).toEqual(["Frontend", "Backend", "MCP", "Docs"]);
    expect(new Set(DEFAULT_AREAS.map((a) => a.color)).size).toBe(4);
    expect(DEFAULT_AREAS.every((a) => TAG_PALETTE.includes(a.color))).toBe(true);
  });
});
