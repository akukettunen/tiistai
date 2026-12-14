/** What the Claude review page collects: tickets waiting on the user, by section, oldest first. */
import { DEPLOY_FAILED, DEPLOYED, type ClaudeState } from "./claude";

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

type DeployMessage = { ticket_id: string; body: string; created_at: string };

/** Which deploy a message is about: "web → main" or "main". */
function deployTarget(body: string): string | null {
  const rest = body.startsWith(DEPLOY_FAILED) ? body.slice(DEPLOY_FAILED.length) : body.startsWith(DEPLOYED) ? body.slice(DEPLOYED.length) : null;
  if (rest === null) return null;
  return rest.split(/: | \(/)[0];
}

/** Tickets whose latest deploy of some repo failed, with those failure messages (oldest first). */
export function failedDeploys(messages: DeployMessage[]): Map<string, { body: string; created_at: string }[]> {
  const latest = new Map<string, DeployMessage>();
  for (const m of [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const target = deployTarget(m.body);
    if (target !== null) latest.set(`${m.ticket_id}\u0000${target}`, m);
  }
  const failed = new Map<string, { body: string; created_at: string }[]>();
  for (const m of latest.values()) {
    if (!m.body.startsWith(DEPLOY_FAILED)) continue;
    failed.set(m.ticket_id, [...(failed.get(m.ticket_id) ?? []), { body: m.body, created_at: m.created_at }]);
  }
  return failed;
}
