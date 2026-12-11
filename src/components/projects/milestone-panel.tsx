"use client";

import { useState } from "react";
import { Rocket, Trash2, Undo2, X } from "lucide-react";
import { helsinkiDate } from "@/lib/planning";
import { GUIDE } from "@/lib/project-guide";
import { STAGE_TONE, STATUS_TONE } from "@/lib/project-colors";
import {
  ALL_STATUSES,
  FEATURE_STAGES,
  byPosition,
  featureProgress,
  labelOf,
  shortDateFi,
  ticketKey,
  type ChecklistItem,
} from "@/lib/projects";
import { Breadcrumb } from "./breadcrumb";
import { useProject } from "./project-workspace";
import { MilestoneSummary } from "./milestone-summary";
import { ShipDialog } from "./ship-dialog";
import {
  AddInput,
  AddTicketButton,
  EditableTitle,
  Hint,
  SidePanel,
  ToneChip,
  dangerButton,
  ghostButton,
  inputClass,
  primaryButton,
  useDebouncedSave,
} from "./ui";

export function MilestonePanel({ milestoneId }: { milestoneId: string }) {
  const {
    project,
    milestones,
    features,
    tickets,
    updateMilestone,
    deleteMilestone,
    unshipMilestone,
    newTicket,
    openMilestone,
    openFeature,
    openTicket,
  } = useProject();
  const milestone = milestones.find((m) => m.id === milestoneId);
  const [shipping, setShipping] = useState(false);
  const [description, setDescription] = useState(milestone?.description ?? "");
  // Flushes on unmount, so closing the panel with Esc right after typing keeps the text.
  const saveDescription = useDebouncedSave<string>((value) => void updateMilestone(milestoneId, { description: value }));

  if (!milestone) return null;
  const shipped = milestone.shipped_at !== null;

  const ownFeatures = features
    .filter((f) => f.milestone_id === milestone.id)
    .sort((a, b) => (a.scope === b.scope ? a.position - b.position : a.scope === "must" ? -1 : 1));
  const looseTickets = tickets.filter((t) => t.feature_id === null && t.milestone_id === milestone.id).sort(byPosition);

  function saveChecklist(checklist: ChecklistItem[]) {
    void updateMilestone(milestone!.id, { checklist });
  }

  function remove() {
    const note = ownFeatures.length || looseTickets.length ? " Sen featuret siirtyvät Myöhemmin-osioon." : "";
    if (window.confirm(`Poistetaanko milestone "${milestone!.name}"?${note} Featureita tai tikettejä ei poisteta.`)) {
      void deleteMilestone(milestone!.id);
    }
  }

  return (
    <SidePanel
      label={`Milestone: ${milestone.name}`}
      onClose={() => openMilestone(null)}
      header={
        <Breadcrumb
          crumbs={[
            {
              key: "milestone",
              label: shipped
                ? `Milestone · julkaistu ${shortDateFi(helsinkiDate(milestone.shipped_at!))}`
                : "Milestone",
            },
          ]}
        />
      }
    >
      <div className="px-3 pt-3">
        {shipped ? (
          <h2 className="px-2 py-1 text-xl font-semibold leading-7">{milestone.name}</h2>
        ) : (
          <EditableTitle
            value={milestone.name}
            onSave={(name) => void updateMilestone(milestone.id, { name: name.slice(0, 80) })}
          />
        )}
      </div>

      <div className="px-5 py-3">
        <MilestoneSummary milestone={milestone} hideName />
      </div>

      {!shipped && (
        <div className="flex flex-wrap items-end gap-4 border-t border-[#f0f0f5] px-5 py-3">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Tavoitepäivä</span>
            <input
              type="date"
              className={`${inputClass} w-44`}
              value={milestone.target_date ?? ""}
              onChange={(event) => void updateMilestone(milestone.id, { target_date: event.target.value || null })}
            />
          </label>
          <div className="pb-2 text-xs text-[#6e6c7d]">
            {milestone.started_at ? (
              <>Aloitettu {shortDateFi(helsinkiDate(milestone.started_at))}</>
            ) : (
              <button
                type="button"
                className="font-semibold text-[#6c63ff] hover:underline"
                onClick={() => void updateMilestone(milestone.id, { started_at: new Date().toISOString() })}
              >
                Merkitse aloitetuksi
              </button>
            )}
          </div>
        </div>
      )}

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Kuvaus</h3>
        {!shipped && description.trim() === "" && <Hint className="mb-2">{GUIDE.milestone.good}</Hint>}
        <textarea
          className={`${inputClass} h-20 py-2`}
          aria-label="Kuvaus"
          value={description}
          readOnly={shipped}
          onChange={(event) => {
            setDescription(event.target.value);
            saveDescription(event.target.value);
          }}
        />
      </section>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Featuret ({ownFeatures.length})</h3>
        {ownFeatures.length === 0 ? (
          <p className="text-sm text-[#8b8998]">
            Ei featureita. Raahaa niitä tähän Suunnitelmassa tai valitse milestone featuren paneelista.
          </p>
        ) : (
          <ul className="overflow-hidden rounded-xl border border-[#e5e5ec]">
            {ownFeatures.map((feature) => {
              const progress = featureProgress(feature.id, tickets);
              return (
                <li key={feature.id} className="border-b border-[#f0f0f5] last:border-b-0">
                  <button
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#fafafd]"
                    onClick={() => openFeature(feature.id)}
                  >
                    <span
                      className={`shrink-0 rounded px-1 text-[11px] font-semibold ${
                        feature.scope === "must" ? "bg-[#eeedff] text-[#5b52e6]" : "bg-[#f2f2f7] text-[#6e6c7d]"
                      }`}
                    >
                      {feature.scope === "must" ? "Must" : "Nice"}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{feature.title}</span>
                    {progress.total > 0 && (
                      <span className="shrink-0 text-xs tabular-nums text-[#6e6c7d]">
                        {progress.done}/{progress.total}
                      </span>
                    )}
                    <ToneChip tone={STAGE_TONE[feature.stage]}>{labelOf(FEATURE_STAGES, feature.stage)}</ToneChip>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">
          Irralliset tiketit ({looseTickets.length}) · bugit ja chore-työt, joiden pitää ehtiä mukaan
        </h3>
        {looseTickets.length > 0 && (
          <ul className="mb-2 overflow-hidden rounded-xl border border-[#e5e5ec]">
            {looseTickets.map((ticket) => (
              <li key={ticket.id} className="border-b border-[#f0f0f5] last:border-b-0">
                <button
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#fafafd]"
                  onClick={() => openTicket(ticket.id)}
                >
                  <span className="shrink-0 font-mono text-[11px] text-[#8b8998]">{ticketKey(project, ticket)}</span>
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
        {!shipped && (
          <AddTicketButton
            label="Tiketti milestoneen"
            onClick={() => newTicket({ status: "todo", milestone_id: milestone.id })}
          />
        )}
      </section>

      <section className="border-t border-[#f0f0f5] px-5 py-4">
        <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Julkaisun checklist</h3>
        <Checklist items={milestone.checklist} readOnly={shipped} onChange={saveChecklist} />
      </section>

      <div className="flex items-center gap-2 border-t border-[#f0f0f5] px-5 py-3">
        {shipped ? (
          <button className={ghostButton} onClick={() => void unshipMilestone(milestone.id)}>
            <Undo2 size={15} /> Peru julkaisu
          </button>
        ) : (
          <button className={primaryButton} onClick={() => setShipping(true)}>
            <Rocket size={15} /> Merkitse julkaistuksi
          </button>
        )}
        <button className={`${dangerButton} ml-auto`} onClick={remove}>
          <Trash2 size={15} /> Poista milestone
        </button>
      </div>

      {shipping && <ShipDialog milestoneId={milestone.id} onClose={() => setShipping(false)} />}
    </SidePanel>
  );
}

function Checklist({
  items,
  readOnly,
  onChange,
}: {
  items: ChecklistItem[];
  readOnly: boolean;
  onChange: (items: ChecklistItem[]) => void;
}) {
  return (
    <div>
      {items.length === 0 && readOnly && <p className="text-sm text-[#8b8998]">Ei kohtia.</p>}
      <ul className="space-y-1">
        {items.map((item, index) => (
          <li key={index} className="group flex items-center gap-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-sm hover:bg-[#fafafd]">
              <input
                type="checkbox"
                className="size-4 accent-[#6c63ff]"
                checked={item.done}
                disabled={readOnly}
                onChange={() => onChange(items.map((it, i) => (i === index ? { ...it, done: !it.done } : it)))}
              />
              <span className={`min-w-0 flex-1 ${item.done ? "text-[#9997a5] line-through" : ""}`}>{item.text}</span>
            </label>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Poista kohta: ${item.text}`}
                className="rounded p-1 text-[#a8a6b5] hover:bg-[#f2f2f6] hover:text-[#c62f3a]"
                onClick={() => onChange(items.filter((_, i) => i !== index))}
              >
                <X size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <AddInput
          className="mt-2"
          placeholder="Lisää kohta…"
          onAdd={(text) => onChange([...items, { text, done: false }])}
        />
      )}
    </div>
  );
}
