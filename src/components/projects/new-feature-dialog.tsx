"use client";

import { useRef, useState, type FormEvent } from "react";
import { GUIDE } from "@/lib/project-guide";
import { liveTagIds, titlesFromList } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { TagPicker } from "./tag-picker";
import { Dialog, Field, ghostButton, inputClass, primaryButton } from "./ui";

/** Where a new feature goes: a milestone, Myöhemmin (shaped, no milestone) or Ideat. */
export type NewFeaturePreset = { milestone_id: string } | { stage: "shaped" } | { stage: "idea" };

/**
 * Adds a feature or an idea from the outline: just a title, with what the
 * thing is and what a good one looks like beside the field.
 */
export function NewFeatureDialog({ preset, onClose }: { preset: NewFeaturePreset; onClose: () => void }) {
  const { milestones, features, tags, createFeature, createFeatures, notify } = useProject();
  const [title, setTitle] = useState("");
  // "Monta": a pasted list, one title per line.
  const [many, setMany] = useState(false);
  const [list, setList] = useState("");
  // Kept across "Luo ja uusi": features made in a row usually touch the same area.
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);

  const idea = "stage" in preset && preset.stage === "idea";
  const guide = idea ? GUIDE.idea : GUIDE.feature;
  const milestone = "milestone_id" in preset ? milestones.find((m) => m.id === preset.milestone_id) : null;
  const context = milestone ? `Milestone: ${milestone.name}` : idea ? "Osio: Ideat" : "Osio: Myöhemmin";

  const lineCount = list.split("\n").filter((line) => line.trim()).length;
  const titles = many
    ? titlesFromList(
        list,
        features.map((f) => f.title),
      )
    : [];
  const ready = many ? titles.length > 0 : Boolean(title.trim());

  async function submitMany() {
    if (saving || titles.length === 0) return;
    setSaving(true);
    const count = await createFeatures(titles, { ...preset, area_ids: liveTagIds(areaIds, tags, "area") });
    setSaving(false);
    // A failed create has already shown its error; keep what was pasted.
    if (count === null) return;
    notify(`Luotu ${count} ${idea ? (count === 1 ? "idea" : "ideaa") : count === 1 ? "feature" : "featurea"}.`);
    onClose();
  }

  async function submit(another: boolean) {
    if (many) return submitMany();
    // The buttons are disabled while saving; this also stops a second Enter.
    if (saving || !title.trim()) return;
    setSaving(true);
    // An area deleted or turned into a label while the dialog was open is not attached.
    const created = await createFeature(title, { ...preset, area_ids: liveTagIds(areaIds, tags, "area") });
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#8b8998]">{context}</p>
            <div className="inline-grid grid-cols-2 gap-1 rounded-lg bg-[#ebebf2] p-0.5" role="group" aria-label="Määrä">
              {[
                { id: false, label: "Yksi" },
                { id: true, label: "Monta" },
              ].map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  aria-pressed={many === entry.id}
                  onClick={() => setMany(entry.id)}
                  className={`h-7 rounded-md px-3 text-xs font-semibold ${
                    many === entry.id ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d] hover:text-[#29283a]"
                  }`}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>
          {many ? (
            <div>
              <Field label="Lista">
                <textarea
                  className={`${inputClass} h-48 resize-y py-2 leading-5`}
                  value={list}
                  autoFocus
                  placeholder={"Yksi otsikko riville\nVoit liittää listan suoraan muistiosta"}
                  onChange={(event) => setList(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      void submitMany();
                    }
                  }}
                />
              </Field>
              <p className="mt-1 text-xs text-[#8b8998]" role="status">
                {lineCount === 0
                  ? "Luettelomerkit ja numerot rivin alusta poistetaan."
                  : `${titles.length} uutta` +
                    (lineCount > titles.length ? `, ${lineCount - titles.length} ohitetaan (on jo tai toistuu)` : "")}
              </p>
            </div>
          ) : (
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
          )}
          <div>
            <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Alue</span>
            <div className="rounded-lg border border-[#e4e3eb]">
              <TagPicker kind="area" selected={areaIds} onChange={setAreaIds} />
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className={ghostButton} onClick={onClose}>
              Peruuta
            </button>
            {!many && (
              <button
                type="button"
                className={ghostButton}
                disabled={!ready || saving}
                onClick={() => void submit(true)}
              >
                Luo ja uusi
              </button>
            )}
            <button type="submit" className={primaryButton} disabled={!ready || saving}>
              {many && titles.length > 0 ? `Luo ${titles.length}` : "Luo"}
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
          <div>
            <h3 className="font-semibold text-[#29283a]">Alue</h3>
            <p>Mihin tuotteen osiin tämä osuu, esim. Frontend ja MCP. Tikettien alueet näkyvät featuressa lisäksi.</p>
          </div>
        </aside>
      </form>
    </Dialog>
  );
}
