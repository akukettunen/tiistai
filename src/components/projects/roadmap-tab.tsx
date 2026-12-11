"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { helsinkiDate } from "@/lib/planning";
import {
  FEATURE_STAGES,
  countdown,
  countdownLabel,
  featureProgress,
  labelOf,
  milestoneProgress,
  openMilestones,
  shippedMilestones,
  shortDateFi,
  type Feature,
  type Milestone,
} from "@/lib/projects";
import { useProject } from "./project-workspace";
import { AddInput, inputClass, primaryButton } from "./ui";

/** Droppable id of the column for features with no milestone. */
const LATER = "later";

export function RoadmapTab() {
  const { milestones, features, tickets, updateFeature, createFeature, openMilestone } = useProject();
  const dndId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showShipped, setShowShipped] = useState(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const open = openMilestones(milestones);
  const shipped = shippedMilestones(milestones);
  const active = activeId ? features.find((f) => f.id === activeId) : null;
  // Shipped features with no milestone are history; they stay on the Features tab.
  const later = features.filter((f) => f.milestone_id === null && f.stage !== "shipped").sort(byScopeThenPosition);

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const feature = features.find((f) => f.id === event.active.id);
    const target = event.over?.id as string | undefined;
    if (!feature || !target) return;
    const milestoneId = target === LATER ? null : target;
    if (feature.milestone_id === milestoneId) return;
    void updateFeature(feature.id, { milestone_id: milestoneId });
  }

  return (
    <div className="flex min-h-full flex-col">
      <DndContext
        id={dndId}
        sensors={sensors}
        onDragStart={(event) => setActiveId(String(event.active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="flex items-start gap-3 overflow-x-auto px-4 py-4 md:px-7">
          {open.map((milestone) => {
            const progress = milestoneProgress(milestone, features, tickets);
            const unbroken = new Set(progress.unbrokenMust.map((f) => f.id));
            const own = features.filter((f) => f.milestone_id === milestone.id).sort(byScopeThenPosition);
            return (
              <Column
                key={milestone.id}
                id={milestone.id}
                label={milestone.name}
                header={
                  <button
                    type="button"
                    onClick={() => openMilestone(milestone.id)}
                    className="mb-2 w-full rounded-xl px-2 py-1.5 text-left hover:bg-white"
                  >
                    <MilestoneSummary milestone={milestone} />
                  </button>
                }
              >
                {own.map((feature) => (
                  <DraggableFeature key={feature.id} feature={feature} inMilestone noTickets={unbroken.has(feature.id)} />
                ))}
              </Column>
            );
          })}

          <Column
            id={LATER}
            label="Myöhemmin"
            header={
              <div className="mb-2 px-2 py-1.5">
                <h2 className="text-sm font-semibold text-[#29283a]">Myöhemmin</h2>
                <p className="text-xs text-[#6e6c7d]">Ei milestonea · {later.length}</p>
              </div>
            }
            footer={<AddInput placeholder="Uusi idea…" onAdd={(title) => void createFeature(title)} />}
          >
            {later.map((feature) => (
              <DraggableFeature key={feature.id} feature={feature} />
            ))}
          </Column>

          <NewMilestone />
        </div>
        <DragOverlay>
          {active ? <FeatureCard feature={active} inMilestone={active.milestone_id !== null} dragging /> : null}
        </DragOverlay>
      </DndContext>

      {shipped.length > 0 && (
        <section className="px-4 pb-6 md:px-7">
          <button
            type="button"
            aria-expanded={showShipped}
            onClick={() => setShowShipped((value) => !value)}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-[#8b8998] hover:text-[#29283a]"
          >
            {showShipped ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Julkaistu ({shipped.length})
          </button>
          {showShipped && (
            <ul className="mt-2 max-w-3xl overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white">
              {shipped.map((milestone) => {
                const progress = milestoneProgress(milestone, features, tickets);
                return (
                  <li key={milestone.id} className="border-b border-[#f0f0f5] last:border-b-0">
                    <button
                      type="button"
                      onClick={() => openMilestone(milestone.id)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-[#fafafd]"
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">{milestone.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-[#6e6c7d]">
                        Must {progress.must.done}/{progress.must.total}
                      </span>
                      <span className="shrink-0 text-xs text-[#6e6c7d]">
                        julkaistu {shortDateFi(helsinkiDate(milestone.shipped_at!))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function byScopeThenPosition(a: Feature, b: Feature) {
  if (a.scope !== b.scope) return a.scope === "must" ? -1 : 1;
  return a.position - b.position;
}

/**
 * Name, date with days left, and the counts that say where a milestone stands.
 * Shared by the roadmap column header and the milestone panel.
 */
export function MilestoneSummary({ milestone, hideName = false }: { milestone: Milestone; hideName?: boolean }) {
  const { features, tickets, today } = useProject();
  const progress = milestoneProgress(milestone, features, tickets);
  const left = countdown(milestone, today);
  const overdue = left.kind === "overdue";

  return (
    <div>
      {!hideName && <h2 className="truncate text-sm font-semibold text-[#29283a]">{milestone.name}</h2>}
      <p className={`text-xs ${overdue ? "font-semibold text-[#c62f3a]" : "text-[#6e6c7d]"}`}>
        {milestone.target_date
          ? [shortDateFi(milestone.target_date), countdownLabel(left)].filter(Boolean).join(" · ")
          : "Ei päivämäärää"}
      </p>
      <p className="mt-1 text-xs tabular-nums text-[#4a4858]">
        Must {progress.must.done}/{progress.must.total}
        {progress.nice.total > 0 && ` · Nice ${progress.nice.done}/${progress.nice.total}`}
        {progress.added > 0 && (
          <span className="text-[#b45309]"> · +{progress.added} lisätty aloituksen jälkeen</span>
        )}
      </p>
      {progress.unbrokenMust.length > 0 && (
        <p className="text-xs text-[#b45309]">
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

function Column({
  id,
  label,
  header,
  footer,
  children,
}: {
  id: string;
  label: string;
  header: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={`flex w-64 shrink-0 flex-col rounded-2xl border p-2.5 transition-colors ${
        isOver ? "border-[#6c63ff] bg-[#f3f2ff]" : "border-[#e5e5ec] bg-[#efeff4]"
      }`}
    >
      {header}
      <ul className="mb-2 min-h-10 flex-1 space-y-2 px-0.5 pb-0.5">{children}</ul>
      {footer}
    </section>
  );
}

function DraggableFeature({
  feature,
  inMilestone = false,
  noTickets = false,
}: {
  feature: Feature;
  inMilestone?: boolean;
  noTickets?: boolean;
}) {
  const { openFeature } = useProject();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: feature.id });
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => openFeature(feature.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "Enter") openFeature(feature.id);
      }}
      className={`cursor-grab list-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#6c63ff] ${
        isDragging ? "opacity-30" : ""
      }`}
    >
      <FeatureCard feature={feature} inMilestone={inMilestone} noTickets={noTickets} />
    </li>
  );
}

function FeatureCard({
  feature,
  inMilestone,
  noTickets = false,
  dragging = false,
}: {
  feature: Feature;
  inMilestone: boolean;
  noTickets?: boolean;
  dragging?: boolean;
}) {
  const { tickets } = useProject();
  const progress = featureProgress(feature.id, tickets);
  return (
    <div
      className={`rounded-xl border border-[#e5e5ec] bg-white px-3 py-2.5 text-left shadow-sm ${
        dragging ? "rotate-1 shadow-lg" : "hover:border-[#cfcde0]"
      }`}
    >
      <p className="text-sm font-medium leading-5 text-[#29283a]">{feature.title}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6e6c7d]">
        {inMilestone && (
          <span
            className={`rounded px-1 font-semibold ${
              feature.scope === "must" ? "bg-[#eeedff] text-[#5b52e6]" : "bg-[#f2f2f7] text-[#6e6c7d]"
            }`}
          >
            {feature.scope === "must" ? "Must" : "Nice"}
          </span>
        )}
        <span>{labelOf(FEATURE_STAGES, feature.stage)}</span>
        {progress.total > 0 && (
          <span className="ml-auto tabular-nums">
            {progress.done}/{progress.total}
          </span>
        )}
        {noTickets && <span className="ml-auto font-semibold text-[#b45309]">ei tikettejä</span>}
      </div>
    </div>
  );
}

function NewMilestone() {
  const { createMilestone } = useProject();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    const created = await createMilestone({ name, target_date: date || null });
    setSaving(false);
    if (created) {
      setName("");
      setDate("");
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 w-48 shrink-0 items-center gap-1.5 rounded-2xl border border-dashed border-[#cfcde0] px-3 text-sm font-semibold text-[#6e6c7d] hover:border-[#6c63ff] hover:text-[#6c63ff]"
      >
        <Plus size={15} /> Milestone
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="w-64 shrink-0 space-y-2 rounded-2xl border border-[#e5e5ec] bg-white p-3">
      <input
        className={inputClass}
        placeholder="Nimi, esim. v0.3"
        aria-label="Milestonen nimi"
        value={name}
        maxLength={80}
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      <input
        type="date"
        className={inputClass}
        aria-label="Tavoitepäivä"
        value={date}
        onChange={(event) => setDate(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="h-9 rounded-lg px-3 text-sm font-semibold text-[#6e6c7d] hover:bg-[#f2f2f6]"
          onClick={() => setOpen(false)}
        >
          Peruuta
        </button>
        <button type="submit" className={primaryButton} disabled={!name.trim() || saving}>
          Lisää
        </button>
      </div>
    </form>
  );
}
