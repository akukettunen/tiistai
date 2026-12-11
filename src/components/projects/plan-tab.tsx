"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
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
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, PanelRight, Plus } from "lucide-react";
import { GUIDE } from "@/lib/project-guide";
import { STAGE_TONE, STATUS_TONE, TONES } from "@/lib/project-colors";
import { helsinkiDate } from "@/lib/planning";
import {
  ALL_STATUSES,
  FEATURE_STAGES,
  canDragFeature,
  featureAreaIds,
  featureDropPatch,
  inShippedMilestone,
  isExpanded,
  labelOf,
  milestoneProgress,
  planSections,
  shortDateFi,
  tagsOfKind,
  ticketKey,
  type Feature,
  type PlanDropTarget,
  type PlanFeatureRow,
  type Ticket,
  type TicketStatus,
} from "@/lib/projects";
import { GuideCard, useGuide } from "./guide-card";
import { MilestoneSummary } from "./milestone-summary";
import { NewFeatureDialog, type NewFeaturePreset } from "./new-feature-dialog";
import { useProject } from "./project-workspace";
import { ChecklistCount } from "./checklist";
import { AreaChip, TagChip, TypeIcon } from "./ticket-card";
import { AddTicketButton, Hint, ProgressBar, ToneChip, ToneDot, inputClass, primaryButton } from "./ui";
import { useLocalStorage } from "./use-local-storage";

const LATER = "later";
const IDEAS = "ideas";
const SHIPPED = "shipped";

type Saved = { sections: Record<string, boolean>; features: Record<string, boolean> };
const NOTHING_SAVED: Saved = { sections: {}, features: {} };

function parseSaved(raw: string | null): Saved {
  if (!raw) return NOTHING_SAVED;
  try {
    const value = JSON.parse(raw) as Partial<Saved> | null;
    return { sections: value?.sections ?? {}, features: value?.features ?? {} };
  } catch {
    return NOTHING_SAVED;
  }
}

function dropTarget(sectionId: string): PlanDropTarget {
  if (sectionId === LATER) return { kind: "later" };
  if (sectionId === IDEAS) return { kind: "ideas" };
  return { kind: "milestone", id: sectionId };
}

/**
 * The whole plan as one outline: milestones, their features, and each
 * feature's tickets. Features drag between sections to change their milestone.
 */
