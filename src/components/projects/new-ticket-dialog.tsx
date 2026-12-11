"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Check, X } from "lucide-react";
import { TICKET_DIALOG_GUIDE } from "@/lib/project-guide";
import { TONES } from "@/lib/project-colors";
import { ALL_STATUSES, TICKET_TYPES, labelOf, liveTagIds, textToDoc, type TicketType } from "@/lib/projects";
import { useProject, type NewTicketPreset } from "./project-workspace";
import { TagPicker } from "./tag-picker";
import { Dialog, Field, ghostButton, inputClass, primaryButton } from "./ui";

/**
 * The one way to add a ticket in a project: title, type and notes, with what a
 * good title and good notes look like beside the fields. Where it was opened
 * from (a feature, a milestone, a kanban column) decides the rest.
 */
export function NewTicketDialog({ preset, onClose }: { preset: NewTicketPreset; onClose: () => void }) {
  const { features, milestones, tags, createTicket } = useProject();
  const [title, setTitle] = useState("");
  const [type, setType] = useState<TicketType>("feature");
  const [notes, setNotes] = useState("");
  // Kept across "Luo ja uusi": tickets made in a row usually touch the same area.
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);

  const feature = preset.feature_id ? features.find((f) => f.id === preset.feature_id) : null;
  const milestone = preset.milestone_id ? milestones.find((m) => m.id === preset.milestone_id) : null;
  const context = feature
    ? `Feature: ${feature.title}`
    : milestone
      ? `Milestone: ${milestone.name}`
      : preset.status
        ? `Sarake: ${labelOf(ALL_STATUSES, preset.status)}`
        : null;

  async function submit(another: boolean) {
    // The buttons are disabled while saving; this also stops a second Enter.
    if (saving || !title.trim()) return;
    setSaving(true);
    const created = await createTicket({
      title,
      type,
      status: preset.status,
      feature_id: preset.feature_id,
      milestone_id: preset.milestone_id,
      description: notes.trim() ? textToDoc(notes) : undefined,
      // An area deleted or turned into a label while the dialog was open is not attached.
      tag_ids: liveTagIds(areaIds, tags, "area"),
    });
    setSaving(false);
    // A failed create has already shown its error; keep what was typed.
    if (!created) return;
    preset.onCreated?.(created);
    if (!another) {
      onClose();
      return;
    }
    setTitle("");
    setNotes("");
    titleInput.current?.focus();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit(false);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit(false);
    }
  }

  return (
    <Dialog title="Uusi tiketti" onClose={onClose} wide>
      <form onSubmit={onSubmit} onKeyDown={onKeyDown} className="grid gap-5 md:grid-cols-[1fr_15rem]">
        <div className="space-y-3.5">
          {context && <p className="text-xs font-semibold text-[#8b8998]">{context}</p>}
          <Field label="Otsikko">
            <input
              ref={titleInput}
              className={inputClass}
              value={title}
              maxLength={240}
              autoFocus
              placeholder="Lisää tagisuodatin tikettilistaan"
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <div>
            <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Tyyppi</span>
            <div className="inline-grid grid-cols-3 gap-1 rounded-lg bg-[#ebebf2] p-0.5" role="group" aria-label="Tyyppi">
              {TICKET_TYPES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={type === entry.id}
                  onClick={() => setType(entry.id)}
                  className={`h-8 rounded-md px-3 text-xs font-semibold ${
                    type === entry.id ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d] hover:text-[#29283a]"
                  }`}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Alue</span>
            <div className="rounded-lg border border-[#e4e3eb]">
              <TagPicker kind="area" selected={areaIds} onChange={setAreaIds} />
            </div>
          </div>
          <Field label="Muistiinpanot">
            <textarea
              className={`${inputClass} h-32 resize-y py-2 leading-5`}
              value={notes}
              placeholder="Milloin tämä on valmis?"
              onChange={(event) => setNotes(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className={ghostButton} onClick={onClose}>
              Peruuta
            </button>
            <button
              type="button"
              className={ghostButton}
              disabled={!title.trim() || saving}
              onClick={() => void submit(true)}
            >
              Luo ja uusi
            </button>
            <button type="submit" className={primaryButton} disabled={!title.trim() || saving}>
              Luo
            </button>
          </div>
        </div>

        <aside className="space-y-3 rounded-xl bg-[#f8f7ff] px-3.5 py-3 text-xs leading-5 text-[#4a4858]" aria-label="Ohje">
          <div>
            <h3 className="font-semibold text-[#29283a]">Hyvä otsikko</h3>
            <p>{TICKET_DIALOG_GUIDE.title}</p>
            <ul className="mt-1.5 space-y-1">
              {TICKET_DIALOG_GUIDE.examples.map((example) => (
                <li key={example.good}>
                  <span className="flex items-start gap-1.5">
                    <Check size={13} className="mt-1 shrink-0" style={{ color: TONES.green.strong }} aria-label="Hyvä" />
                    {example.good}
                  </span>
                  <span className="flex items-start gap-1.5 text-[#8b8998]">
                    <X size={13} className="mt-1 shrink-0" style={{ color: TONES.red.strong }} aria-label="Huono" />
                    {example.bad}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-[#29283a]">Hyvät muistiinpanot</h3>
            <p>{TICKET_DIALOG_GUIDE.notes}</p>
          </div>
        </aside>
      </form>
    </Dialog>
  );
}
