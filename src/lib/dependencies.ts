/** Tickets a ticket depends on: Claude starts it only once they are done and deployed. */

/** "SUP-3" (any case) → its project key and number; null for anything else (a title search). */
export function parseTicketKey(text: string): { projectKey: string; number: number } | null {
  const match = /^\s*([a-z][a-z0-9]*)-(\d+)\s*$/i.exec(text);
  return match ? { projectKey: match[1].toUpperCase(), number: Number(match[2]) } : null;
}

/** A parent ticket as the picker shows it. */
export type DependencyTicket = { id: string; key: string; title: string; status: string };
