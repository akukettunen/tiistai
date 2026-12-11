"use client";

import { ListChecks, X } from "lucide-react";
import { TONES } from "@/lib/project-colors";
import { checklistItems, checklistProgress, type ChecklistItem } from "@/lib/projects";
import { AddInput } from "./ui";

/** A list of todos to tick off; used by milestones (release checklist) and tickets. */
export function Checklist({
  items: stored,
  readOnly = false,
  onChange,
}: {
  items: ChecklistItem[];
  readOnly?: boolean;
  onChange: (items: ChecklistItem[]) => void;
}) {
  const items = checklistItems(stored);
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

/** "3/4" for a ticket's todos, green once all are ticked. Nothing for a ticket without todos. */
export function ChecklistCount({ items }: { items: ChecklistItem[] }) {
  const progress = checklistProgress(items);
  if (!progress) return null;
  const complete = progress.done === progress.total;
  return (
    <span
      aria-label={`Tehtävät ${progress.done}/${progress.total}`}
      className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold tabular-nums"
      style={{ color: complete ? TONES.green.text : "#6e6c7d" }}
    >
      <ListChecks size={12} aria-hidden />
      {progress.done}/{progress.total}
    </span>
  );
}
