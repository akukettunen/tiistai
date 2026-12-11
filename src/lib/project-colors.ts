// One colour per meaning for the Projects side. Screens never pick their own
// hex for a status, stage, phase or priority: they look the tone up here, so
// violet means "being worked on" and green means "finished" everywhere.

import type { Countdown, FeatureStage, ProjectPhase, TicketPriority, TicketStatus } from "./projects";

export type Tone = "grey" | "blue" | "violet" | "teal" | "green" | "amber" | "red";

/** strong: dots, bars, icons. tint: chip background. text: text on tint or white. */
export const TONES: Record<Tone, { strong: string; tint: string; text: string }> = {
  grey: { strong: "#8b8998", tint: "#f2f2f7", text: "#4a4858" },
  blue: { strong: "#2f7de1", tint: "#e8f1fd", text: "#1d5fb4" },
  violet: { strong: "#6c63ff", tint: "#eeedff", text: "#5b52e6" },
  teal: { strong: "#0f9d94", tint: "#e3f6f4", text: "#0b6f69" },
  green: { strong: "#16a34a", tint: "#e6f6ec", text: "#15803d" },
  amber: { strong: "#f59e0b", tint: "#fff4dd", text: "#b45309" },
  red: { strong: "#e5484d", tint: "#fdecee", text: "#c62f3a" },
};

// The ramp: grey not started or parked, blue ready, violet being worked on,
// teal being checked, green finished, amber needs a decision.

export const STATUS_TONE: Record<TicketStatus, Tone> = {
  triage: "amber",
  backlog: "grey",
  todo: "blue",
  in_progress: "violet",
  in_review: "teal",
  done: "green",
  cancelled: "grey",
};

export const STAGE_TONE: Record<FeatureStage, Tone> = {
  idea: "grey",
  shaped: "blue",
  planned: "blue",
  building: "violet",
  shipped: "green",
};

export const PHASE_TONE: Record<ProjectPhase, Tone> = {
  idea: "grey",
  building: "violet",
  live: "green",
  on_hold: "amber",
};

/** Normal priority carries no marker. */
export const PRIORITY_TONE: Record<TicketPriority, Tone | null> = {
  low: "grey",
  medium: null,
  high: "amber",
  urgent: "red",
};

/** Red when overdue, amber when due today or within 7 days, otherwise nothing. */
export function milestoneDateTone(value: Countdown): Tone | null {
  if (value.kind === "overdue") return "red";
  if (value.kind === "today") return "amber";
  if (value.kind === "left" && value.days <= 7) return "amber";
  return null;
}

/** Colours offered for areas and labels. None is a status tone, so a tag never reads as a state. */
export const TAG_PALETTE = [
  "#3b82f6",
  "#06b6d4",
  "#14b8a6",
  "#84cc16",
  "#eab308",
  "#f97316",
  "#ec4899",
  "#a855f7",
  "#64748b",
  "#92400e",
];

/** Areas a new project starts with. */
export const DEFAULT_AREAS: { name: string; color: string }[] = [
  { name: "Frontend", color: "#3b82f6" },
  { name: "Backend", color: "#a855f7" },
  { name: "MCP", color: "#f97316" },
  { name: "Docs", color: "#14b8a6" },
];
