import { redirect } from "next/navigation";
import { ProjectsOverview, type ProjectCounts } from "@/components/projects/projects-overview";
import { fetchAllRows, type Project } from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";

export default async function ProjectsPage() {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) redirect("/auth");

  let projects: Project[] = [];
  const counts: Record<string, ProjectCounts> = {};
  let loadError: string | null = null;

  try {
    const [projectRows, featureRows, ticketRows] = await Promise.all([
      fetchAllRows<Project>((from, to) =>
        supabase.from("projects").select("*").order("position").order("created_at").range(from, to),
      ),
      fetchAllRows<{ project_id: string }>((from, to) =>
        supabase.from("project_features").select("project_id").order("id").range(from, to),
      ),
      // Open tickets only: enough for the bug and triage counts.
      fetchAllRows<{ project_id: string; status: string; type: string }>((from, to) =>
        supabase
          .from("tickets")
          .select("project_id, status, type")
          .not("status", "in", "(done,cancelled)")
          .order("id")
          .range(from, to),
      ),
    ]);

    projects = projectRows;
    const countsFor = (projectId: string) =>
      (counts[projectId] ??= { features: 0, openBugs: 0, triage: 0 });
    for (const feature of featureRows) countsFor(feature.project_id).features += 1;
    for (const ticket of ticketRows) {
      if (ticket.type === "bug") countsFor(ticket.project_id).openBugs += 1;
      if (ticket.status === "triage") countsFor(ticket.project_id).triage += 1;
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Lataus epäonnistui.";
  }

  return (
    <ProjectsOverview
      userId={authData.user.id}
      projects={projects}
      counts={counts}
      loadError={loadError}
    />
  );
}
