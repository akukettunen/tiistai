import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { fail, ok, throwDb } from "@/lib/mcp/result";
import {
  ITEM_FIELDS,
  db,
  describeItem,
  fetchAll,
  isoDate,
  loadContext,
  owned,
  uuid,
  type ItemRow,
} from "@/lib/mcp/common";
import {
  FRONT_TICKET_FIELDS,
  isTicketDone,
  plannedTicketFilter,
  ticketBadge,
  ticketColumn,
  ticketCountsTowardWeek,
  ticketLabel,
  type FrontTicket,
} from "@/lib/front-tickets";
import { planValues } from "@/lib/mcp/project-helpers";
import { resolveTicket } from "@/lib/mcp/project-tools";
import {
  IN_PROGRESS_LIMIT,
  WEEK_ITEM_LIMIT,
  addDays,
  isDone,
  isInProgress,
  isoWeekNumber,
  todayIso,
  weekStart,
  type LabelOption,
  type PlanningColumn,
} from "@/lib/planning";

const color = z.string().max(32);
const columnRole = z.enum(["status", "severity", "due_date"]);
const optionState = z.enum(["done", "in_progress"]);

/** Moves `id` to `position` among `rows` (sorted by position) and rewrites positions 0..n-1. */
async function reorder(table: string, ownerId: string, rows: { id: string }[], id: string, position: number) {
  const others = rows.filter((r) => r.id !== id);
  const index = Math.max(0, Math.min(position, others.length));
  const ordered = [...others.slice(0, index), { id }, ...others.slice(index)];
  await Promise.all(
    ordered.map(async (row, i) => {
      const { error } = await db().from(table).update({ position: i }).eq("id", row.id).eq("owner_id", ownerId);
      throwDb(error);
    }),
  );
}

/**
 * Planned tickets as Etusivu sees them: not cancelled, planned for the week of
 * `monday` or earlier, in projects that are neither on hold nor archived.
 */
async function plannedTickets(ownerId: string, monday: string): Promise<FrontTicket[]> {
  return fetchAll<FrontTicket>(
    (from, to) =>
      db()
        .from("tickets")
        .select(FRONT_TICKET_FIELDS)
        .eq("owner_id", ownerId)
        .not("planned_week", "is", null)
        .lte("planned_week", monday)
        .neq("status", "cancelled")
        .or(plannedTicketFilter(monday))
        .neq("project.phase", "on_hold")
        .is("project.archived_at", null)
        .order("planned_day", { ascending: true, nullsFirst: false })
        .order("id")
        .range(from, to) as never,
  );
}

function describePlannedTicket(ticket: FrontTicket) {
  return {
    id: ticket.id,
    key: ticketLabel(ticket),
    title: ticket.title,
    project_name: ticket.project.name,
    status: ticket.status,
    type: ticket.type,
    priority: ticket.priority,
    done: isTicketDone(ticket),
    planned_week: ticket.planned_week,
    planned_day: ticket.planned_day,
  };
}

