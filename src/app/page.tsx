import { redirect } from "next/navigation";
import { FrontPage } from "@/components/front-page/front-page";
import {
  ITEM_FIELDS,
  type FrontAutomation,
  type FrontBoard,
  type FrontGroup,
  type FrontItem,
} from "@/components/front-page/types";
import { FRONT_TICKET_FIELDS, plannedTicketFilter, ticketColumn, type FrontTicket } from "@/lib/front-tickets";
import { todayIso, weekStart, type PlanningColumn } from "@/lib/planning";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) redirect("/auth");

  const today = todayIso();
  const [boards, columns, groups, items, automations, tickets] = await Promise.all([
    supabase
      .from("boards")
      .select("id, name, color, position")
      .is("archived_at", null)
      .order("position")
      .order("created_at"),
    supabase.from("board_columns").select("*").order("position"),
    supabase.from("board_groups").select("id, board_id, name, position").order("position"),
    // Every item: the kanban's "Kaikki" column lists all open items across boards.
    supabase.from("items").select(ITEM_FIELDS).order("position").range(0, 4999),
    supabase
      .from("board_automations")
      .select("board_id, trigger_column_id, trigger_value, target_group_id, enabled"),
    // Planned tickets of active projects, up to this week; older ones matter only while unfinished.
    supabase
      .from("tickets")
      .select(FRONT_TICKET_FIELDS)
      .not("planned_week", "is", null)
      .lte("planned_week", weekStart(today))
      .neq("status", "cancelled")
      .or(plannedTicketFilter(weekStart(today)))
      .neq("project.phase", "on_hold")
      .is("project.archived_at", null)
      .order("position")
      .range(0, 999),
  ]);

  const loadError =
    boards.error?.message ??
    columns.error?.message ??
    groups.error?.message ??
    items.error?.message ??
    automations.error?.message ??
    tickets.error?.message ??
    null;

  return (
    <FrontPage
      data={{
        userId: authData.user.id,
        today,
        boards: (boards.data ?? []) as FrontBoard[],
        groups: (groups.data ?? []) as FrontGroup[],
        columns: (columns.data ?? []) as PlanningColumn[],
        items: (items.data ?? []) as FrontItem[],
        automations: (automations.data ?? []) as FrontAutomation[],
        tickets: ((tickets.data ?? []) as unknown as FrontTicket[]).filter((t) => ticketColumn(t, today) !== null),
        loadError,
      }}
    />
  );
}
