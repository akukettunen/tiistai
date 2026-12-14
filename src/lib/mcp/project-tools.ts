import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { fail, ok, throwDb } from "@/lib/mcp/result";
import { db, fetchAll, isoDate, owned, uuid } from "@/lib/mcp/common";
import {
  applyChecklistTicks,
  describeChecklist,
  describeClaude,
  describeTicketTags,
  nextTicketTagIds,
  parseProjectRef,
  parseTicketRef,
  planTags,
  planValues,
  toChecklist,
  toRichText,
} from "@/lib/mcp/project-helpers";
import { weekStart } from "@/lib/planning";
import { CLAUDE_MODELS, type ClaudeModel, type RunUsage } from "@/lib/claude";
import {
  effectiveMilestoneId,
  isValidProjectKey,
  milestoneProgress,
  nextMilestone,
  normalizeProjectKey,
  parseTicketKey,
  suggestProjectKey,
  checklistItems,
  type ChecklistItem,
  type Feature,
  type Milestone,
  type Project,
  type Tag,
  type TagKind,
  type Ticket,
} from "@/lib/projects";

// The service-role client bypasses RLS: every query here filters by owner_id,
// and every id taken from input is looked up owner-scoped before it is used.

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const projectRef = z.string().min(2).max(40).describe("Project id or key (e.g. EPE)");
const ticketRef = z.string().min(4).max(40).describe("Ticket id or key (e.g. EPE-12)");
const phase = z.enum(["idea", "building", "live", "on_hold"]);
const stage = z.enum(["idea", "shaped", "planned", "building", "shipped"]);
const scope = z.enum(["must", "nice"]);
const ticketStatus = z.enum(["triage", "backlog", "todo", "in_progress", "in_review", "done", "cancelled"]);
const ticketType = z.enum(["feature", "bug", "chore"]);
const ticketPriority = z.enum(["low", "medium", "high", "urgent"]);
const color = z.string().max(32);
const description = z
  .union([z.string().max(20000), z.record(z.string(), z.unknown())])
  .describe("Tiptap JSON doc, or a plain string (stored as one paragraph per line; no Markdown)");
const checklistItem = z.object({ text: z.string().min(1).max(200), done: z.boolean().default(false) }).strict();
const checklistTicks = z
  .array(z.object({ item: z.union([z.number().int().min(0), z.string().min(1).max(200)]), done: z.boolean() }).strict())
  .max(50);
const ticketChecklist = z
  .array(checklistItem)
  .max(50)
  .describe("The ticket's todos: small steps inside the ticket. They do not change its status");
const names = z.array(z.string().min(1).max(40)).max(20);
const tagNames = names.describe(
  "Label names (free-form tags); unknown names are created in the project as labels. A name that is already an area stays an area",
);
const areaNames = names.describe(
  "Area names: which part of the product the ticket touches (e.g. Frontend, Backend, MCP, Docs). Unknown names are created in the project as areas; a name that is already a label stays a label",
);

/** Everything but the logo (a data URL) and the ticket counter. */
const PROJECT_FIELDS =
  "id, name, key, color, description, repo_url, phase, release_checklist, position, archived_at, created_at, updated_at";
type ProjectRow = Omit<Project, "logo" | "next_ticket_number" | "owner_id" | "notes">;
type TicketRow = Omit<Ticket, "tag_ids">;

async function resolveProject(ownerId: string, ref: string): Promise<ProjectRow> {
  const parsed = parseProjectRef(ref);
  let q = db().from("projects").select(PROJECT_FIELDS).eq("owner_id", ownerId);
  q = "id" in parsed ? q.eq("id", parsed.id) : q.eq("key", parsed.key);
  const { data, error } = await q.maybeSingle();
  throwDb(error);
  if (!data) throw new Error(`Project not found: ${ref}`);
  return data as unknown as ProjectRow;
}

async function resolveTicket(ownerId: string, ref: string): Promise<TicketRow> {
  const parsed = parseTicketRef(ref);
  if ("id" in parsed) return owned<TicketRow>(ownerId, "tickets", parsed.id);
  const { data: project, error: projectError } = await db()
    .from("projects")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("key", parsed.key)
    .maybeSingle();
  throwDb(projectError);
  if (!project) throw new Error(`Ticket not found: ${ref}`);
  const { data, error } = await db()
    .from("tickets")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("project_id", (project as { id: string }).id)
    .eq("number", parsed.number)
    .maybeSingle();
  throwDb(error);
  if (!data) throw new Error(`Ticket not found: ${ref}`);
  return data as TicketRow;
}

type FeatureLite = Pick<Feature, "id" | "project_id" | "title" | "stage" | "scope" | "milestone_id" | "position">;
type ProjectContext = {
  projects: Map<string, ProjectRow>;
  features: Map<string, FeatureLite>;
  milestones: Map<string, Milestone>;
  tags: Map<string, Tag>;
};

