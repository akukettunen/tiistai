"use client";

import { Bug, Wrench } from "lucide-react";
import { PRIORITY_TONE, TONES } from "@/lib/project-colors";
import { PRIORITIES, effectiveMilestoneId, labelOf, tagsOfKind, ticketKey, type Ticket } from "@/lib/projects";
import { ChecklistCount } from "./checklist";
import { ClaudeBadge } from "./claude-section";
import { useProject } from "./project-workspace";

/** An area of the product (Frontend, MCP…): a chip tinted in the area's own colour. */
export function AreaChip({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="inline-flex items-center rounded-md px-1.5 py-px text-[11px] font-semibold text-[#29283a]"
      style={{
        backgroundColor: `color-mix(in srgb, ${color} 20%, white)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 45%, white)`,
      }}
    >
      {name}
    </span>
  );
}

/** A free label: a white chip with a coloured dot. */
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
  if (type === "bug") return <Bug size={13} className="shrink-0" style={{ color: TONES.red.strong }} aria-label="Bugi" />;
  if (type === "chore") return <Wrench size={13} className="shrink-0 text-[#8b8998]" aria-label="Chore" />;
  return null;
}

/** Visual ticket card, shared by the kanban card and the drag overlay. */
export function TicketCard({ ticket, dragging = false }: { ticket: Ticket; dragging?: boolean }) {
  const { project, features, tags, milestones } = useProject();
  const milestoneId = effectiveMilestoneId(ticket, features);
  const milestone = milestoneId ? milestones.find((m) => m.id === milestoneId) : null;
  const feature = ticket.feature_id ? features.find((f) => f.id === ticket.feature_id) : null;
  const priorityTone = PRIORITY_TONE[ticket.priority];
  const ticketTags = tags.filter((tag) => ticket.tag_ids.includes(tag.id));
  const areas = tagsOfKind(ticketTags, "area");
  const labels = tagsOfKind(ticketTags, "label");

  return (
    <div
      className={`rounded-xl border border-[#e5e5ec] bg-white px-3 py-2.5 text-left shadow-sm ${
        dragging ? "rotate-1 shadow-lg" : "hover:border-[#cfcde0]"
      }`}
    >
      <div className="mb-1 flex items-center gap-1.5">
        <span className="font-mono text-[11px] text-[#8b8998]">{ticketKey(project, ticket)}</span>
        <TypeIcon type={ticket.type} />
        <ChecklistCount items={ticket.checklist} />
        <ClaudeBadge ticket={ticket} />
        {priorityTone && (
          <span
            className="ml-auto rounded px-1 text-[10px] font-semibold uppercase tracking-wide"
            style={{ color: TONES[priorityTone].text }}
          >
            {labelOf(PRIORITIES, ticket.priority)}
          </span>
        )}
      </div>
      <p className="text-sm font-medium leading-5 text-[#29283a]">{ticket.title}</p>
      {(feature || milestone || ticketTags.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {areas.map((tag) => (
            <AreaChip key={tag.id} name={tag.name} color={tag.color} />
          ))}
          {labels.map((tag) => (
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
