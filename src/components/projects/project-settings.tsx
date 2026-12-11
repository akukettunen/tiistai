"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PHASES, type ProjectPhase } from "@/lib/projects";
import { useProject } from "./project-workspace";
import {
  ColorPicker,
  Dialog,
  Field,
  LogoPicker,
  dangerButton,
  ghostButton,
  inputClass,
  primaryButton,
  selectClass,
} from "./ui";

export function ProjectSettings({ onClose }: { onClose: () => void }) {
  const { project, updateProject } = useProject();
  const router = useRouter();
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [logo, setLogo] = useState(project.logo);
  const [phase, setPhase] = useState<ProjectPhase>(project.phase);
  const [description, setDescription] = useState(project.description);
  const [repoUrl, setRepoUrl] = useState(project.repo_url);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return setError("Anna projektille nimi.");
    const ok = await updateProject({
      name: cleanName,
      color,
      logo,
      phase,
      description,
      repo_url: repoUrl.trim(),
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