async function loadProjectContext(ownerId: string): Promise<ProjectContext> {
  const [projects, features, milestones, tags] = await Promise.all([
    fetchAll<ProjectRow>(
      (from, to) => db().from("projects").select(PROJECT_FIELDS).eq("owner_id", ownerId).order("id").range(from, to) as never,
    ),
    fetchAll<FeatureLite>(
      (from, to) =>
        db()
          .from("project_features")
          .select("id, project_id, title, stage, scope, milestone_id, position")
          .eq("owner_id", ownerId)
          .order("id")
          .range(from, to) as never,
    ),
    fetchAll<Milestone>(
      (from, to) => db().from("milestones").select("*").eq("owner_id", ownerId).order("id").range(from, to) as never,
    ),
    fetchAll<Tag>(
      (from, to) => db().from("project_tags").select("*").eq("owner_id", ownerId).order("id").range(from, to) as never,
    ),
  ]);
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));
  return { projects: byId(projects), features: byId(features), milestones: byId(milestones), tags: byId(tags) };
}

/** Tag ids per ticket, for the given tickets. */
async function loadTicketTags(ownerId: string, ticketIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (let i = 0; i < ticketIds.length; i += 100) {
    const { data, error } = await db()
      .from("ticket_tags")
      .select("ticket_id, tag_id")
      .eq("owner_id", ownerId)
      .in("ticket_id", ticketIds.slice(i, i + 100));
    throwDb(error);
    for (const row of (data ?? []) as { ticket_id: string; tag_id: string }[]) {
      map.set(row.ticket_id, [...(map.get(row.ticket_id) ?? []), row.tag_id]);
    }
  }
  return map;
}

function describeTicket(ticket: TicketRow, ctx: ProjectContext, tagIds: string[], runs: RunUsage[] | null = null) {
  const project = ctx.projects.get(ticket.project_id);
  const feature = ticket.feature_id ? ctx.features.get(ticket.feature_id) : undefined;
  const milestoneId = effectiveMilestoneId(ticket, [...ctx.features.values()]);
  const milestone = milestoneId ? ctx.milestones.get(milestoneId) : undefined;
  return {
    id: ticket.id,
    key: project ? `${project.key}-${ticket.number}` : null,
    project_id: ticket.project_id,
    project_name: project?.name ?? null,
    title: ticket.title,
    status: ticket.status,
    type: ticket.type,
    priority: ticket.priority,
    feature_id: ticket.feature_id,
    feature_title: feature?.title ?? null,
    milestone_id: milestoneId,
    milestone_name: milestone?.name ?? null,
    milestone_via_feature: ticket.feature_id !== null && milestoneId !== null,
    ...describeTicketTags(tagIds, ctx.tags),
    checklist: describeChecklist(ticket.checklist),
    branch: ticket.branch,
    pr_url: ticket.pr_url,
    planned_week: ticket.planned_week,
    planned_day: ticket.planned_day,
    completed_at: ticket.completed_at,
    created_at: ticket.created_at,
    updated_at: ticket.updated_at,
    claude: describeClaude(ticket, runs),
  };
}

