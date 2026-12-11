"use client";

import { TONES, milestoneDateTone } from "@/lib/project-colors";
import { countdown, countdownLabel, milestoneProgress, shortDateFi, type Milestone } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { ProgressBar } from "./ui";

/**
 * Name, date with days left, and the counts that say where a milestone stands.
 * Shared by the plan outline's section header (`inline`) and the milestone panel.
 */
export function MilestoneSummary({
  milestone,
  hideName = false,
  inline = false,
}: {
  milestone: Milestone;
  hideName?: boolean;
  inline?: boolean;
}) {
  const { features, tickets, today } = useProject();
  const progress = milestoneProgress(milestone, features, tickets);
  const left = countdown(milestone, today);
  const dateTone = milestoneDateTone(left);
  const amber = TONES.amber.text;

  return (
    <div className={inline ? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5" : ""}>
      {!hideName && <h2 className="truncate text-sm font-semibold text-[#29283a]">{milestone.name}</h2>}
      <p
        className={`text-xs ${dateTone ? "font-semibold" : "text-[#6e6c7d]"}`}
        style={dateTone ? { color: TONES[dateTone].text } : undefined}
      >
        {milestone.target_date
          ? [shortDateFi(milestone.target_date), countdownLabel(left)].filter(Boolean).join(" · ")
          : "Ei päivämäärää"}
      </p>
      <p className={`flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums text-[#4a4858] ${inline ? "" : "mt-1"}`}>
        <span>
          Must {progress.must.done}/{progress.must.total}
        </span>
        <ProgressBar done={progress.must.done} total={progress.must.total} label="Must-tikettien eteneminen" />
        {progress.nice.total > 0 && (
          <span>
            · Nice {progress.nice.done}/{progress.nice.total}
          </span>
        )}
        {progress.added > 0 && <span style={{ color: amber }}>· +{progress.added} lisätty aloituksen jälkeen</span>}
      </p>
      {progress.unbrokenMust.length > 0 && (
        <p className="text-xs" style={{ color: amber }}>
          {progress.unbrokenMust.length} must-featurea ilman tikettejä
        </p>
      )}
      {progress.checklist.total > 0 && (
        <p className="text-xs tabular-nums text-[#4a4858]">
          Checklist {progress.checklist.done}/{progress.checklist.total}
        </p>
      )}
    </div>
  );
}
