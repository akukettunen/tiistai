"use client";

import { useDraggable } from "@dnd-kit/core";
import { Check } from "lucide-react";
import { ChecklistCount } from "@/components/projects/checklist";
import { isTicketDone, ticketLabel, type FrontTicket } from "@/lib/front-tickets";

/** Drag id of a ticket card; item cards use the bare item id. */
export const TICKET_DRAG_PREFIX = "ticket:";

type CardProps = {
  ticket: FrontTicket;
  busy: boolean;
  badge?: { text: string; tone?: "warn" };
  onToggle: (ticket: FrontTicket, done: boolean) => void;
  onOpen?: (ticket: FrontTicket) => void;
};

/** A planned project ticket on Etusivu: done, move and open only; editing happens in the project. */
export function TicketCard({ ticket, busy, badge, onToggle, dragging = false }: CardProps & { dragging?: boolean }) {
  const done = isTicketDone(ticket);
  return (
    <div
      className={`flex items-start gap-2.5 rounded-xl border bg-white px-3 py-2.5 ${
        dragging
          ? "rotate-1 border-[#6c63ff] shadow-xl"
          : "border-[#e8e8ef] shadow-[0_1px_2px_rgba(20,20,50,0.04)] hover:border-[#cfcde0]"
      }`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? "Merkitse keskeneräiseksi" : "Merkitse valmiiksi"}
        disabled={busy}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(ticket, !done);
        }}
        className={`mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-md border transition-colors disabled:opacity-50 ${
          done ? "border-[#00a86b] bg-[#00a86b] text-white" : "border-[#c9c7d6] bg-white hover:border-[#6c63ff]"
        }`}
      >
        {done && <Check size={12} strokeWidth={3} />}
      </button>
      <div className="min-w-0 flex-1">
        <p
          className={`line-clamp-2 text-sm leading-snug ${
            done ? "text-[#9997a5] line-through" : "font-medium text-[#29283a]"
          }`}
          title={ticket.title}
        >
          {ticket.title || "(nimetön)"}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className="inline-flex items-center gap-1 rounded bg-[#f2f2f7] px-1.5 py-px font-semibold text-[#4a4858]"
            title={ticket.project.name}
          >
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: ticket.project.color }} />
            {ticketLabel(ticket)}
          </span>
          {ticket.type === "bug" && (
            <span className="rounded border border-[#e2445c] px-1.5 py-px font-semibold text-[#e2445c]">Bugi</span>
          )}
          <ChecklistCount items={ticket.checklist} />
          {badge && (
            <span
              className={`rounded px-1.5 py-px font-semibold ${
                badge.tone === "warn" ? "bg-[#fff4e5] text-[#a35f00]" : "bg-[#f2f2f7] text-[#6e6c7d]"
              }`}
            >
              {badge.text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function DraggableTicketCard(props: CardProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `${TICKET_DRAG_PREFIX}${props.ticket.id}`,
  });
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => props.onOpen?.(props.ticket)}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "Enter") props.onOpen?.(props.ticket);
      }}
      className={`cursor-grab list-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-[#6c63ff] ${
        isDragging ? "opacity-30" : ""
      }`}
    >
      <TicketCard {...props} />
    </li>
  );
}
