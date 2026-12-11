"use client";

import { FEATURE_STAGES, featureProgress } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { AddInput } from "./ui";

export function FeaturesTab() {
  const { features, tickets, milestones, createFeature, openFeature } = useProject();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-7">
      {FEATURE_STAGES.map((stage) => {
        const rows = features
          .filter((f) => f.stage === stage.id)
          .sort((a, b) => a.position - b.position);
        // Idea is always shown: it holds the quick-add input.
        if (rows.length === 0 && stage.id !== "idea") return null;
        return (
          <section key={stage.id} className="mb-6">
            <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#8b8998]">
              {stage.label}
              <span className="font-normal normal-case tracking-normal">{rows.length}</span>
            </h2>
            {rows.length > 0 && (
              <ul className="overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white">
                {rows.map((feature) => {
                  const progress = featureProgress(feature.id, tickets);
                  const milestone = milestones.find((m) => m.id === feature.milestone_id);
                  return (
                    <li key={feature.id} className="border-b border-[#f0f0f5] last:border-b-0">
                      <button
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#fafafd]"
                        onClick={() => openFeature(feature.id)}
                      >
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {feature.title}
                        </span>
                        {milestone && (
                          <span className="shrink-0 truncate text-xs text-[#8b8998]">{milestone.name}</span>
                        )}
                        {progress.total > 0 && (
                          <span className="shrink-0 text-xs tabular-nums text-[#6e6c7d]">
                            {progress.done}/{progress.total}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {stage.id === "idea" && (
              <AddInput
                className="mt-2"
                placeholder="Uusi idea…"
                onAdd={(title) => void createFeature(title)}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
