import type { createClient } from "@/lib/supabase/client";
import { failedDeploys } from "./claude-review";

/** How far back a failed deploy still shows on the Claude page. */
export const DEPLOY_FAILURE_DAYS = 3;

/** Tickets whose latest deploy of some repo failed in the last few days, with the runner's failure messages. */
export async function fetchFailedDeploys(supabase: ReturnType<typeof createClient>) {
  const since = new Date(Date.now() - DEPLOY_FAILURE_DAYS * 24 * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from("ticket_messages")
    .select("ticket_id, body, created_at")
    .eq("author", "runner")
    .like("body", "Julkais%")
    .gte("created_at", since);
  if (error) return { error: error.message, failed: new Map<string, { body: string; created_at: string }[]>() };
  return { error: null, failed: failedDeploys((data ?? []) as { ticket_id: string; body: string; created_at: string }[]) };
}
