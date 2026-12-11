"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { AppTopBar } from "@/components/app-top-bar";
import { GUIDE } from "@/lib/project-guide";
import { DEFAULT_AREAS, PHASE_TONE, TONES, milestoneDateTone } from "@/lib/project-colors";
import {
  PHASES,
  countdown,
  countdownLabel,
  isValidProjectKey,
  nextPosition,
  normalizeProjectKey,
  shortDateFi,
  suggestProjectKey,
  type Project,
  type ProjectPhase,
} from "@/lib/projects";
import { createClient } from "@/lib/supabase/client";
import { GuideButton, GuideCard, useGuide } from "./guide-card";
import {
  ColorPicker,
  Dialog,
  Field,
  Hint,
  LogoPicker,
  PROJECT_COLORS,
  ProgressBar,
  ProjectLogo,
  ToneChip,
  dangerButton,
  ghostButton,
  inputClass,
  primaryButton,
  selectClass,
} from "./ui";

export type ProjectCounts = { features: number; openBugs: number; triage: number };
/** A project's next open milestone and its must progress. */
export type MilestoneInfo = {
  name: string;
  target_date: string | null;
  must: { done: number; total: number };
  /** Must features with no tickets yet, so "Must 0/0" is not read as done. */
  unbroken: number;
};