async function describeOne(ownerId: string, ticket: TicketRow, withDescription: boolean) {
  const [ctx, tags, runs, messages] = await Promise.all([
    loadProjectContext(ownerId),
    loadTicketTags(ownerId, [ticket.id]),
    db()
      .from("ticket_runs")
      .select("input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd")
      .eq("owner_id", ownerId)
      .eq("ticket_id", ticket.id),
    // The last ten messages with Claude, oldest first.
    db()
      .from("ticket_messages")
      .select("author, body, report, created_at")
      .eq("owner_id", ownerId)
      .eq("ticket_id", ticket.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  throwDb(runs.error);
  throwDb(messages.error);
  const described = describeTicket(ticket, ctx, tags.get(ticket.id) ?? [], (runs.data ?? []) as RunUsage[]);
  const withThread =
    described.claude && messages.data?.length
      ? { ...described, claude: { ...described.claude, messages: [...messages.data].reverse() } }
      : described;
  return withDescription ? { ...withThread, description: ticket.description } : withThread;
}

function describeMilestone(milestone: Milestone, ctx: ProjectContext, tickets: TicketRow[]) {
  const features = [...ctx.features.values()].filter((f) => f.project_id === milestone.project_id);
  const progress = milestoneProgress(milestone, features, tickets);
  return {
    id: milestone.id,
    project_id: milestone.project_id,
    name: milestone.name,
    description: milestone.description,
    target_date: milestone.target_date,
    started_at: milestone.started_at,
    shipped_at: milestone.shipped_at,
    shipped: milestone.shipped_at !== null,
    checklist: milestone.checklist.map((item, index) => ({ index, ...item })),
    must: progress.must,
    nice: progress.nice,
    open_tickets: progress.openTickets,
    added_after_start: progress.added,
    must_features_without_tickets: progress.unbrokenMust.map((f) => f.title),
  };
}

async function projectTickets(ownerId: string, projectId: string): Promise<TicketRow[]> {
  return fetchAll<TicketRow>(
    (from, to) =>
      db()
        .from("tickets")
        .select(
          "id, project_id, number, status, type, priority, feature_id, milestone_id, milestone_added_at, planned_week, planned_day, position",
        )
        .eq("owner_id", ownerId)
        .eq("project_id", projectId)
        .order("number")
        .range(from, to) as never,
  );
}

async function describeMilestoneById(ownerId: string, id: string) {
  const milestone = await owned<Milestone>(ownerId, "milestones", id);
  const [ctx, tickets] = await Promise.all([loadProjectContext(ownerId), projectTickets(ownerId, milestone.project_id)]);
  return describeMilestone(milestone, ctx, tickets);
}

/** The feature or milestone `id` names, which must be the owner's and in `projectId`. */
async function inProject(ownerId: string, table: "project_features" | "milestones", id: string, projectId: string) {
  const row = await owned<{ project_id: string }>(ownerId, table, id);
  const what = table === "milestones" ? "Milestone" : "Feature";
  if (row.project_id !== projectId) throw new Error(`${what} ${id} belongs to another project.`);
}

async function nextPositionIn(ownerId: string, table: string, projectId: string | null): Promise<number> {
  let q = db().from(table).select("position").eq("owner_id", ownerId);
  if (projectId) q = q.eq("project_id", projectId);
  const { data, error } = await q.order("position", { ascending: false }).limit(1).maybeSingle();
  throwDb(error);
  return ((data as { position: number } | null)?.position ?? -1) + 1;
}

type TagLite = { id: string; name: string; kind: TagKind };

/** The project's tags named in `names`, creating the unknown ones, with all of the project's tags. */
async function ensureTags(
  ownerId: string,
  projectId: string,
  names: { labels: string[]; areas: string[] },
): Promise<{ ids: string[]; all: TagLite[] }> {
  const load = async () => {
    const { data, error } = await db()
      .from("project_tags")
      .select("id, name, kind")
      .eq("owner_id", ownerId)
      .eq("project_id", projectId);
    throwDb(error);
    return (data ?? []) as TagLite[];
  };
  const all = await load();
  const plan = planTags(names, all);
  if (plan.create.length === 0) return { ids: plan.ids, all };
  const { error } = await db()
    .from("project_tags")
    .insert(plan.create.map(({ name, kind }) => ({ owner_id: ownerId, project_id: projectId, name, kind })));
  throwDb(error);
  const reloaded = await load();
  const again = planTags(names, reloaded);
  if (again.create.length) throw new Error(`Could not create tags: ${again.create.map((tag) => tag.name).join(", ")}`);
  return { ids: again.ids, all: reloaded };
}

/** Sets a ticket's tags to `next(current ids)`. */
async function setTicketTags(ownerId: string, ticketId: string, next: (current: string[]) => string[]) {
  const { data, error } = await db().from("ticket_tags").select("tag_id").eq("owner_id", ownerId).eq("ticket_id", ticketId);
  throwDb(error);
  const current = ((data ?? []) as { tag_id: string }[]).map((row) => row.tag_id);
  const tagIds = next(current);
  const remove = current.filter((id) => !tagIds.includes(id));
  const add = tagIds.filter((id) => !current.includes(id));
  if (remove.length) {
    const { error: removeError } = await db()
      .from("ticket_tags")
      .delete()
      .eq("owner_id", ownerId)
      .eq("ticket_id", ticketId)
      .in("tag_id", remove);
    throwDb(removeError);
  }
  if (add.length) {
    const { error: addError } = await db()
      .from("ticket_tags")
      .insert(add.map((tag_id) => ({ owner_id: ownerId, ticket_id: ticketId, tag_id })));
    throwDb(addError);
  }
}

export function registerProjectTools(server: McpServer, ownerId: string) {
  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description:
        "List Projektit projects (software projects with features, milestones and tickets; separate from boards) with open ticket counts and the next milestone.",
      inputSchema: z.object({ include_archived: z.boolean().default(false) }).strict(),
      annotations: READ,
    },
    async ({ include_archived }) => {
      const ctx = await loadProjectContext(ownerId);
      const tickets = await fetchAll<Pick<Ticket, "project_id" | "status">>(
        (from, to) =>
          db().from("tickets").select("project_id, status").eq("owner_id", ownerId).order("id").range(from, to) as never,
      );
      const projects = [...ctx.projects.values()]
        .filter((p) => include_archived || !p.archived_at)
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
      return ok(
        projects.map((project) => {
          const next = nextMilestone([...ctx.milestones.values()].filter((m) => m.project_id === project.id));
          return {
            ...project,
            open_tickets: tickets.filter(
              (t) => t.project_id === project.id && t.status !== "done" && t.status !== "cancelled",
            ).length,
            next_milestone: next ? { id: next.id, name: next.name, target_date: next.target_date } : null,
          };
        }),
      );
    },
  );

  server.registerTool(
    "get_project",
    {
      title: "Get project",
      description:
        "Fetch one project with its milestones (progress counts, checklist), features, tags and ticket counts by status. Each tag has a kind: area (which part of the product a ticket touches, e.g. Frontend, MCP) or label (free-form). Use search_tickets for the tickets themselves.",
      inputSchema: z
        .object({
          project: projectRef,
          include_feature_descriptions: z.boolean().default(false).describe("Include each feature's Tiptap description"),
        })
        .strict(),
      annotations: READ,
    },
    async ({ project: ref, include_feature_descriptions }) => {
      const project = await resolveProject(ownerId, ref);
      const [ctx, tickets] = await Promise.all([loadProjectContext(ownerId), projectTickets(ownerId, project.id)]);
      const descriptions = new Map<string, unknown>();
      if (include_feature_descriptions) {
        const { data, error } = await db()
          .from("project_features")
          .select("id, description")
          .eq("owner_id", ownerId)
          .eq("project_id", project.id);
        throwDb(error);
        for (const row of (data ?? []) as { id: string; description: unknown }[]) descriptions.set(row.id, row.description);
      }
      const counts: Record<string, number> = {};
      for (const ticket of tickets) counts[ticket.status] = (counts[ticket.status] ?? 0) + 1;
      const milestones = [...ctx.milestones.values()]
        .filter((m) => m.project_id === project.id)
        .sort((a, b) => (a.target_date ?? "9999").localeCompare(b.target_date ?? "9999") || a.created_at.localeCompare(b.created_at));
      return ok({
        project,
        milestones: milestones.map((m) => describeMilestone(m, ctx, tickets)),
        features: [...ctx.features.values()]
          .filter((f) => f.project_id === project.id)
          .sort((a, b) => a.position - b.position)
          .map((feature) => {
            const own = tickets.filter((t) => t.feature_id === feature.id && t.status !== "cancelled");
            return {
              id: feature.id,
              title: feature.title,
              stage: feature.stage,
              scope: feature.scope,
              milestone_id: feature.milestone_id,
              milestone_name: feature.milestone_id ? (ctx.milestones.get(feature.milestone_id)?.name ?? null) : null,
              tickets: { done: own.filter((t) => t.status === "done").length, total: own.length },
              ...(include_feature_descriptions ? { description: descriptions.get(feature.id) ?? null } : {}),
            };
          }),
        tags: [...ctx.tags.values()]
          .filter((t) => t.project_id === project.id)
          .map((t) => ({ id: t.id, name: t.name, kind: t.kind, color: t.color }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        ticket_counts: counts,
      });
    },
  );

  server.registerTool(
    "create_project",
    {
      title: "Create project",
      description:
        "Create a project. key is 2-5 letters, unique, and prefixes ticket keys (EPE-12); it defaults to the first letters of the name and cannot be changed later.",
      inputSchema: z
        .object({
          name: z.string().min(1).max(120),
          key: z.string().min(2).max(5).optional(),
          phase: phase.default("idea"),
          color: color.optional(),
          description: z.string().max(5000).default(""),
          repo_url: z.string().max(500).default(""),
          release_checklist: z.array(z.string().min(1).max(200)).max(30).default([]).describe("Template copied to each new milestone"),
        })
        .strict(),
      annotations: CREATE,
    },
    async (input) => {
      const key = normalizeProjectKey(input.key ?? suggestProjectKey(input.name));
      if (!isValidProjectKey(key)) return fail("Give a key of 2-5 letters (A-Z).");
      const { data: taken, error: takenError } = await db()
        .from("projects")
        .select("id")
        .eq("owner_id", ownerId)
        .eq("key", key)
        .maybeSingle();
      throwDb(takenError);
      if (taken) return fail(`Key ${key} is already used by another project (possibly archived). Give another key.`);
      const { data, error } = await db()
        .from("projects")
        .insert({
          owner_id: ownerId,
          name: input.name.trim(),
          key,
          phase: input.phase,
          description: input.description,
          repo_url: input.repo_url.trim(),
          release_checklist: input.release_checklist.map((item) => item.trim()),
          position: await nextPositionIn(ownerId, "projects", null),
          ...(input.color ? { color: input.color } : {}),
        })
        .select(PROJECT_FIELDS)
        .single();
      throwDb(error);
      return ok(data);
    },
  );

  server.registerTool(
    "update_project",
    {
      title: "Update project",
      description:
        "Update a project's name, description, phase (idea / building / live / on_hold), color, repo URL or release checklist template. on_hold hides its planned tickets from Etusivu.",
      inputSchema: z
        .object({
          project: projectRef,
          name: z.string().min(1).max(120).optional(),
          description: z.string().max(5000).optional(),
          phase: phase.optional(),
          color: color.optional(),
          repo_url: z.string().max(500).optional(),
          release_checklist: z.array(z.string().min(1).max(200)).max(30).optional(),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ project: ref, ...patch }) => {
      const project = await resolveProject(ownerId, ref);
      const values: Record<string, unknown> = {};
      if (patch.name !== undefined) values.name = patch.name.trim();
      if (patch.description !== undefined) values.description = patch.description;
      if (patch.phase !== undefined) values.phase = patch.phase;
      if (patch.color !== undefined) values.color = patch.color;
      if (patch.repo_url !== undefined) values.repo_url = patch.repo_url.trim();
      if (patch.release_checklist !== undefined) values.release_checklist = patch.release_checklist.map((item) => item.trim());
      if (!Object.keys(values).length) return fail("No fields to update.");
      const { data, error } = await db()
        .from("projects")
        .update(values)
        .eq("id", project.id)
        .eq("owner_id", ownerId)
        .select(PROJECT_FIELDS)
        .single();
      throwDb(error);
      return ok(data);
    },
  );

  // -------------------------------------------------------------------------
  // Features
  // -------------------------------------------------------------------------

  server.registerTool(
    "create_feature",
    {
      title: "Create feature",
      description:
        "Create a feature in a project. Putting it in a milestone moves its stage to planned; scope must / nice says whether the milestone needs it.",
      inputSchema: z
        .object({
          project: projectRef,
          title: z.string().min(1).max(240),
          description: description.optional(),
          stage: stage.optional(),
          scope: scope.optional(),
          milestone_id: uuid.optional(),
        })
        .strict(),
      annotations: CREATE,
    },
    async (input) => {
      const project = await resolveProject(ownerId, input.project);
      if (input.milestone_id) await inProject(ownerId, "milestones", input.milestone_id, project.id);
      const { data, error } = await db()
        .from("project_features")
        .insert({
          owner_id: ownerId,
          project_id: project.id,
          title: input.title.trim(),
          position: await nextPositionIn(ownerId, "project_features", project.id),
          ...(input.description !== undefined ? { description: toRichText(input.description) } : {}),
          ...(input.stage ? { stage: input.stage } : {}),
          ...(input.scope ? { scope: input.scope } : {}),
          ...(input.milestone_id ? { milestone_id: input.milestone_id } : {}),
        })
        .select("*")
        .single();
      throwDb(error);
      return ok(data);
    },
  );

  server.registerTool(
    "update_feature",
    {
      title: "Update feature",
      description:
        "Update a feature's title, description, stage, scope or milestone (null removes it from its milestone). A shipped milestone takes no new features.",
      inputSchema: z
        .object({
          feature_id: uuid,
          title: z.string().min(1).max(240).optional(),
          description: description.optional(),
          stage: stage.optional(),
          scope: scope.optional(),
          milestone_id: uuid.nullable().optional(),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ feature_id, ...patch }) => {
      const feature = await owned<Feature>(ownerId, "project_features", feature_id);
      if (patch.milestone_id) await inProject(ownerId, "milestones", patch.milestone_id, feature.project_id);
      const values: Record<string, unknown> = {};
      if (patch.title !== undefined) values.title = patch.title.trim();
      if (patch.description !== undefined) values.description = toRichText(patch.description);
      if (patch.stage !== undefined) values.stage = patch.stage;
      if (patch.scope !== undefined) values.scope = patch.scope;
      if (patch.milestone_id !== undefined) values.milestone_id = patch.milestone_id;
      if (!Object.keys(values).length) return fail("No fields to update.");
      const { data, error } = await db()
        .from("project_features")
        .update(values)
        .eq("id", feature_id)
        .eq("owner_id", ownerId)
        .select("*")
        .single();
      throwDb(error);
      return ok(data);
    },
  );

  // -------------------------------------------------------------------------
  // Milestones
  // -------------------------------------------------------------------------

  server.registerTool(
    "create_milestone",
    {
      title: "Create milestone",
      description:
        "Create a milestone (a release) in a project. Its checklist starts as a copy of the project's release checklist template.",
      inputSchema: z
        .object({
          project: projectRef,
          name: z.string().min(1).max(80),
          description: z.string().max(5000).default(""),
          target_date: isoDate.optional(),
        })
        .strict(),
      annotations: CREATE,
    },
    async (input) => {
      const project = await resolveProject(ownerId, input.project);
      const { data, error } = await db()
        .from("milestones")
        .insert({
          owner_id: ownerId,
          project_id: project.id,
          name: input.name.trim(),
          description: input.description,
          target_date: input.target_date ?? null,
        })
        .select("id")
        .single();
      throwDb(error);
      return ok(await describeMilestoneById(ownerId, (data as { id: string }).id));
    },
  );

  server.registerTool(
    "update_milestone",
    {
      title: "Update milestone",
      description:
        "Update a milestone: name, description, target date, started, checklist. tick marks checklist items done or not (by 0-based index or exact text); checklist replaces the whole list. ship marks it shipped: finished features stay and become shipped, unfinished features and open loose tickets move to move_unfinished_to (another open milestone of the project) or out of any milestone when omitted. unship undoes a ship (moved work is not moved back).",
      inputSchema: z
        .object({
          milestone_id: uuid,
          name: z.string().min(1).max(80).optional(),
          description: z.string().max(5000).optional(),
          target_date: isoDate.nullable().optional(),
          started: z.boolean().optional().describe("true marks it started now (if not already); false clears the start"),
          checklist: z.array(checklistItem).max(50).optional(),
          tick: checklistTicks.optional(),
          ship: z.object({ move_unfinished_to: uuid.nullable().optional() }).strict().optional(),
          unship: z.literal(true).optional(),
        })
        .strict(),
      annotations: { ...WRITE, idempotentHint: false },
    },
    async ({ milestone_id, ship, unship, ...patch }) => {
      const milestone = await owned<Milestone>(ownerId, "milestones", milestone_id);
      if (ship && unship) return fail("Give ship or unship, not both.");
      if (patch.checklist && patch.tick) return fail("Give checklist (replace) or tick, not both.");
      if (ship && milestone.shipped_at) return fail("Milestone is already shipped.");
      if (unship && !milestone.shipped_at) return fail("Milestone is not shipped.");
      const moveTo = ship?.move_unfinished_to ?? null;
      if (moveTo) {
        if (moveTo === milestone_id) return fail("Unfinished work cannot move to the milestone being shipped.");
        await inProject(ownerId, "milestones", moveTo, milestone.project_id);
        // Checked before anything is written, so a refused ship leaves the other fields untouched.
        const target = await owned<Milestone>(ownerId, "milestones", moveTo);
        if (target.shipped_at) return fail("move_unfinished_to is a shipped milestone; it takes nothing new.");
      }

      const values: Record<string, unknown> = {};
      if (patch.name !== undefined) values.name = patch.name.trim();
      if (patch.description !== undefined) values.description = patch.description;
      if (patch.target_date !== undefined) values.target_date = patch.target_date;
      if (patch.started === true && !milestone.started_at) values.started_at = new Date().toISOString();
      if (patch.started === false) values.started_at = null;
      if (patch.checklist) values.checklist = patch.checklist.map((item) => ({ text: item.text.trim(), done: item.done }));
      if (patch.tick) values.checklist = applyChecklistTicks(milestone.checklist as ChecklistItem[], patch.tick);
      if (unship) values.shipped_at = null;
      if (!Object.keys(values).length && !ship) return fail("No fields to update.");

      if (Object.keys(values).length) {
        const { error } = await db().from("milestones").update(values).eq("id", milestone_id).eq("owner_id", ownerId);
        throwDb(error);
      }
      if (ship) {
        // Both ids were checked as the owner's above; the function itself runs without RLS here.
        const { error } = await db().rpc("ship_milestone", { p_milestone: milestone_id, p_move_to: moveTo });
        if (error) {
          const saved = Object.keys(values).length ? " The other fields in this call were saved." : "";
          return fail(`Ship failed: ${error.message}.${saved}`);
        }
      }
      return ok(await describeMilestoneById(ownerId, milestone_id));
    },
  );

  // -------------------------------------------------------------------------
  // Tickets
  // -------------------------------------------------------------------------

  server.registerTool(
    "search_tickets",
    {
      title: "Search tickets",
      description:
        "Search project tickets, newest first. Each ticket lists its areas (parts of the product it touches), tags (labels) and checklist (todos). Without status every status is returned (including done and cancelled). milestone_id matches tickets counted toward that milestone (their own or their feature's). query matches the title, or a key like EPE-12.",
      inputSchema: z
        .object({
          project: projectRef.optional(),
          status: z.union([ticketStatus, z.array(ticketStatus).min(1)]).optional(),
          type: ticketType.optional(),
          priority: ticketPriority.optional(),
          tag: z.string().min(1).max(40).optional().describe("Area or label name"),
          feature_id: uuid.optional(),
          milestone_id: uuid.optional(),
          query: z.string().max(200).default(""),
          planned_week: isoDate.optional().describe("Any date in the week (normalised to Monday)"),
          planned_day: isoDate.optional(),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .strict(),
      annotations: READ,
    },
    async (input) => {
      const ctx = await loadProjectContext(ownerId);
      const project = input.project ? await resolveProject(ownerId, input.project) : null;
      // A tag filter joins ticket_tags in the database, so no id list travels in the request.
      const wantedTag = input.tag?.trim().toLowerCase();
      const tagIds = wantedTag
        ? [...ctx.tags.values()]
            .filter((t) => t.name.trim().toLowerCase() === wantedTag && (!project || t.project_id === project.id))
            .map((t) => t.id)
        : [];
      if (wantedTag && !tagIds.length) return ok({ total: 0, tickets: [] });
      let q = db()
        .from("tickets")
        .select(wantedTag ? "*, ticket_tags!inner(tag_id)" : "*", { count: "exact" })
        .eq("owner_id", ownerId);
      if (wantedTag) q = q.in("ticket_tags.tag_id", tagIds);
      if (project) q = q.eq("project_id", project.id);
      if (input.status) q = q.in("status", Array.isArray(input.status) ? input.status : [input.status]);
      if (input.type) q = q.eq("type", input.type);
      if (input.priority) q = q.eq("priority", input.priority);
      if (input.feature_id) q = q.eq("feature_id", input.feature_id);
      if (input.planned_week) q = q.eq("planned_week", weekStart(input.planned_week));
      if (input.planned_day) q = q.eq("planned_day", input.planned_day);
      if (input.milestone_id) {
        const featureIds = [...ctx.features.values()].filter((f) => f.milestone_id === input.milestone_id).map((f) => f.id);
        // Both lists hold validated uuids only.
        q = featureIds.length
          ? q.or(`milestone_id.eq.${input.milestone_id},feature_id.in.(${featureIds.join(",")})`)
          : q.eq("milestone_id", input.milestone_id);
      }
      const text = input.query.trim();
      const asKey = text ? parseTicketKey(text) : null;
      if (asKey) {
        const keyProject = [...ctx.projects.values()].find((p) => p.key === asKey.key);
        if (!keyProject) return ok({ total: 0, tickets: [] });
        q = q.eq("project_id", keyProject.id).eq("number", asKey.number);
      } else if (text) {
        q = q.ilike("title", `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      }
      const { data, error, count } = await q.order("updated_at", { ascending: false }).limit(input.limit);
      throwDb(error);
      const rows = (data ?? []) as unknown as TicketRow[];
      const tags = await loadTicketTags(
        ownerId,
        rows.map((row) => row.id),
      );
      return ok({
        total: count ?? rows.length,
        tickets: rows.map((row) => describeTicket(row, ctx, tags.get(row.id) ?? [])),
      });
    },
  );

  server.registerTool(
    "get_ticket",
    {
      title: "Get ticket",
      description:
        "Fetch one ticket by id or key (EPE-12), including its description as Tiptap JSON, its areas, tags (labels) and checklist (todos, each with its index).",
      inputSchema: z.object({ ticket: ticketRef }).strict(),
      annotations: READ,
    },
    async ({ ticket: ref }) => ok(await describeOne(ownerId, await resolveTicket(ownerId, ref), true)),
  );

  server.registerTool(
    "hand_to_claude",
    {
      title: "Hand a ticket to Claude",
      description:
        "Mark a ticket ready for the Claude runner on the developer's Mac. The runner builds it on its own branch and reports back in the ticket; the developer reviews and merges it in Tiistai. Also used to reply to Claude on a ticket it already worked on (message). The project needs a local folder in its Claude settings. model defaults to the ticket's or the project's; cost_cap (estimated USD over all the ticket's runs) defaults likewise.",
      inputSchema: z
        .object({
          ticket: ticketRef,
          model: z.enum(CLAUDE_MODELS.map((m) => m.id) as [ClaudeModel, ...ClaudeModel[]]).optional(),
          cost_cap: z.number().positive().max(1000).optional(),
          message: z.string().max(10_000).optional().describe("Instructions or a reply for Claude"),
        })
        .strict(),
      annotations: CREATE,
    },
    async (input) => {
      const ticket = await resolveTicket(ownerId, input.ticket);
      const { error } = await db().rpc("request_claude", {
        p_ticket: ticket.id,
        p_kind: "run",
        p_body: input.message ?? null,
        p_model: input.model ?? null,
        p_cost_cap: input.cost_cap ?? null,
      });
      if (error) return fail(error.message);
      return ok(await describeOne(ownerId, await resolveTicket(ownerId, ticket.id), false));
    },
  );

  server.registerTool(
    "create_ticket",
    {
      title: "Create tickets",
      description:
        "Create one or more tickets in a project in one call (e.g. a breakdown under a feature). All are created or none. Without status a ticket under a feature starts in todo, a loose one in triage. A ticket under a feature takes the feature's milestone; milestone_id is for loose tickets only. areas say which parts of the product a ticket touches (Frontend, Backend, MCP, Docs), tags are free-form labels, checklist is a list of todos inside the ticket.",
      inputSchema: z
        .object({
          project: projectRef,
          tickets: z
            .array(
              z
                .object({
                  title: z.string().min(1).max(240),
                  description: description.optional(),
                  type: ticketType.default("feature"),
                  priority: ticketPriority.default("medium"),
                  status: ticketStatus.optional(),
                  feature_id: uuid.optional(),
                  milestone_id: uuid.optional(),
                  areas: areaNames.optional(),
                  tags: tagNames.optional(),
                  checklist: ticketChecklist.optional(),
                  planned_day: isoDate.optional().describe("Helsinki date; shows the ticket on Etusivu that day"),
                  planned_week: isoDate.optional().describe("Any date in the week; shows the ticket on Etusivu that week"),
                })
                .strict(),
            )
            .min(1)
            .max(50),
        })
        .strict(),
      annotations: CREATE,
    },
    async (input) => {
      const project = await resolveProject(ownerId, input.project);
      for (const id of new Set(input.tickets.flatMap((t) => (t.feature_id ? [t.feature_id] : [])))) {
        await inProject(ownerId, "project_features", id, project.id);
      }
      for (const id of new Set(input.tickets.flatMap((t) => (t.milestone_id ? [t.milestone_id] : [])))) {
        await inProject(ownerId, "milestones", id, project.id);
      }
      const base = await nextPositionIn(ownerId, "tickets", project.id);
      const rows = input.tickets.map((ticket, index) => ({
        owner_id: ownerId,
        project_id: project.id,
        title: ticket.title.trim(),
        description: toRichText(ticket.description ?? ""),
        checklist: toChecklist(ticket.checklist ?? []),
        type: ticket.type,
        priority: ticket.priority,
        // null lets the database pick todo (under a feature) or triage.
        status: ticket.status ?? null,
        feature_id: ticket.feature_id ?? null,
        milestone_id: ticket.feature_id ? null : (ticket.milestone_id ?? null),
        planned_day: null as string | null,
        planned_week: null as string | null,
        ...(ticket.planned_day || ticket.planned_week
          ? planValues({ planned_day: ticket.planned_day, planned_week: ticket.planned_week })
          : {}),
        position: base + index,
      }));
      // Tags first: a failure here leaves at most unused tags, never half a breakdown.
      const { all: known } = await ensureTags(ownerId, project.id, {
        labels: input.tickets.flatMap((t) => t.tags ?? []),
        areas: input.tickets.flatMap((t) => t.areas ?? []),
      });

      // One statement: every row is inserted or none.
      const { data, error } = await db().from("tickets").insert(rows).select("*");
      throwDb(error);
      const created = ((data ?? []) as TicketRow[]).sort((a, b) => a.number - b.number);
      const byPosition = new Map(created.map((row) => [row.position, row]));
      const links = input.tickets.flatMap((ticket, index) => {
        const row = byPosition.get(base + index);
        if (!row) return [];
        const { ids } = planTags({ labels: ticket.tags ?? [], areas: ticket.areas ?? [] }, known);
        return ids.map((tag_id) => ({ owner_id: ownerId, ticket_id: row.id, tag_id }));
      });
      if (links.length) {
        const { error: linkError } = await db().from("ticket_tags").insert(links);
        throwDb(linkError);
      }
      const [ctx, tags] = await Promise.all([
        loadProjectContext(ownerId),
        loadTicketTags(
          ownerId,
          created.map((row) => row.id),
        ),
      ]);
      return ok({ created: created.map((row) => describeTicket(row, ctx, tags.get(row.id) ?? [])) });
    },
  );

  server.registerTool(
    "update_ticket",
    {
      title: "Update ticket",
      description:
        "Update a ticket by id or key. status cancelled cancels it (there is no delete). feature_id / milestone_id null clear them; a ticket under a feature takes the feature's milestone. areas replaces the ticket's areas (parts of the product it touches) and tags its labels; leave one out to keep it, give [] to clear it. checklist replaces the ticket's todos; tick marks todos done or not (by 0-based index or exact text). planned_day also sets planned_week; null clears.",
      inputSchema: z
        .object({
          ticket: ticketRef,
          title: z.string().min(1).max(240).optional(),
          description: description.optional(),
          status: ticketStatus.optional(),
          type: ticketType.optional(),
          priority: ticketPriority.optional(),
          feature_id: uuid.nullable().optional(),
          milestone_id: uuid.nullable().optional(),
          areas: areaNames.optional(),
          tags: tagNames.optional(),
          checklist: ticketChecklist.optional(),
          tick: checklistTicks.optional(),
          branch: z.string().max(200).optional(),
          pr_url: z.string().max(500).optional(),
          planned_day: isoDate.nullable().optional(),
          planned_week: isoDate.nullable().optional(),
        })
        .strict(),
      annotations: WRITE,
    },
    async ({ ticket: ref, tags, areas, ...patch }) => {
      const ticket = await resolveTicket(ownerId, ref);
      if (patch.checklist && patch.tick) return fail("Give checklist (replace) or tick, not both.");
      if (patch.feature_id) await inProject(ownerId, "project_features", patch.feature_id, ticket.project_id);
      if (patch.milestone_id) await inProject(ownerId, "milestones", patch.milestone_id, ticket.project_id);
      const values: Record<string, unknown> = {};
      if (patch.title !== undefined) values.title = patch.title.trim();
      if (patch.description !== undefined) values.description = toRichText(patch.description);
      if (patch.status !== undefined) values.status = patch.status;
      if (patch.type !== undefined) values.type = patch.type;
      if (patch.priority !== undefined) values.priority = patch.priority;
      if (patch.feature_id !== undefined) values.feature_id = patch.feature_id;
      if (patch.milestone_id !== undefined) values.milestone_id = patch.milestone_id;
      if (patch.branch !== undefined) values.branch = patch.branch.trim();
      if (patch.pr_url !== undefined) values.pr_url = patch.pr_url.trim();
      if (patch.checklist) values.checklist = toChecklist(patch.checklist);
      if (patch.tick) values.checklist = applyChecklistTicks(checklistItems(ticket.checklist), patch.tick);
      if (patch.planned_day !== undefined || patch.planned_week !== undefined) {
        Object.assign(
          values,
          planValues({ planned_day: patch.planned_day, planned_week: patch.planned_week }, ticket.planned_day),
        );
      }
      const retag = tags !== undefined || areas !== undefined;
      if (!Object.keys(values).length && !retag) return fail("No fields to update.");
      // Resolve tags before writing anything, so a bad tag name changes nothing.
      const resolved = retag ? await ensureTags(ownerId, ticket.project_id, { labels: tags ?? [], areas: areas ?? [] }) : null;
      let saved = ticket;
      if (Object.keys(values).length) {
        const { data, error } = await db()
          .from("tickets")
          .update(values)
          .eq("id", ticket.id)
          .eq("owner_id", ownerId)
          .select("*")
          .single();
        throwDb(error);
        saved = data as TicketRow;
      }
      if (resolved) {
        const replace = { labels: tags !== undefined, areas: areas !== undefined };
        await setTicketTags(ownerId, ticket.id, (current) => nextTicketTagIds(current, resolved.ids, replace, resolved.all));
      }
      return ok(await describeOne(ownerId, saved, false));
    },
  );
}

export { resolveTicket };
