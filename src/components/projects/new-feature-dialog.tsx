"use client";

import { useRef, useState, type FormEvent } from "react";
import { GUIDE } from "@/lib/project-guide";
import { useProject } from "./project-workspace";
import { Dialog, Field, ghostButton, inputClass, primaryButton } from "./ui";

/** Where a new feature goes: a milestone, Myöhemmin (shaped, no milestone) or Ideat. */
export type NewFeaturePreset = { milestone_id: string } | { stage: "shaped" } | { stage: "idea" };

/**
 * Adds a feature or an idea from the outline: just a title, with what the
 * thing is and what a good one looks like beside the field.
 */
export function NewFeatureDialog({ preset, onClose }: { preset: NewFeaturePreset; onClose: () => void }) {
  const { milestones, createFeature } = useProject();
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);

  const idea = "stage" in preset && preset.stage === "idea";
  const guide = idea ? GUIDE.idea : GUIDE.feature;
  const milestone = "milestone_id" in preset ? milestones.find((m) => m.id === preset.milestone_id) : null;
  const context = milestone ? `Milestone: ${milestone.name}` : idea ? "Osio: Ideat" : "Osio: Myöhemmin";

  async function submit(another: boolean) {
    // The buttons are disabled while saving; this also stops a second Enter.
    if (saving || !title.trim()) return;
    setSaving(true);
    const created = await createFeature(title, preset);
    setSaving(false);
    // A failed create has already shown its error; keep what was typed.
    if (!created) return;
    if (!another) return onClose();
    setTitle("");
    titleInput.current?.focus();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit(false);
  }

  return (
    <Dialog title={idea ? "Uusi idea" : "Uusi feature"} onClose={onClose} wide>
      <form onSubmit={onSubmit} className="grid gap-5 md:grid-cols-[1fr_15rem]">
        <div className="space-y-3.5">
          <p className="text-xs font-semibold text-[#8b8998]">{context}</p>
          <Field label="Otsikko">
            <input
              ref={titleInput}
              className={inputClass}
              value={title}
              maxLength={240}
              autoFocus
              placeholder={idea ? "Tikettien jakaminen linkillä" : "Tagisuodatin tikettilistaan"}
              onChange={(event) => setTitle(event.target.value)}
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
            <h3 className="font-semibold text-[#29283a]">Mikä {guide.name.toLowerCase()} on?</h3>
            <p>{guide.what}</p>
          </div>
          <div>
            <h3 className="font-semibold text-[#29283a]">Hyvä {guide.name.toLowerCase()}</h3>
            <p>{guide.good}</p>
          </div>
        </aside>
      </form>
    </Dialog>
  );
}
