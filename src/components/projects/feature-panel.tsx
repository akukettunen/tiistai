"use client";

import type { JSONContent } from "@tiptap/react";
import { Trash2 } from "lucide-react";
import { DocEditor } from "@/components/doc-editor";
import { GUIDE } from "@/lib/project-guide";
import { STAGE_TONE, STATUS_TONE } from "@/lib/project-colors";
import {
  ALL_STATUSES,
  FEATURE_STAGES,
  byPosition,
  featureAreaIds,
  inShippedMilestone,
  isEmptyDoc,
  labelOf,
  liveTagIds,
  openMilestones,
  ticketKey,
  type FeatureScope,
  type FeatureStage,
  type RichText,
} from "@/lib/projects";
import { Breadcrumb } from "./breadcrumb";
import { useProject } from "./project-workspace";
import { TagPicker } from "./tag-picker";
import { AreaChip } from "./ticket-card";
import {
  AddTicketButton,
  EditableTitle,
  Hint,
  SidePanel,
  ToneChip,
  ToneDot,
  dangerButton,
  editorFrame,
  selectClass,
  useDebouncedSave,
} from "./ui";

export function FeaturePanel({ featureId }: { featureId: string }) {
  const {
    project,
    features,
    tickets,
    milestones,
    updateFeature,
    deleteFeature,
    newTicket,
    openTicket,
    openFeature,
    openMilestone,
    tags,
  } = useProject();
  const feature = features.find((f) => f.id === featureId);
  const saveDescription = useDebouncedSave<JSONContent>((content) =>
    void updateFeature(featureId, { description: content as RichText }),
  );

  if (!feature) return null;

  const ownTickets = tickets.filter((t) => t.feature_id === feature.id).sort(byPosition);
  // "planned" is driven by milestones; offer it only when it is already set.
  const stages = FEATURE_STAGES.filter((s) => s.id !== "planned" || feature.stage === "planned");

  // A shipped milestone takes nothing new; it is listed only when it is the current value.
  const milestoneOptions = [
    ...milestones.filter((m) => m.id === feature.milestone_id && m.shipped_at !== null),
    ...openMilestones(milestones),
  ];

  const milestone = milestones.find((m) => m.id === feature.milestone_id);
  const own = liveTagIds(feature.area_ids ?? [], tags, "area");
  // Areas that come only from the feature's tickets; its own are edited in the picker.
  const fromTickets = featureAreaIds(feature, tickets, tags)
    .filter((id) => !own.includes(id))
    .map((id) => tags.find((tag) => tag.id === id))
    .filter((tag) => tag !== undefined);

  function remove() {
    const note = ownTickets.length
      ? ` Sen ${ownTickets.length} tikettiä säilyvät ilman featurea.`
      : "";
    if (window.confirm(`Poistetaanko feature "${feature!.title}"?${note}`)) {
      void deleteFeature(feature!.id);
    }
  }

  return (
    <SidePanel
      label={`Feature: ${feature.title}`}
      onClose={() => openFeature(null)}
      header={
        <Breadcrumb
          crumbs={[
            milestone
              ? {
                  key: "milestone",
                  label: milestone.name,
                  onOpen: () => {
                    openFeature(null);
                    openMilestone(milestone.id);
                  },
                }
              : { key: "milestone", label: feature.stage === "idea" ? "Ideat" : "Myöhemmin" },
            { key: "feature", label: "Feature" },
          ]}
        />
      }
    >
      <div className="px-3 pt-3">
        <EditableTitle value={feature.title} onSave={(title) => void updateFeature(feature.id, { title })} />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <label className="flex items-center gap-2 text-xs font-semibold text-[#6e6c7d]">
          Vaihe
          <ToneDot tone={STAGE_TONE[feature.stage]} label={labelOf(FEATURE_STAGES, feature.stage)} />
          <select
            className={selectClass}
            value={feature.stage}
            onChange={(event) =>
              void updateFeature(feature.id, { stage: event.target.value as FeatureStage })
            }
          >
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-[#6e6c7d]">
          Milestone
          <select
            className={`${selectClass} max-w-44`}
            value={feature.milestone_id ?? ""}
            onChange={(event) => void updateFeature(feature.id, { milestone_id: event.target.value || null })}
          >
            <option value="">Ei milestonea</option>
            {milestoneOptions.map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.name}
              </option>
            ))}
          </select>
        </label>
        {feature.milestone_id && (
          <div
            className="inline-grid grid-cols-2 gap-1 rounded-lg bg-[#ebebf2] p-0.5"
            role="group"
            aria-label="Must vai nice"
          >
            {(["must", "nice"] as FeatureScope[]).map((scope) => (
              <button
                key={scope}
                type="button"
                aria-pressed={feature.scope === scope}
                onClick={() => void updateFeature(feature.id, { scope })}
                className={`h-8 rounded-md px-2.5 text-xs font-semibold ${
                  feature.scope === scope ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d] hover:text-[#29283a]"
                }`}
              >
                {scope === "must" ? "Must" : "Nice"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-5 pb-3">
        <span className="text-xs font-semibold text-[#6e6c7d]">Alue</span>
        <div className="min-w-40 flex-1">
          <TagPicker
            kind="area"
            selected={own}
            onChange={(ids) => void updateFeature(feature.id, { area_ids: liveTagIds(ids, tags, "area") })}
          />
        </div>
        {fromTickets.length > 0 && (
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-[#8b8998]">
            tiketeistä:
            {fromTickets.map((tag) => (
              <AreaChip key={tag.id} name={tag.name} color={tag.color} />
            ))}
          </span>
        )}
      </div>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Kuvaus</h3>
        {isEmptyDoc(feature.description) && (
          <Hint className="mb-2">{feature.stage === "idea" ? GUIDE.idea.good : GUIDE.feature.good}</Hint>
        )}
        <div className={editorFrame}>
          <DocEditor content={feature.description as JSONContent} onChange={saveDescription} />
        </div>
      </section>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Tiketit ({ownTickets.length})</h3>
        {ownTickets.length > 0 && (
          <ul className="mb-2 overflow-hidden rounded-xl border border-[#e5e5ec]">
            {ownTickets.map((ticket) => (
              <li key={ticket.id} className="border-b border-[#f0f0f5] last:border-b-0">
                <button
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#fafafd]"
                  onClick={() => openTicket(ticket.id)}
                >
                  <span className="shrink-0 font-mono text-[11px] text-[#8b8998]">
                    {ticketKey(project, ticket)}
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      ticket.status === "cancelled" ? "text-[#9997a5] line-through" : ""
                    }`}
                  >
                    {ticket.title}
                  </span>
                  <ToneChip tone={STATUS_TONE[ticket.status]}>{labelOf(ALL_STATUSES, ticket.status)}</ToneChip>
                </button>
              </li>
            ))}
          </ul>
        )}
        {inShippedMilestone(feature, milestones) ? (
          <p className="text-sm text-[#8b8998]">
            Feature on julkaistussa milestonessa, joten siihen ei lisätä tikettejä. Tee jatkotyölle uusi
            tiketti tai feature.
          </p>
        ) : (
          <AddTicketButton onClick={() => newTicket({ feature_id: feature.id })} />
        )}
      </section>

      <div className="border-t border-[#f0f0f5] px-5 py-3">
        <button className={dangerButton} onClick={remove}>
          <Trash2 size={15} /> Poista feature
        </button>
      </div>
    </SidePanel>
  );
}
