"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import type { Tag } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { TagChip } from "./ticket-card";
import { PROJECT_COLORS, inputClass } from "./ui";

/** Shows the selected tags; opens a popover to pick, create, rename, recolor or delete tags. */
export function TagPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (tagIds: string[]) => void;
}) {
  const { tags, createTag, updateTag, deleteTag } = useProject();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onMouseDown(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  const clean = query.trim();
  const visible = clean
    ? tags.filter((tag) => tag.name.toLowerCase().includes(clean.toLowerCase()))
    : tags;
  const exact = tags.some((tag) => tag.name.toLowerCase() === clean.toLowerCase());

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }

  async function create() {
    const tag = await createTag(clean);
    if (!tag) return;
    setQuery("");
    onChange([...selected, tag.id]);
  }

  function remove(tag: Tag) {
    if (window.confirm(`Poistetaanko tagi "${tag.name}"? Se poistuu kaikista tiketeistä.`)) {
      setEditingId(null);
      void deleteTag(tag.id);
    }
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-8 w-full flex-wrap items-center gap-1 rounded-lg px-2 py-1 text-left text-sm hover:bg-[#f7f7fb]"
      >
        {selected.length === 0 && <span className="text-[#9997a5]">Lisää tagi…</span>}
        {tags
          .filter((tag) => selected.includes(tag.id))
          .map((tag) => (
            <TagChip key={tag.id} name={tag.name} color={tag.color} />
          ))}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Tagit"
          className="absolute left-0 top-full z-10 mt-1 w-72 rounded-xl border border-[#e5e5ec] bg-white p-2 shadow-xl"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // Close the popover only, not the panel behind it.
              event.preventDefault();
              setOpen(false);
            }
          }}
        >
          <input
            className={inputClass}
            placeholder="Hae tai luo tagi…"
            aria-label="Hae tai luo tagi"
            value={query}
            maxLength={40}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && clean && !exact) void create();
            }}
          />
          <ul className="mt-2 max-h-56 overflow-y-auto">
            {visible.map((tag) =>
              editingId === tag.id ? (
                <TagEditor
                  key={tag.id}
                  tag={tag}
                  onSave={async (patch) => {
                    if (await updateTag(tag.id, patch)) setEditingId(null);
                  }}
                  onDelete={() => remove(tag)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <li key={tag.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected.includes(tag.id)}
                    onClick={() => toggle(tag.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-[#f7f7fb]"
                  >
                    <span
                      className={`grid size-4 shrink-0 place-items-center rounded border ${
                        selected.includes(tag.id)
                          ? "border-[#6c63ff] bg-[#6c63ff] text-white"
                          : "border-[#d3d2dc]"
                      }`}
                    >
                      {selected.includes(tag.id) && <Check size={11} />}
                    </span>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                    <span className="truncate">{tag.name}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Muokkaa tagia ${tag.name}`}
                    onClick={() => setEditingId(tag.id)}
                    className="rounded-lg p-1.5 text-[#9997a5] hover:bg-[#f2f2f6] hover:text-[#29283a]"
                  >
                    <Pencil size={13} />
                  </button>
                </li>
              ),
            )}
            {visible.length === 0 && !clean && (
              <li className="px-2 py-1.5 text-sm text-[#9997a5]">Ei vielä tageja.</li>
            )}
          </ul>
          {clean && !exact && (
            <button
              type="button"
              onClick={() => void create()}
              className="mt-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm font-medium text-[#6c63ff] hover:bg-[#f3f2ff]"
            >
              <Plus size={14} /> Luo tagi &quot;{clean}&quot;
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function TagEditor({
  tag,
  onSave,
  onDelete,
  onCancel,
}: {
  tag: Tag;
  onSave: (patch: { name: string; color: string }) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);

  return (
    <li className="rounded-lg bg-[#f7f7fb] p-2">
      <input
        className={inputClass}
        aria-label="Tagin nimi"
        value={name}
        maxLength={40}
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSave({ name, color });
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="mt-2 flex items-center gap-1.5">
        {["#8b8998", ...PROJECT_COLORS].map((option) => (
          <button
            key={option}
            type="button"
            aria-label={`Väri ${option}`}
            aria-pressed={color === option}
            onClick={() => setColor(option)}
            className={`size-5 rounded-full ring-offset-1 ${color === option ? "ring-2 ring-[#29283a]" : ""}`}
            style={{ backgroundColor: option }}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1">
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Poista tagi ${tag.name}`}
          className="rounded-lg p-1.5 text-[#c62f3a] hover:bg-[#fdecee]"
        >
          <Trash2 size={14} />
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="ml-auto rounded-lg px-2 py-1 text-xs font-semibold text-[#6e6c7d] hover:bg-white"
        >
          Peruuta
        </button>
        <button
          type="button"
          onClick={() => onSave({ name, color })}
          className="rounded-lg bg-[#6c63ff] px-2.5 py-1 text-xs font-semibold text-white"
        >
          Tallenna
        </button>
      </div>
    </li>
  );
}
