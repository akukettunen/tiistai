import { redirect } from "next/navigation";
import {
  ProjectsOverview,
  type MilestoneInfo,
  type ProjectCounts,
} from "@/components/projects/projects-overview";
import { todayIso } from "@/lib/planning";
import {
  milestoneProgress,
  nextMilestone,
  fetchAllRows,
  type Feature,
  type Milestone,
  type Project,
  type Ticket,
} from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";

export default async function ProjectsPage() {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) redirect("/auth");

  let projects: Project[] = [];
  const counts: Record<string, ProjectCounts> = {};
  const milestoneInfo: Record<string, MilestoneInfo> = {};
  let loadError: string | null = null;

  try {
    type FeatureRow = Pick<Feature, "id" | "project_id" | "milestone_id" | "scope" | "stage">;
    type TicketRow = Pick<
      Ticket,
      "project_id" | "status" | "type" | "feature_id" | "milestone_id" | "milestone_added_at"
    >;
    const [projectRows, featureRows, ticketRows, milestoneRows] = await Promise.all([
      fetchAllRows<Project>((from, to) =>
        supabase.from("projects").select("*").order("position").order("created_at").range(from, to),
      ),
      fetchAllRows<FeatureRow>((from, to) =>
        supabase
          .from("project_features")
          .select("id, project_id, milestone_id, scope, stage")
          .order("id")
          .range(from, to),
      ),
      // Done tickets are needed too, for the next milestone's must progress.
      fetchAllRows<TicketRow>((from, to) =>
        supabase
          .from("tickets")
          .select("project_id, status, type, feature_id, milestone_id, milestone_added_at")
          .neq("status", "cancelled")
          .order("id")
          .range(from, to),
      ),
      fetchAllRows<Milestone>((from, to) =>
        supabase.from("milestones").select("*").is("shipped_at", null).order("id").range(from, to),
      ),
    ]);

    projects = projectRows;
    const countsFor = (projectId: string) =>
      (counts[projectId] ??= { features: 0, openBugs: 0, triage: 0 });
    for (const feature of featureRows) countsFor(feature.project_id).features += 1;
    for (const ticket of ticketRows) {
      if (ticket.status === "done") continue;
      if (ticket.type === "bug") countsFor(ticket.project_id).openBugs += 1;
      if (ticket.status === "triage") countsFor(ticket.project_id).triage += 1;
    }

    for (const project of projectRows) {
      const next = nextMilestone(milestoneRows.filter((m) => m.project_id === project.id));
      if (!next) continue;
      const progress = milestoneProgress(
        next,
        featureRows.filter((f) => f.project_id === project.id),
        ticketRows.filter((t) => t.project_id === project.id),
      );
      milestoneInfo[project.id] = { name: next.name, target_date: next.target_date, must: progress.must,
        unbroken: progress.unbrokenMust.length,
      };
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Lataus epäonnistui.";
  }

  return (
    <ProjectsOverview
      userId={authData.user.id}
      projects={projects}
      counts={counts}
      milestoneInfo={milestoneInfo}
      today={todayIso()}
      loadError={loadError}
    />
  );
}
