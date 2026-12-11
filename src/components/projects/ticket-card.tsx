"use client";

import { Bug, Wrench } from "lucide-react";
import { PRIORITIES, effectiveMilestoneId, labelOf, ticketKey, type Ticket } from "@/lib/projects";
import { useProject } from "./project-workspace";

export function TagChip({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-[#e5e5ec] bg-white px-1.5 py-px text-[11px] font-medium text-[#4a4858]"
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {name}
    </span>
  );
}

export function TypeIcon({ type }: { type: Ticket["type"] }) {
  if (type === "bug") return <Bug size={13} className="shrink-0 text-[#e5484d]" aria-label="Bugi" />;
  if (type === "chore") return <Wrench size={13} className="shrink-0 text-[#8b8998]" aria-label="Chore" />;
  return null;
}

/** Visual ticket card, shared by the kanban card and the drag overlay. */
export function TicketCard({ ticket, dragging = false }: { ticket: Ticket; dragging?: boolean }) {
  const { project, features, tags, milestones } = useProject();
  const milestoneId = effectiveMilestoneId(ticket, features);
  const milestone = milestoneId ? milestones.find((m) => m.id === milestoneId) : null;
  const feature = ticket.feature_id ? features.find((f) => f.id === ticket.feature_id) : null;
  const priority = PRIORITIES.find((p) => p.id === ticket.priority);
  const ticketTags = tags.filter((tag) => ticket.tag_ids.includes(tag.id));

  return (
    <div
      className={`rounded-xl border border-[#e5e5ec] bg-white px-3 py-2.5 text-left shadow-sm ${
        dragging ? "rotate-1 shadow-lg" : "hover:border-[#cfcde0]"
      }`}
    >
      <div className="mb-1 flex items-center gap-1.5">
        <span className="font-mono text-[11px] text-[#8b8998]">{ticketKey(project, ticket)}</span>
        <TypeIcon type={ticket.type} />
        {priority && ticket.priority !== "medium" && (
          <span
            className="ml-auto rounded px-1 text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: priority.color }}
          >
            {labelOf(PRIORITIES, ticket.priority)}
          </span>
        )}
      </div>
      <p className="text-sm font-medium leading-5 text-[#29283a]">{ticket.title}</p>
      {(feature || milestone || ticketTags.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {ticketTags.map((tag) => (
            <TagChip key={tag.id} name={tag.name} color={tag.color} />
          ))}
          {feature && <span className="truncate text-[11px] text-[#8b8998]">{feature.title}</span>}
          {milestone && (
            <span className="ml-auto shrink-0 rounded bg-[#f2f2f7] px-1 text-[10px] font-semibold text-[#6e6c7d]">
              {milestone.name}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
