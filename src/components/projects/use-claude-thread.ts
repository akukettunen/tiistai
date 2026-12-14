"use client";

import { useEffect, useMemo, useState } from "react";
import { usageTotals, type TicketMessage, type TicketRun } from "@/lib/claude";
import { createClient } from "@/lib/supabase/client";

/**
 * A ticket's Claude runs and messages. Reads once, then every 3 s while
 * `active` (Claude is working on it), so the report shows up on its own.
 */
export function useClaudeThread(ticketId: string, active: boolean) {
  const supabase = useMemo(() => createClient(), []);
  const [runs, setRuns] = useState<TicketRun[]>([]);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  // A change of state (e.g. running → review) is when the report lands: read again then too.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [runRows, messageRows] = await Promise.all([
        supabase.from("ticket_runs").select("*").eq("ticket_id", ticketId).order("started_at"),
        supabase.from("ticket_messages").select("*").eq("ticket_id", ticketId).order("created_at"),
      ]);
      if (cancelled) return;
      if (!runRows.error) setRuns((runRows.data ?? []) as TicketRun[]);
      if (!messageRows.error) setMessages((messageRows.data ?? []) as TicketMessage[]);
    }
    void load();
    if (!active) return () => void (cancelled = true);
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [supabase, ticketId, active, tick]);

  const totals = useMemo(() => usageTotals(runs), [runs]);
  return { runs, messages, totals, refresh: () => setTick((n) => n + 1) };
}
