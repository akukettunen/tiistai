"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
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
import { Columns3, List, Search, X } from "lucide-react";
import { STATUS_MEANING } from "@/lib/project-guide";
import { PRIORITY_TONE, STATUS_TONE, TONES } from "@/lib/project-colors";
import {
  ALL_STATUSES,
  BOARD_STATUSES,
  EMPTY_FILTERS,
  PRIORITIES,
  TICKET_TYPES,
  filterTickets,
  hasFilters,
  isRecentlyDone,
  labelOf,
  nextPosition,
  openMilestones,
  tagsOfKind,
  ticketKey,
  ticketsByStatus,
  type Tag,
  type Ticket,
  type TicketFilters,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from "@/lib/projects";
import { ChecklistCount } from "./checklist";
import { GuideCard, useGuide } from "./guide-card";
import { useProject, type TicketView } from "./project-workspace";
import { AreaChip, TagChip, TicketCard, TypeIcon } from "./ticket-card";
import { AddTicketButton, ToneChip, ToneDot, selectClass } from "./ui";

export function TicketsTab({
  view,
  onViewChange,
}: {
  view: TicketView;
  onViewChange: (view: TicketView) => void;
}) {
  const { tickets, features, tags, milestones } = useProject();
  const guide = useGuide("tickets");
  const [filters, setFilters] = useState<TicketFilters>(EMPTY_FILTERS);
  const filtered = useMemo(() => filterTickets(tickets, filters, features), [tickets, filters, features]);

  function toggleTag(id: string) {
    setFilters((current) => ({
      ...current,
      tagIds: current.tagIds.includes(id)
        ? current.tagIds.filter((x) => x !== id)
        : [...current.tagIds, id],
    }));
  }

  function chipRow(label: string, list: Tag[], Chip: typeof TagChip) {
    if (list.length === 0) return null;
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 pt-2 md:px-7" role="group" aria-label={label}>
        <span className="w-12 text-[11px] font-semibold text-[#8b8998]">{label}</span>
        {list.map((tag) => {
          const active = filters.tagIds.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              aria-pressed={active}
              onClick={() => toggleTag(tag.id)}
              className={`rounded-full ${active ? "ring-2 ring-[#6c63ff]" : "opacity-70 hover:opacity-100"}`}
            >
              <Chip name={tag.name} color={tag.color} />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* The project header's Ohje button reopens it. */}
      {guide.open && (
        <div className="shrink-0 px-4 pt-4 md:px-7">
          <GuideCard page="tickets" onClose={guide.toggle} />
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 md:px-7">
        <div className="relative min-w-40 flex-1 sm:max-w-64">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9997a5]"
          />
          <input
            className="h-9 w-full rounded-lg border border-[#e4e3eb] bg-white pl-8 pr-3 text-sm outline-none focus:border-[#6c63ff]"
            placeholder="Suodata…"
            aria-label="Suodata tikettejä"
            value={filters.text}
            onChange={(event) => setFilters({ ...filters, text: event.target.value })}
          />
        </div>
        <select
          className={selectClass}
          aria-label="Tyyppi"
          value={filters.type ?? ""}
          onChange={(event) =>
            setFilters({ ...filters, type: (event.target.value || null) as TicketType | null })
          }
        >
          <option value="">Kaikki tyypit</option>
          {TICKET_TYPES.map((type) => (
            <option key={type.id} value={type.id}>
              {type.label}
            </option>
          ))}
        </select>
        <select
          className={selectClass}
          aria-label="Prioriteetti"
          value={filters.priority ?? ""}
          onChange={(event) =>
            setFilters({ ...filters, priority: (event.target.value || null) as TicketPriority | null })
          }
        >
          <option value="">Kaikki prioriteetit</option>
          {PRIORITIES.map((priority) => (
            <option key={priority.id} value={priority.id}>
              {priority.label}
            </option>
          ))}
        </select>
        <select
          className={`${selectClass} max-w-48`}
          aria-label="Feature"
          value={filters.featureId ?? ""}
          onChange={(event) => setFilters({ ...filters, featureId: event.target.value || null })}
        >
          <option value="">Kaikki featuret</option>
          <option value="none">Ei featurea</option>
          {features.map((feature) => (
            <option key={feature.id} value={feature.id}>
              {feature.title}
            </option>
          ))}
        </select>
        {milestones.length > 0 && (
          <select
            className={`${selectClass} max-w-44`}
            aria-label="Milestone"
            value={filters.milestoneId ?? ""}
            onChange={(event) => setFilters({ ...filters, milestoneId: event.target.value || null })}
          >
            <option value="">Kaikki milestonet</option>
            <option value="none">Ei milestonea</option>
            {openMilestones(milestones).map((milestone) => (
              <option key={milestone.id} value={milestone.id}>
                {milestone.name}
              </option>
            ))}
          </select>
        )}
        {hasFilters(filters) && (
          <button
            type="button"
            onClick={() => setFilters(EMPTY_FILTERS)}
            className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-[#6c63ff] hover:bg-[#f3f2ff]"
          >
            <X size={14} /> Tyhjennä
          </button>
        )}
        <div
          className="ml-auto inline-grid grid-cols-2 gap-1 rounded-lg bg-[#ebebf2] p-0.5"
          role="group"
          aria-label="Näkymä"
        >
          {(
            [
              ["board", "Taulu", Columns3],
              ["list", "Lista", List],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => onViewChange(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold ${
                view === id ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d] hover:text-[#29283a]"
              }`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      </div>

      {chipRow("Alueet", tagsOfKind(tags, "area"), AreaChip)}
      {chipRow("Tagit", tagsOfKind(tags, "label"), TagChip)}

      <div className="min-h-0 flex-1">
        {view === "board" ? <Board tickets={filtered} filters={filters} /> : <TicketList tickets={filtered} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kanban
// ---------------------------------------------------------------------------

function Board({ tickets, filters }: { tickets: Ticket[]; filters: TicketFilters }) {
  const { project, features, tickets: allTickets, today, newTicket, updateTicket, notify } = useProject();
  const dndId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const grouped = useMemo(() => ticketsByStatus(tickets), [tickets]);
  const active = activeId ? allTickets.find((t) => t.id === activeId) : null;

  // Say so when the active filters hide the new ticket; otherwise it looks like the add failed.
  function noteIfHidden(created: Ticket) {
    if (filterTickets([created], filters, features).length === 0) {
      notify(`${ticketKey(project, created)} luotu. Suodatin piilottaa sen.`);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const ticket = allTickets.find((t) => t.id === event.active.id);
    const target = event.over?.id as TicketStatus | undefined;
    if (!ticket || !target || ticket.status === target) return;
    // Lands at the end of the target column (positions come from all tickets, not the filtered view).
    const position = nextPosition(allTickets.filter((t) => t.status === target));
    void updateTicket(ticket.id, { status: target, position });
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      onDragStart={(event) => setActiveId(String(event.active.id))}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div className="flex h-full items-start gap-3 overflow-x-auto px-4 py-4 md:px-7">
        {BOARD_STATUSES.map((status) => {
          const all = grouped[status.id];
          const hidden =
            status.id === "done" && !showAllDone ? all.filter((t) => !isRecentlyDone(t, today)).length : 0;
          const shown = hidden > 0 ? all.filter((t) => isRecentlyDone(t, today)) : all;
          return (
            <Column
              key={status.id}
              id={status.id}
              title={status.label}
              count={all.length}
              footer={
                <>
                  {status.id === "done" && (hidden > 0 || showAllDone) && (
                    <button
                      type="button"
                      className="mb-2 w-full rounded-lg py-1 text-xs font-semibold text-[#6c63ff] hover:bg-white"
                      onClick={() => setShowAllDone((v) => !v)}
                    >
                      {showAllDone ? "Näytä vain tuoreet" : `Näytä kaikki (+${hidden})`}
                    </button>
                  )}
                  <AddTicketButton onClick={() => newTicket({ status: status.id, onCreated: noteIfHidden })} />
                </>
              }
            >
              {shown.map((ticket) => (
                <DraggableTicket key={ticket.id} ticket={ticket} />
              ))}
            </Column>
          );
        })}
      </div>
      <DragOverlay>{active ? <TicketCard ticket={active} dragging /> : null}</DragOverlay>
    </DndContext>
  );
}

function Column({
  id,
  title,
  count,
  footer,
  children,
}: {
  id: TicketStatus;
  title: string;
  count: number;
  footer: ReactNode;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={title}
      className={`flex max-h-full w-64 shrink-0 flex-col rounded-2xl border p-2.5 transition-colors ${
        isOver ? "border-[#6c63ff] bg-[#f3f2ff]" : "border-[#e5e5ec] bg-[#efeff4]"
      }`}
    >
      <header className="mb-2 flex items-center gap-2 px-1" title={STATUS_MEANING[id]}>
        <ToneDot tone={STATUS_TONE[id]} label={STATUS_MEANING[id]} />
        <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-[#4a4858]">{title}</h2>
        <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#6e6c7d]">
          {count}
        </span>
      </header>
      <ul className="mb-2 min-h-10 flex-1 space-y-2 overflow-y-auto px-0.5 pb-0.5">{children}</ul>
      {footer}
    </section>
  );
}

function DraggableTicket({ ticket }: { ticket: Ticket }) {
  const { openTicket } = useProject();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: ticket.id });
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => openTicket(ticket.id)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "Enter") openTicket(ticket.id);
      }}
      className={`cursor-grab list-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#6c63ff] ${
        isDragging ? "opacity-30" : ""
      }`}
    >
      <TicketCard ticket={ticket} />
    </li>
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const STATUS_ORDER = new Map(ALL_STATUSES.map((status, index) => [status.id, index]));

function TicketList({ tickets }: { tickets: Ticket[] }) {
  const { project, features, tags, openTicket } = useProject();
  const rows = [...tickets].sort(
    (a, b) =>
      (STATUS_ORDER.get(a.status) ?? 0) - (STATUS_ORDER.get(b.status) ?? 0) || a.number - b.number,
  );

  if (rows.length === 0) {
    return <p className="px-4 py-8 text-sm text-[#6e6c7d] md:px-7">Ei tikettejä.</p>;
  }

  return (
    <div className="h-full overflow-auto px-4 py-4 md:px-7">
      <table className="w-full min-w-[42rem] border-separate border-spacing-0 overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-[#8b8998]">
            {["Avain", "Otsikko", "Status", "Tyyppi", "Prioriteetti", "Feature", "Alueet ja tagit"].map((heading) => (
              <th key={heading} className="border-b border-[#f0f0f5] px-3 py-2 font-semibold">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((ticket) => {
            const cancelled = ticket.status === "cancelled";
            const feature = features.find((f) => f.id === ticket.feature_id);
            const priorityTone = PRIORITY_TONE[ticket.priority];
            const ticketTags = tags.filter((tag) => ticket.tag_ids.includes(tag.id));
            return (
              <tr
                key={ticket.id}
                tabIndex={0}
                onClick={() => openTicket(ticket.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") openTicket(ticket.id);
                }}
                className={`cursor-pointer outline-none hover:bg-[#fafafd] focus-visible:bg-[#f3f2ff] ${
                  cancelled ? "text-[#a8a6b5]" : ""
                }`}
              >
                <td className="border-b border-[#f6f6fa] px-3 py-2 font-mono text-[11px] text-[#8b8998]">
                  {ticketKey(project, ticket)}
                </td>
                <td className="border-b border-[#f6f6fa] px-3 py-2 font-medium">
                  <span className="flex items-center gap-2">
                    <span className={cancelled ? "line-through" : ""}>{ticket.title}</span>
                    <ChecklistCount items={ticket.checklist} />
                  </span>
                </td>
                <td className="border-b border-[#f6f6fa] px-3 py-2">
                  <ToneChip tone={STATUS_TONE[ticket.status]}>{labelOf(ALL_STATUSES, ticket.status)}</ToneChip>
                </td>
                <td className="border-b border-[#f6f6fa] px-3 py-2">
                  <span className="inline-flex items-center gap-1">
                    <TypeIcon type={ticket.type} />
                    {labelOf(TICKET_TYPES, ticket.type)}
                  </span>
                </td>
                <td
                  className="border-b border-[#f6f6fa] px-3 py-2"
                  style={priorityTone && !cancelled ? { color: TONES[priorityTone].text, fontWeight: 600 } : undefined}
                >
                  {labelOf(PRIORITIES, ticket.priority)}
                </td>
                <td className="border-b border-[#f6f6fa] px-3 py-2 text-[#6e6c7d]">{feature?.title ?? ""}</td>
                <td className="border-b border-[#f6f6fa] px-3 py-2">
                  <span className="flex flex-wrap gap-1">
                    {tagsOfKind(ticketTags, "area").map((tag) => (
                      <AreaChip key={tag.id} name={tag.name} color={tag.color} />
                    ))}
                    {tagsOfKind(ticketTags, "label").map((tag) => (
                      <TagChip key={tag.id} name={tag.name} color={tag.color} />
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