export function PlanTab() {
  const { project, milestones, features, tickets, updateFeature, openMilestone, openFeature, notify } =
    useProject();
  const guide = useGuide("plan");
  const dndId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [newFeature, setNewFeature] = useState<NewFeaturePreset | null>(null);
  const [savedRaw, save] = useLocalStorage(`tiistai.plan.${project.id}`);
  const saved = useMemo(() => parseSaved(savedRaw), [savedRaw]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const sections = useMemo(() => planSections(milestones, features, tickets), [milestones, features, tickets]);
  const active = activeId ? features.find((f) => f.id === activeId) : null;
  const firstMilestoneId = sections.milestones[0]?.milestone.id;

  function sectionOpen(id: string) {
    const fallback = id === firstMilestoneId || id === LATER || id === IDEAS;
    return isExpanded(saved.sections, id, fallback);
  }
  function toggleSection(id: string) {
    save(JSON.stringify({ ...saved, sections: { ...saved.sections, [id]: !sectionOpen(id) } }));
  }
  function featureOpen(feature: Feature) {
    return isExpanded(saved.features, feature.id, feature.stage === "building");
  }
  function toggleFeature(feature: Feature) {
    save(JSON.stringify({ ...saved, features: { ...saved.features, [feature.id]: !featureOpen(feature) } }));
  }

  // Every feature the outline lists, for "Avaa kaikki" / "Sulje kaikki".
  const listed = [...sections.milestones.flatMap((m) => m.features), ...sections.later, ...sections.ideas].map(
    (row) => row.feature,
  );
  const allOpen = listed.length > 0 && listed.every((feature) => featureOpen(feature));
  function setAll(open: boolean) {
    const featureState = Object.fromEntries(listed.map((feature) => [feature.id, open]));
    // Opening everything also opens the sections, or the tickets would still be hidden.
    const sectionState = open
      ? Object.fromEntries([...sections.milestones.map((m) => m.milestone.id), LATER, IDEAS].map((id) => [id, true]))
      : {};
    save(
      JSON.stringify({
        sections: { ...saved.sections, ...sectionState },
        features: { ...saved.features, ...featureState },
      }),
    );
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const feature = features.find((f) => f.id === event.active.id);
    const target = event.over?.id as string | undefined;
    if (!feature || !target) return;
    const { patch, redirected } = featureDropPatch(feature, dropTarget(target));
    if (patch) void updateFeature(feature.id, patch);
    if (redirected) notify("Työn alla olevaa featurea ei voi palauttaa ideaksi. Siirretty Myöhemmin-osioon.");
  }

  function rows(list: PlanFeatureRow[], place: "milestone" | "later" | "ideas") {
    return list.map((row) => (
      <FeatureRow
        key={row.feature.id}
        row={row}
        place={place}
        open={featureOpen(row.feature)}
        onToggle={() => toggleFeature(row.feature)}
      />
    ));
  }

  const shippedCount = sections.shipped.milestones.length + sections.shipped.features.length;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 md:px-7">
      {/* The project header's Ohje button reopens it. */}
      {guide.open && (
        <div className="mb-3">
          <GuideCard page="plan" onClose={guide.toggle} />
        </div>
      )}

      {listed.length > 0 && (
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            onClick={() => setAll(!allOpen)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-[#6e6c7d] hover:bg-[#efeff4] hover:text-[#29283a]"
          >
            {allOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
            {allOpen ? "Sulje kaikki" : "Avaa kaikki"}
          </button>
        </div>
      )}

      <DndContext
        id={dndId}
        sensors={sensors}
        onDragStart={(event) => setActiveId(String(event.active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="space-y-3">
          {sections.milestones.map(({ milestone, features: own, looseTickets }) => (
            <Section
              key={milestone.id}
              id={milestone.id}
              label={milestone.name}
              open={sectionOpen(milestone.id)}
              onToggle={() => toggleSection(milestone.id)}
              header={
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 px-1.5 py-1">
                  <h2 className="truncate text-sm font-semibold text-[#29283a]">{milestone.name}</h2>
                  <MilestoneSummary milestone={milestone} hideName inline />
                </div>
              }
              action={
                <RowAction label={`Avaa milestone ${milestone.name}`} onClick={() => openMilestone(milestone.id)}>
                  <PanelRight size={15} />
                </RowAction>
              }
            >
              {rows(own, "milestone")}
              {looseTickets.length > 0 && (
                <li className="list-none pt-1">
                  <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#8b8998]">
                    Irtotiketit
                  </h3>
                  <ul className="overflow-hidden rounded-xl border border-[#e5e5ec] bg-white">
                    {looseTickets.map((ticket) => (
                      <TicketRow key={ticket.id} ticket={ticket} />
                    ))}
                  </ul>
                </li>
              )}
              <li className="list-none">
                <AddTicketButton label="Feature" onClick={() => setNewFeature({ milestone_id: milestone.id })} />
              </li>
            </Section>
          ))}

          <NewMilestone />

          <Section
            id={LATER}
            label="Myöhemmin"
            open={sectionOpen(LATER)}
            onToggle={() => toggleSection(LATER)}
            header={
              <SectionTitle title="Myöhemmin" count={sections.later.length} note="Featuret ilman milestonea" />
            }
          >
            {rows(sections.later, "later")}
            <li className="list-none">
              <AddTicketButton label="Feature" onClick={() => setNewFeature({ stage: "shaped" })} />
            </li>
          </Section>

          <Section
            id={IDEAS}
            label="Ideat"
            open={sectionOpen(IDEAS)}
            onToggle={() => toggleSection(IDEAS)}
            header={<SectionTitle title="Ideat" count={sections.ideas.length} note="Ei vielä muotoiltu" />}
          >
            {rows(sections.ideas, "ideas")}
            <li className="list-none">
              <AddTicketButton label="Idea" onClick={() => setNewFeature({ stage: "idea" })} />
            </li>
          </Section>
        </div>

        <DragOverlay>
          {active ? (
            <div className="rotate-1 rounded-xl border border-[#cfcde0] bg-white px-3 py-2 text-sm font-medium shadow-lg">
              {active.title}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {newFeature && <NewFeatureDialog preset={newFeature} onClose={() => setNewFeature(null)} />}

      {shippedCount > 0 && (
        <section className="mt-5">
          <button
            type="button"
            aria-expanded={sectionOpen(SHIPPED)}
            onClick={() => toggleSection(SHIPPED)}
            className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-[#8b8998] hover:text-[#29283a]"
          >
            {sectionOpen(SHIPPED) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Julkaistu ({shippedCount})
          </button>
          {sectionOpen(SHIPPED) && (
            <ul className="mt-2 overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white">
              {sections.shipped.milestones.map((milestone) => {
                const progress = milestoneProgress(milestone, features, tickets);
                return (
                  <li key={milestone.id} className="border-b border-[#f0f0f5] last:border-b-0">
                    <button
                      type="button"
                      onClick={() => openMilestone(milestone.id)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-[#fafafd]"
                    >
                      <ToneDot tone="green" label="Julkaistu" />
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
              {sections.shipped.features.map((feature) => (
                <li key={feature.id} className="border-b border-[#f0f0f5] last:border-b-0">
                  <button
                    type="button"
                    onClick={() => openFeature(feature.id)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-[#fafafd]"
                  >
                    <ToneDot tone="green" label="Julkaistu" />
                    <span className="min-w-0 flex-1 truncate font-medium">{feature.title}</span>
                    <span className="shrink-0 text-xs text-[#6e6c7d]">feature</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function SectionTitle({ title, count, note }: { title: string; count: number; note: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 px-1.5 py-1">
      <h2 className="text-sm font-semibold text-[#29283a]">{title}</h2>
      <span className="text-xs tabular-nums text-[#6e6c7d]">{count}</span>
      <span className="text-xs text-[#8b8998]">{note}</span>
    </div>
  );
}

/** A collapsible group that is also a drop target, open or closed. */
function Section({
  id,
  label,
  open,
  onToggle,
  header,
  action,
  children,
}: {
  id: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  header: ReactNode;
  /** Buttons at the right end of the header; they do not toggle the section. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={`rounded-2xl border p-2 transition-colors ${
        isOver ? "border-[#6c63ff] bg-[#f3f2ff]" : "border-[#e5e5ec] bg-[#efeff4]"
      }`}
    >
      {/* The whole header opens and closes the section; the chevron is the keyboard control. */}
      <div onClick={onToggle} className="flex cursor-pointer items-start gap-1 rounded-xl hover:bg-white/60">
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? `Sulje ${label}` : `Avaa ${label}`}
          className="mt-0.5 rounded-lg p-1.5 text-[#6e6c7d]"
        >
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        {header}
        {action && <span className="flex shrink-0 items-center pr-1 pt-0.5">{action}</span>}
      </div>
      {open && <ul className="mt-1.5 space-y-1.5 pl-1 md:pl-7">{children}</ul>}
    </section>
  );
}

function FeatureRow({
  row,
  place,
  open,
  onToggle,
}: {
  row: PlanFeatureRow;
  place: "milestone" | "later" | "ideas";
  open: boolean;
  onToggle: () => void;
}) {
  const { tickets, tags, milestones, openFeature, newTicket } = useProject();
  const { feature } = row;
  const draggable = canDragFeature(feature);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: feature.id, disabled: !draggable });
  const areas = featureAreaIds(feature, tickets, tags)
    .map((id) => tags.find((tag) => tag.id === id))
    .filter((tag) => tag !== undefined);
  const shipped = inShippedMilestone(feature, milestones);
  // Inside a milestone "planned" says nothing new; elsewhere the stage is the feature's state.
  const showStage =
    place === "later" || (place === "milestone" && (feature.stage === "building" || feature.stage === "shipped"));

  return (
    <li className={`list-none rounded-xl border border-[#e5e5ec] bg-white ${isDragging ? "opacity-30" : ""}`}>
      <div
        ref={setNodeRef}
        {...(draggable ? attributes : {})}
        {...(draggable ? listeners : {})}
        // A click anywhere on the row shows or hides its tickets; a drag (6 px or more) moves the feature.
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          onToggle();
        }}
        className="flex cursor-pointer items-center gap-1.5 rounded-xl px-1.5 py-1.5 outline-none hover:bg-[#fafafd] focus-visible:ring-2 focus-visible:ring-[#6c63ff]"
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "Piilota tiketit" : "Näytä tiketit"}
          className="rounded-lg p-1 text-[#8b8998]"
        >
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {place === "milestone" &&
          (feature.scope === "must" ? (
            <ToneChip tone="violet" solid>
              Must
            </ToneChip>
          ) : (
            <ToneChip tone="grey" outline>
              Nice
            </ToneChip>
          ))}
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-[#29283a]">{feature.title}</span>
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          {areas.map((tag) => (
            <AreaChip key={tag.id} name={tag.name} color={tag.color} />
          ))}
        </span>
        {showStage && <ToneChip tone={STAGE_TONE[feature.stage]}>{labelOf(FEATURE_STAGES, feature.stage)}</ToneChip>}
        {row.unbroken ? (
          <span className="shrink-0 text-[11px] font-semibold" style={{ color: TONES.amber.text }}>
            ei tikettejä
          </span>
        ) : (
          row.progress.total > 0 && (
            <span className="flex shrink-0 items-center gap-1.5 pr-1 text-xs tabular-nums text-[#6e6c7d]">
              <ProgressBar done={row.progress.done} total={row.progress.total} label="Tikettien eteneminen" />
              {row.progress.done}/{row.progress.total}
            </span>
          )
        )}
        {!shipped && (
          <RowAction label={`Lisää tiketti: ${feature.title}`} onClick={() => newTicket({ feature_id: feature.id })}>
            <Plus size={15} />
          </RowAction>
        )}
        <RowAction label={`Avaa feature ${feature.title}`} onClick={() => openFeature(feature.id)}>
          <PanelRight size={15} />
        </RowAction>
      </div>
      {open && (
        <div className="border-t border-[#f0f0f5] pb-1">
          {row.tickets.length > 0 && (
            <ul>
              {row.tickets.map((ticket) => (
                <TicketRow key={ticket.id} ticket={ticket} />
              ))}
            </ul>
          )}
          {row.tickets.length === 0 && !shipped && <Hint className="px-3 pt-1.5">Ei vielä tikettejä.</Hint>}
          {shipped ? (
            <Hint className="px-3 py-1.5">Julkaistuun featureen ei lisätä tikettejä.</Hint>
          ) : (
            <div className="px-1.5 pt-1">
              <AddTicketButton onClick={() => newTicket({ feature_id: feature.id })} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** One ticket in the outline: open it from the title, move it along from the status. */
function TicketRow({ ticket }: { ticket: Ticket }) {
  const { project, tags, openTicket, updateTicket } = useProject();
  const done = ticket.status === "done";
  const areas = tagsOfKind(tags, "area").filter((tag) => ticket.tag_ids.includes(tag.id));
  const labels = tagsOfKind(tags, "label").filter((tag) => ticket.tag_ids.includes(tag.id));
  return (
    <li
      onClick={() => openTicket(ticket.id)}
      className="flex cursor-pointer items-center gap-2 border-b border-[#f6f6fa] px-3 py-1.5 last:border-b-0 hover:bg-[#fafafd]"
    >
      <ToneDot tone={STATUS_TONE[ticket.status]} label={labelOf(ALL_STATUSES, ticket.status)} />
      <span className="shrink-0 font-mono text-[11px] text-[#8b8998]">{ticketKey(project, ticket)}</span>
      <TypeIcon type={ticket.type} />
      {/* The button keeps the row reachable by keyboard; its click bubbles to the row. */}
      <button
        type="button"
        className={`min-w-0 flex-1 truncate text-left text-sm ${
          done ? "text-[#9997a5]" : "text-[#29283a]"
        }`}
      >
        {ticket.title}
      </button>
      {(areas.length > 0 || labels.length > 0) && (
        <span className="flex shrink-0 items-center gap-1">
          {areas.map((tag) => (
            <AreaChip key={tag.id} name={tag.name} color={tag.color} />
          ))}
          <span className="hidden items-center gap-1 sm:flex">
            {labels.map((tag) => (
              <TagChip key={tag.id} name={tag.name} color={tag.color} />
            ))}
          </span>
        </span>
      )}
      <ChecklistCount items={ticket.checklist} />
      <select
        aria-label={`Tila: ${ticketKey(project, ticket)}`}
        value={ticket.status}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => void updateTicket(ticket.id, { status: event.target.value as TicketStatus })}
        className="h-7 shrink-0 rounded-md border border-transparent bg-transparent px-1 text-xs font-semibold outline-none hover:border-[#e4e3eb] focus:border-[#6c63ff]"
        style={{ color: TONES[STATUS_TONE[ticket.status]].text }}
      >
        {ALL_STATUSES.map((status) => (
          <option key={status.id} value={status.id}>
            {status.label}
          </option>
        ))}
      </select>
    </li>
  );
}

/** A small icon button at the end of a row; it does not trigger the row's own click. */
function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="shrink-0 rounded-lg p-1.5 text-[#8b8998] hover:bg-[#ecebf5] hover:text-[#6c63ff]"
    >
      {children}
    </button>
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
        className="inline-flex h-10 items-center gap-1.5 rounded-2xl border border-dashed border-[#cfcde0] px-3 text-sm font-semibold text-[#6e6c7d] hover:border-[#6c63ff] hover:text-[#6c63ff]"
      >
        <Plus size={15} /> Milestone
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-2xl border border-[#e5e5ec] bg-white p-3">
      <div className="flex flex-wrap gap-2">
        <input
          className={`${inputClass} min-w-40 flex-1`}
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
          className={`${inputClass} w-44`}
          aria-label="Tavoitepäivä"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      <Hint>{GUIDE.milestone.hint}</Hint>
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
