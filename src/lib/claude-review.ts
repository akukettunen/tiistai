/** What the Claude review page collects: tickets waiting on the user, by section, oldest first. */
import type { ClaudeState } from "./claude";

export type WaitingSection = "questions" | "review" | "failed";

export const WAITING_STATES: ClaudeState[] = ["needs_input", "review", "failed"];

export function sectionOf(state: ClaudeState | null): WaitingSection | null {
  if (state === "needs_input") return "questions";
  if (state === "review") return "review";
  if (state === "failed") return "failed";
  return null;
}

/** The runner posts a message whenever the state changes; without one, the ticket's last update. */
export function waitingSince(t: { updated_at: string }, lastMessageAt: string | undefined): string {
  return lastMessageAt ?? t.updated_at;
}

export function groupWaiting<T extends { claude_state: ClaudeState | null; since: string }>(
  items: T[],
): Record<WaitingSection, T[]> {
  const groups: Record<WaitingSection, T[]> = { questions: [], review: [], failed: [] };
  for (const item of items) {
    const section = sectionOf(item.claude_state);
    if (section) groups[section].push(item);
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.since.localeCompare(b.since));
  return groups;
}
