"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { DEFAULT_AREAS } from "@/lib/project-colors";
import { PHASES, tagsOfKind, type ProjectPhase } from "@/lib/projects";
import { OUTDATED_TEXT, pageIsOutdated } from "@/lib/app-version";
import { folderForSave, folderProblem, projectFolder } from "@/lib/claude-link";
import { useProject } from "./project-workspace";
import {
  ColorPicker,
  Dialog,
  Field,
  Hint,
  LogoPicker,
  dangerButton,
  ghostButton,
  inputClass,
  primaryButton,
  selectClass,
} from "./ui";

export function ProjectSettings({ onClose }: { onClose: () => void }) {
  const { project, tags, updateProject, addDefaultAreas } = useProject();
  const hasAreas = tagsOfKind(tags, "area").length > 0;
  const router = useRouter();
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [logo, setLogo] = useState(project.logo);
  const [phase, setPhase] = useState<ProjectPhase>(project.phase);
  const [description, setDescription] = useState(project.description);
  const [repoUrl, setRepoUrl] = useState(project.repo_url);
  const [checklist, setChecklist] = useState(project.release_checklist);
  const [checklistDraft, setChecklistDraft] = useState("");
  const [folder, setFolder] = useState(() => projectFolder(project.runner));

  function addChecklistItem() {
    const text = checklistDraft.trim();
    if (!text) return;
    setChecklist((items) => [...items, text]);
    setChecklistDraft("");
  }
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return setError("Anna projektille nimi.");
    // An old build does not know newer settings and would save over them.
    if (pageIsOutdated()) return setError(OUTDATED_TEXT);
    const problem = folderProblem(folder);
    if (problem) return setError(problem);
    const ok = await updateProject({
      // Other saved keys are kept as they are.
      runner: folderForSave(project.runner, folder),
      name: cleanName,
      color,
      logo,
      phase,
      description,
      repo_url: repoUrl.trim(),
      // Text still in the add field counts: Tallenna should not silently drop it.
      release_checklist: checklistDraft.trim() ? [...checklist, checklistDraft.trim()] : checklist,
    });
    if (ok) onClose();
  }

  async function archive() {
    const ok = window.confirm(
      `Arkistoidaanko projekti "${project.name}"? Sen voi palauttaa Projektit-sivulta.`,
    );
    if (!ok) return;
    if (await updateProject({ archived_at: new Date().toISOString() })) {
      router.push("/projects");
      router.refresh();
    }
  }

  return (
    <Dialog title="Projektin asetukset" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nimi">
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
          />
        </Field>
        <Field label="Avain (ei voi muuttaa)">
          <input className={`${inputClass} bg-[#f7f7fb] font-mono text-[#6e6c7d]`} value={project.key} readOnly />
        </Field>
        <Field label="Vaihe">
          <select
            className={`${selectClass} w-full`}
            value={phase}
            onChange={(event) => setPhase(event.target.value as ProjectPhase)}
          >
            {PHASES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kuvaus">
          <textarea
            className={`${inputClass} h-24 py-2`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label="Repo (URL)">
          <input
            className={inputClass}
            value={repoUrl}
            onChange={(event) => setRepoUrl(event.target.value)}
            placeholder="https://github.com/…"
          />
        </Field>
        <div>
          <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">Väri</span>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        <LogoPicker value={logo} color={color} onChange={setLogo} />
        <div>
          <span className="mb-1 block text-xs font-semibold text-[#6e6c7d]">
            Julkaisun checklist (pohja uusille milestoneille)
          </span>
          {checklist.length > 0 && (
            <ol className="mb-2 space-y-1">
              {checklist.map((text, index) => (
                <li key={index} className="flex items-center gap-2 rounded-lg bg-[#f7f7fb] px-2.5 py-1.5 text-sm">
                  <span className="min-w-0 flex-1">{text}</span>
                  <button
                    type="button"
                    aria-label={`Poista kohta: ${text}`}
                    className="rounded p-0.5 text-[#a8a6b5] hover:text-[#c62f3a]"
                    onClick={() => setChecklist((items) => items.filter((_, i) => i !== index))}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <input
            className={inputClass}
            placeholder="Lisää kohta, esim. Testattu tuotannossa"
            aria-label="Lisää checklist-kohta"
            value={checklistDraft}
            maxLength={120}
            onChange={(event) => setChecklistDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              // Enter adds an item instead of submitting the whole form.
              event.preventDefault();
              addChecklistItem();
            }}
          />
        </div>
        <Field label="Kansio Macilla (Claude)">
          <input
            className={`${inputClass} font-mono text-[13px]`}
            value={folder}
            placeholder="/Users/…/koodi/sovellus"
            onChange={(event) => setFolder(event.target.value)}
          />
          <Hint className="mt-1">
            Repon kansio, tai kansio jossa projektin repot ovat. Siirrä Claudelle avaa keskustelun tässä kansiossa.
            Polun saa Finderissa: valitse kansio ja paina ⌥⌘C.
          </Hint>
        </Field>
        {!hasAreas && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#f7f7fb] px-3 py-2 text-sm text-[#4a4858]">
            <span className="min-w-0 flex-1">
              Projektilla ei ole alueita. Alue kertoo, mihin tuotteen osaan tiketti osuu.
            </span>
            <button type="button" className={ghostButton} onClick={() => void addDefaultAreas()}>
              Lisää oletusalueet ({DEFAULT_AREAS.map((area) => area.name).join(", ")})
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-[#c62f3a]">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button type="button" className={dangerButton} onClick={() => void archive()}>
            Arkistoi projekti
          </button>
          <button type="button" className={`${ghostButton} ml-auto`} onClick={onClose}>
            Peruuta
          </button>
          <button type="submit" className={primaryButton}>
            Tallenna
          </button>
        </div>
      </form>
    </Dialog>
  );
}
