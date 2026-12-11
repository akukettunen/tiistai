import { notFound, redirect } from "next/navigation";
import { ProjectWorkspace } from "@/components/projects/project-workspace";
import { todayIso } from "@/lib/planning";
import {
  defaultTab,
  fetchAllRows,
  normalizeProjectKey,
  type Feature,
  type Milestone,
  type Project,
  type ProjectTab,
  type Tag,
  type Ticket,
} from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";

export default async function ProjectPage({
  params,
  searchParams,
}: PageProps<"/projects/[key]">) {
  const [{ key }, query] = await Promise.all([params, searchParams]);
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) redirect("/auth");

  const { data: project } = await supabase
    .from("projects")
    .select("*")
    .eq("key", normalizeProjectKey(key))
    .is("archived_at", null)
    .maybeSingle<Project>();
  if (!project) notFound();

  const [features, tags, ticketRows, ticketTags, milestones] = await Promise.all([
    fetchAllRows<Feature>((from, to) =>
      supabase
        .from("project_features")
        .select("*")
        .eq("project_id", project.id)
        .order("position")
        .order("created_at")
        .range(from, to),
    ),
    fetchAllRows<Tag>((from, to) =>
      supabase.from("project_tags").select("*").eq("project_id", project.id).order("name").range(from, to),
    ),
    fetchAllRows<Omit<Ticket, "tag_ids">>((from, to) =>
      supabase.from("tickets").select("*").eq("project_id", project.id).order("number").range(from, to),
    ),
    fetchAllRows<{ ticket_id: string; tag_id: string }>((from, to) =>
      supabase
        .from("ticket_tags")
        .select("ticket_id, tag_id, tickets!inner(project_id)")
        .eq("tickets.project_id", project.id)
        .order("ticket_id")
        .order("tag_id")
        .range(from, to),
    ),
    fetchAllRows<Milestone>((from, to) =>
      supabase
        .from("milestones")
        .select("*")
        .eq("project_id", project.id)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);

  const tagIds = new Map<string, string[]>();
  for (const row of ticketTags) {
    const list = tagIds.get(row.ticket_id) ?? [];
    list.push(row.tag_id);
    tagIds.set(row.ticket_id, list);
  }
  const tickets: Ticket[] = ticketRows.map((row) => ({ ...row, tag_ids: tagIds.get(row.id) ?? [] }));

  const tabParam = typeof query.tab === "string" ? query.tab : "";
  const initialTab: ProjectTab =
    tabParam === "roadmap" || tabParam === "features" || tabParam === "tickets" ? tabParam : defaultTab(project.phase);

  return (
    <ProjectWorkspace
      userId={authData.user.id}
      today={todayIso()}
      project={project}
      features={features}
      tickets={tickets}
      tags={tags}
      milestones={milestones}
      initialTab={initialTab}
      initialView={query.view === "list" ? "list" : "board"}
      initialTicketKey={typeof query.ticket === "string" ? query.ticket : null}
    />
  );
}