export function registerPlanningTools(server: McpServer, ownerId: string) {
  server.registerTool(
    "get_today",
    {
      title: "Get today",
      description:
        "Today's plan (Europe/Helsinki date): items planned for today, left-over undone items (planned earlier this week or for last week), and under tickets the project tickets planned for today and left over from earlier (same rules as Etusivu; on-hold and archived projects excluded).",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const today = todayIso();
      const monday = weekStart(today);
      const lastMonday = addDays(monday, -7);
      const [ctx, tickets, planned, leftover] = await Promise.all([
        loadContext(ownerId),
        plannedTickets(ownerId, monday),
        db().from("items").select(ITEM_FIELDS).eq("owner_id", ownerId).is("archived_at", null).eq("planned_day", today).order("position"),
        db()
          .from("items")
          .select(ITEM_FIELDS)
          .eq("owner_id", ownerId)
          .is("archived_at", null)
          .or(`and(planned_day.gte.${monday},planned_day.lt.${today}),planned_week.eq.${lastMonday}`)
          .order("planned_day", { ascending: true, nullsFirst: false }),
      ]);
      throwDb(planned.error);
      throwDb(leftover.error);
      const plannedItems = (planned.data ?? []) as unknown as ItemRow[];
      const leftoverItems = ((leftover.data ?? []) as unknown as ItemRow[]).filter(
        (item) => !isDone(item, ctx.columns) && item.planned_day !== today,
      );
      return ok({
        date: today,
        week: monday,
        iso_week: isoWeekNumber(today),
        planned: plannedItems.map((item) => describeItem(item, ctx)),
        leftover: leftoverItems.map((item) => describeItem(item, ctx)),
        tickets: {
          planned: tickets.filter((t) => ticketColumn(t, today) === "today").map(describePlannedTicket),
          leftover: tickets
            .filter((t) => ticketColumn(t, today) === "week" && ticketBadge(t, today)?.tone === "warn")
            .map(describePlannedTicket),
        },
      });
    },
  );

  server.registerTool(
    "get_week",
    {
      title: "Get week",
      description: `Week plan (Europe/Helsinki): items with planned_week = week, project tickets planned for the week (for the current week also unfinished ones carried over from earlier weeks), in-progress counts per active board, open Inbox count, and warnings (> ${WEEK_ITEM_LIMIT} planned items and tickets, > ${IN_PROGRESS_LIMIT} in progress on a board).`,
      inputSchema: z
        .object({
          week: isoDate.optional().describe("Any date in the week (normalised to Monday); default this week"),
        })
        .strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ week }) => {
      const monday = weekStart(week ?? todayIso());
      const ctx = await loadContext(ownerId);
      const activeBoards = [...ctx.boards.values()].filter((b) => !b.archived_at);
      const activeIds = activeBoards.map((b) => b.id);

      const [weekTickets, planned, boardItems] = await Promise.all([
        plannedTickets(ownerId, monday),
        db().from("items").select(ITEM_FIELDS).eq("owner_id", ownerId).is("archived_at", null).eq("planned_week", monday).order("planned_day"),
        activeIds.length
          ? fetchAll<Pick<ItemRow, "id" | "board_id" | "column_values">>(
              (from, to) =>
                db()
                  .from("items")
                  .select("id, board_id, column_values")
                  .eq("owner_id", ownerId)
                  .is("archived_at", null)
                  .in("board_id", activeIds)
                  .order("id")
                  .range(from, to) as never,
            )
          : Promise.resolve([]),
      ]);
      throwDb(planned.error);

      const items = ((planned.data ?? []) as unknown as ItemRow[]).map((item) => describeItem(item, ctx));
      const boards = activeBoards.map((board) => {
        const onBoard = boardItems.filter((i) => i.board_id === board.id);
        return {
          board_id: board.id,
          board_name: board.name,
          in_progress: onBoard.filter((i) => isInProgress(i, ctx.columns)).length,
          open: onBoard.filter((i) => !isDone(i, ctx.columns)).length,
        };
      });

      const inbox = boards.find((b) => b.board_name.trim().toLowerCase() === "inbox");

      // Carry-over only makes sense for the week we are in.
      const current = monday === weekStart(todayIso());
      const tickets = weekTickets
        .filter((t) => (current ? ticketCountsTowardWeek(t, monday) : t.planned_week === monday))
        .map(describePlannedTicket);

      const warnings: string[] = [];
      if (items.length + tickets.length > WEEK_ITEM_LIMIT) {
        warnings.push(
          `${items.length} items and ${tickets.length} tickets planned for the week (limit ${WEEK_ITEM_LIMIT}).`,
        );
      }
      for (const b of boards) {
        if (b.in_progress > IN_PROGRESS_LIMIT) {
          warnings.push(`${b.board_name}: ${b.in_progress} items in progress (limit ${IN_PROGRESS_LIMIT}).`);
        }
      }

      return ok({
        week: monday,
        iso_week: isoWeekNumber(monday),
        items,
        items_done: items.filter((i) => i.done).length,
        tickets,
        tickets_done: tickets.filter((t) => t.done).length,
        boards: boards.filter((b) => b.in_progress > 0 || b.open > 0),
        inbox_open: inbox?.open ?? null,
        warnings,
      });
    },
  );

  server.registerTool(
    "plan_item",
    {
      title: "Plan item",
      description:
        "Plan a board item (item_id) or a project ticket (ticket: id or key like EPE-12) for a Helsinki date and/or week. planned_day also sets planned_week to that day's Monday; planned_week is normalised to its Monday. null clears (clearing planned_day keeps planned_week unless you clear it too).",
      inputSchema: z
        .object({
          item_id: uuid.optional(),
          ticket: z.string().min(4).max(40).optional().describe("Ticket id or key (e.g. EPE-12)"),
          planned_day: isoDate.nullable().optional(),
          planned_week: isoDate.nullable().optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ item_id, ticket, planned_day, planned_week }) => {
      if ((item_id === undefined) === (ticket === undefined)) return fail("Give item_id or ticket (exactly one).");
      let plan: Record<string, string | null>;
      try {
        plan = planValues({ planned_day, planned_week });
      } catch (error) {
        return fail((error as Error).message);
      }
      if (ticket !== undefined) {
        const row = await resolveTicket(ownerId, ticket);
        plan = planValues({ planned_day, planned_week }, row.planned_day);
        const { data, error } = await db()
          .from("tickets")
          .update(plan)
          .eq("id", row.id)
          .eq("owner_id", ownerId)
          .select(FRONT_TICKET_FIELDS)
          .single();
        throwDb(error);
        return ok(describePlannedTicket(data as unknown as FrontTicket));
      }
      await owned(ownerId, "items", item_id!);
      const values: Record<string, unknown> = { ...plan, updated_at: new Date().toISOString() };
      const { data, error } = await db()
        .from("items")
        .update(values)
        .eq("id", item_id!)
        .eq("owner_id", ownerId)
        .select(ITEM_FIELDS)
        .single();
      throwDb(error);
      return ok(describeItem(data as unknown as ItemRow, await loadContext(ownerId)));
    },
  );

  server.registerTool(
    "create_group",
    {
      title: "Create group",
      description: "Create a group on a board. position is a 0-based index (default: last).",
      inputSchema: z
        .object({
          board_id: uuid,
          name: z.string().min(1).max(80),
          color: color.default("#6161ff"),
          position: z.number().int().min(0).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      await owned(ownerId, "boards", input.board_id);
      const { data: existing, error: listError } = await db()
        .from("board_groups")
        .select("id, position")
        .eq("owner_id", ownerId)
        .eq("board_id", input.board_id)
        .order("position");
      throwDb(listError);
      const rows = existing ?? [];
      const { data, error } = await db()
        .from("board_groups")
        .insert({
          owner_id: ownerId,
          board_id: input.board_id,
          name: input.name.trim(),
          color: input.color,
          position: (rows.at(-1)?.position ?? -1) + 1,
        })
        .select("id")
        .single();
      throwDb(error);
      const { id } = data as { id: string };
      if (input.position !== undefined && input.position < rows.length) {
        await reorder("board_groups", ownerId, [...rows, { id }], id, input.position);
      }
      return ok(await owned(ownerId, "board_groups", id));
    },
  );

  server.registerTool(
    "update_group",
    {
      title: "Update group",
      description: "Rename, recolor, or move a group (position is a 0-based index among the board's groups).",
      inputSchema: z
        .object({
          group_id: uuid,
          name: z.string().min(1).max(80).optional(),
          color: color.optional(),
          position: z.number().int().min(0).optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ group_id, name, color: groupColor, position }) => {
      const group = await owned<{ board_id: string }>(ownerId, "board_groups", group_id);
      const values: Record<string, unknown> = {};
      if (name !== undefined) values.name = name.trim();
      if (groupColor !== undefined) values.color = groupColor;
      if (!Object.keys(values).length && position === undefined) return fail("No fields to update.");
      if (Object.keys(values).length) {
        values.updated_at = new Date().toISOString();
        const { error } = await db().from("board_groups").update(values).eq("id", group_id).eq("owner_id", ownerId);
        throwDb(error);
      }
      if (position !== undefined) {
        const { data: rows, error } = await db()
          .from("board_groups")
          .select("id")
          .eq("owner_id", ownerId)
          .eq("board_id", group.board_id)
          .order("position");
        throwDb(error);
        await reorder("board_groups", ownerId, rows ?? [], group_id, position);
      }
      return ok(await owned(ownerId, "board_groups", group_id));
    },
  );

  server.registerTool(
    "update_column",
    {
      title: "Update column",
      description:
        "Update a board column: title, label options, and/or role (status / severity / due_date). options replaces the option list: pass an existing id to rename/recolor it (id kept), omit id for a new option (an exact label match reuses that option's id). state (done / in_progress, Status column only) marks which options count as done or in progress; null clears it. Setting role removes that role from the board's other columns; null removes this column's role.",
      inputSchema: z
        .object({
          column_id: uuid,
          title: z.string().min(1).max(80).optional(),
          options: z
            .array(
              z
                .object({
                  id: z.string().min(1).max(80).optional(),
                  label: z.string().min(1).max(80),
                  color: color.optional(),
                  state: optionState.nullable().optional(),
                })
                .strict(),
            )
            .min(1)
            .max(50)
            .optional(),
          role: columnRole.nullable().optional(),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ column_id, title, options, role }) => {
      const column = await owned<PlanningColumn>(ownerId, "board_columns", column_id);
      const settings: Record<string, unknown> = { ...(column.settings ?? {}) };
      const values: Record<string, unknown> = {};
      const notes: string[] = [];
      if (title !== undefined) values.title = title.trim();

      if (options !== undefined) {
        if (column.type !== "label") return fail("options can only be set on label columns.");
        const current = column.settings?.options ?? [];
        const seen = new Set<string>();
        const next: LabelOption[] = options.map((input) => {
          const existing = input.id
            ? current.find((o) => o.id === input.id)
            : current.find((o) => o.label.trim().toLowerCase() === input.label.trim().toLowerCase());
          if (input.id && !existing) throw new Error(`Unknown option id "${input.id}" on column ${column.title}.`);
          const id = existing?.id ?? crypto.randomUUID();
          if (seen.has(id)) throw new Error(`Option "${existing?.label ?? id}" listed twice.`);
          seen.add(id);
          const option: LabelOption = {
            ...existing,
            id,
            label: input.label.trim(),
            color: input.color ?? existing?.color ?? "#c4c4c4",
          };
          if (input.state === null) delete option.state;
          else if (input.state !== undefined) option.state = input.state;
          return option;
        });
        const removed = current.filter((o) => !seen.has(o.id));
        if (removed.length) {
          notes.push(
            `Removed options: ${removed.map((o) => `${o.id} (${o.label})`).join(", ")}. Items still holding these values show no status.`,
          );
        }
        if (current.some((o) => o.state) || next.some((o) => o.state)) {
          notes.push("completed_at is only recomputed when an item's values change.");
        }
        settings.options = next;
      }

      if (role !== undefined) {
        if (role === null) {
          delete settings.role;
        } else {
          const needed = role === "due_date" ? "date" : "label";
          if (column.type !== needed) return fail(`role ${role} needs a ${needed} column (this is ${column.type}).`);
          settings.role = role;
          const { data: siblings, error } = await db()
            .from("board_columns")
            .select("id, settings")
            .eq("owner_id", ownerId)
            .eq("board_id", column.board_id)
            .neq("id", column_id);
          throwDb(error);
          for (const sibling of (siblings ?? []) as Pick<PlanningColumn, "id" | "settings">[]) {
            if (sibling.settings?.role !== role) continue;
            const rest: Record<string, unknown> = { ...sibling.settings };
            delete rest.role;
            const { error: clearError } = await db()
              .from("board_columns")
              .update({ settings: rest, updated_at: new Date().toISOString() })
              .eq("id", sibling.id)
              .eq("owner_id", ownerId);
            throwDb(clearError);
            notes.push(`Cleared role ${role} from column ${sibling.id}.`);
          }
        }
      }

      if (options !== undefined || role !== undefined) values.settings = settings;
      if (!Object.keys(values).length) return fail("No fields to update.");
      values.updated_at = new Date().toISOString();
      const { data, error } = await db()
        .from("board_columns")
        .update(values)
        .eq("id", column_id)
        .eq("owner_id", ownerId)
        .select("*")
        .single();
      throwDb(error);
      return ok({ column: data, notes });
    },
  );
}