export function ProjectsOverview({
  userId,
  projects: initialProjects,
  counts,
  milestoneInfo,
  today,
  loadError,
}: {
  userId: string;
  projects: Project[];
  counts: Record<string, ProjectCounts>;
  milestoneInfo: Record<string, MilestoneInfo>;
  today: string;
  loadError: string | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [projects, setProjects] = useState(initialProjects);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(loadError);
  const guide = useGuide("overview");

  const active = projects.filter((p) => !p.archived_at);
  const archived = projects.filter((p) => p.archived_at);

  async function restore(project: Project) {
    const { error: dbError } = await supabase
      .from("projects")
      .update({ archived_at: null })
      .eq("id", project.id);
    if (dbError) return setError(dbError.message);
    setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, archived_at: null } : p)));
  }

  async function remove(project: Project) {
    const ok = window.confirm(
      `Poistetaanko projekti "${project.name}" pysyvästi? Myös sen featuret, tiketit ja tagit poistetaan. Tätä ei voi perua.`,
    );
    if (!ok) return;
    const { error: dbError } = await supabase.from("projects").delete().eq("id", project.id);
    if (dbError) return setError(dbError.message);
    setProjects((list) => list.filter((p) => p.id !== project.id));
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7fb] text-[#29283a]">
      <AppTopBar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-7 md:px-7">
        <header className="mb-5 flex items-center gap-3">
          <h1 className="text-2xl font-semibold">Projektit</h1>
          <span className="ml-auto">
            <GuideButton open={guide.open} onToggle={guide.toggle} />
          </span>
          <button className={primaryButton} onClick={() => setCreating(true)}>
            <Plus size={16} /> Uusi projekti
          </button>
        </header>

        {guide.open && (
          <div className="mb-5">
            <GuideCard page="overview" onClose={guide.toggle} />
          </div>
        )}

        {error && (
          <p role="alert" className="mb-4 rounded-lg bg-[#fdecee] px-3 py-2 text-sm text-[#c62f3a]">
            {error}
          </p>
        )}

        {active.length === 0 && !error && (
          <div className="rounded-2xl border border-dashed border-[#d9d8e3] bg-white px-6 py-12 text-center">
            <p className="text-sm text-[#6e6c7d]">
              Ei vielä projekteja. Luo ensimmäinen appisi tai tuotteesi.
            </p>
          </div>
        )}

        {PHASES.map((phase) => {
          const rows = active.filter((p) => p.phase === phase.id);
          if (rows.length === 0) return null;
          return (
            <section key={phase.id} className="mb-6">
              <h2 className="mb-2">
                <ToneChip tone={PHASE_TONE[phase.id]}>{phase.label}</ToneChip>
              </h2>
              <ul className="overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white">
                {rows.map((project) => (
                  <li key={project.id} className="border-b border-[#f0f0f5] last:border-b-0">
                    <Link
                      href={`/projects/${project.key}`}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-[#fafafd]"
                    >
                      <ProjectLogo project={project} size={24} />
                      <span className="font-semibold">{project.name}</span>
                      <span className="rounded bg-[#f2f2f7] px-1.5 py-px font-mono text-[11px] font-semibold text-[#6e6c7d]">
                        {project.key}
                      </span>
                      <MilestoneLine info={milestoneInfo[project.id]} phase={project.phase} today={today} />
                      <CountsLine counts={counts[project.id]} />
                      <ChevronRight size={16} className="text-[#9997a5]" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        {archived.length > 0 && (
          <section className="mt-8">
            <button
              className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-[#8b8998] hover:text-[#29283a]"
              onClick={() => setShowArchived((v) => !v)}
              aria-expanded={showArchived}
            >
              {showArchived ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              Arkistoidut ({archived.length})
            </button>
            {showArchived && (
              <ul className="mt-2 overflow-hidden rounded-2xl border border-[#e5e5ec] bg-white">
                {archived.map((project) => (
                  <li
                    key={project.id}
                    className="flex flex-wrap items-center gap-2 border-b border-[#f0f0f5] px-4 py-2.5 last:border-b-0"
                  >
                    <span className="font-semibold text-[#6e6c7d]">{project.name}</span>
                    <span className="font-mono text-[11px] text-[#9997a5]">{project.key}</span>
                    <span className="ml-auto flex gap-1">
                      <button className={ghostButton} onClick={() => void restore(project)}>
                        Palauta
                      </button>
                      <button className={dangerButton} onClick={() => void remove(project)}>
                        Poista pysyvästi
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      {creating && (
        <CreateProjectDialog
          userId={userId}
          position={nextPosition(projects)}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

function MilestoneLine({
  info,
  phase,
  today,
}: {
  info: MilestoneInfo | undefined;
  phase: ProjectPhase;
  today: string;
}) {
  if (!info) {
    // An idea has no release to aim at yet; saying so would be noise.
    return phase === "idea" ? null : <span className="text-xs text-[#a8a6b5]">ei milestonea</span>;
  }
  const left = countdown({ target_date: info.target_date, shipped_at: null }, today);
  const when = info.target_date
    ? [shortDateFi(info.target_date), countdownLabel(left)].filter(Boolean).join(" · ")
    : null;
  const dateTone = milestoneDateTone(left);
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-xs text-[#6e6c7d]">
      <span className="font-semibold text-[#4a4858]">{info.name}</span>
      {when && (
        <span className={dateTone ? "font-semibold" : ""} style={dateTone ? { color: TONES[dateTone].text } : undefined}>
          {when}
        </span>
      )}
      <span className="flex items-center gap-1.5 tabular-nums">
        Must {info.must.done}/{info.must.total}
        {info.must.total > 0 && (
          <ProgressBar done={info.must.done} total={info.must.total} label="Must-tikettien eteneminen" />
        )}
      </span>
      {info.unbroken > 0 && <span style={{ color: TONES.amber.text }}>{info.unbroken} ilman tikettejä</span>}
    </span>
  );
}

function CountsLine({ counts }: { counts: ProjectCounts | undefined }) {
  return (
    <span className="ml-auto flex flex-wrap items-center gap-x-2 text-xs text-[#6e6c7d]">
      {counts?.features ? <span>{counts.features} featurea</span> : null}
      {counts?.openBugs ? (
        <span className="font-semibold" style={{ color: TONES.red.text }}>
          {counts.openBugs} bugia
        </span>
      ) : null}
      {counts?.triage ? (
        <span className="font-semibold" style={{ color: TONES.amber.text }}>
          {counts.triage} triagessa
        </span>
      ) : null}
    </span>
  );
}

function CreateProjectDialog({
  userId,
  position,
  onClose,
}: {
  userId: string;
  position: number;
  onClose: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [name, setName] = useState("");
  // null until the user edits the key; then it stops following the name.
  const [keyInput, setKeyInput] = useState<string | null>(null);
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [phase, setPhase] = useState<ProjectPhase>("idea");
  const [logo, setLogo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Set when the project was created but a follow-up step failed: the form turns into a link to it.
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  const key = keyInput ?? suggestProjectKey(name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanKey = normalizeProjectKey(key);
    if (!cleanName) return setError("Anna projektille nimi.");
    if (!isValidProjectKey(cleanKey)) return setError("Avaimen pitää olla 2–5 kirjainta (A–Z).");

    setSaving(true);
    setError(null);
    const { data: created, error: dbError } = await supabase
      .from("projects")
      .insert({
        owner_id: userId,
        name: cleanName,
        key: cleanKey,
        color,
        logo,
        phase,
        position,
      })
      .select("id")
      .single();
    if (dbError || !created) {
      setSaving(false);
      return setError(dbError?.code === "23505" ? "Avain on jo käytössä." : (dbError?.message ?? "Luonti epäonnistui."));
    }
    // A new project starts with the usual areas, so the first ticket can already say what it touches.
    const { error: areaError } = await supabase.from("project_tags").insert(
      DEFAULT_AREAS.map((area) => ({
        owner_id: userId,
        project_id: created.id,
        name: area.name,
        color: area.color,
        kind: "area",
      })),
    );
    if (areaError) {
      // The project exists; say what is missing and let the user go on from there.
      setSaving(false);
      setCreatedKey(cleanKey);
      return setError(
        `Projekti luotiin, mutta oletusalueiden lisäys epäonnistui (${areaError.message}). Lisää ne projektin asetuksista.`,
      );
    }
    router.push(`/projects/${cleanKey}`);
  }

  return (
    <Dialog title="Uusi projekti" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nimi">
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            autoFocus
          />
        </Field>
        <Hint className="-mt-3">{GUIDE.project.hint}</Hint>
        <Field label="Avain (tikettien etuliite, esim. TII-42). Ei voi muuttaa myöhemmin.">
          <input
            className={`${inputClass} font-mono uppercase`}
            value={key}
            onChange={(event) => setKeyInput(event.target.value)}
            maxLength={7}
            aria-label="Avain"
          />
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
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostButton} onClick={onClose}>
            Peruuta
          </button>
          {createdKey ? (
            <Link href={`/projects/${createdKey}`} className={primaryButton}>
              Avaa projekti
            </Link>
          ) : (
            <button type="submit" className={primaryButton} disabled={saving}>
              Luo projekti
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
