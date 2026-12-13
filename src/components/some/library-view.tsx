"use client";

import { useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, CalendarPlus, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Dialog, Field, dangerButton, ghostButton, inputClass, primaryButton, selectClass } from "@/components/projects/ui";
import {
  KINDS,
  VARIANTS,
  dayLabel,
  fileLabel,
  kindLabel,
  postedPlatformsByResource,
  sizeWarning,
  slideCount,
  slidesOf,
  sortPosts,
  variantsFor,
  type ResourceKind,
  type SocialFile,
  type SocialResource,
  type Variant,
} from "@/lib/social";
import { MediaPreview } from "./media";
import { ResourceFiles } from "./resource-files";
import type { SomeStore } from "./use-some-data";

const ACCEPT = "image/png,image/jpeg,image/webp,video/mp4,video/quicktime";

export function LibraryView({
  store,
  onPlan,
  onEdit,
}: {
  store: SomeStore;
  onPlan: (resource: SocialResource) => void;
  onEdit: (resource: SocialResource) => void;
}) {
  const { data, today } = store;
  const [showArchived, setShowArchived] = useState(false);
  const posted = postedPlatformsByResource(data.posts, data.targets, data.platforms);
  const resources = [...data.resources]
    .filter((r) => showArchived || !r.archived_at)
    .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
  const archivedCount = data.resources.filter((r) => r.archived_at).length;

  return (
    <div>
      {resources.length === 0 && (
        <div className="mb-6 rounded-2xl border border-dashed border-[#d9d8e3] bg-white px-6 py-10 text-center text-sm text-[#6e6c7d]">
          Kirjasto on tyhjä. Lisää ensimmäinen kuva tai video.
        </div>
      )}
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {resources.map((resource) => {
          const files = data.files.filter((f) => f.resource_id === resource.id);
          const upcoming = sortPosts(data.posts.filter((p) => p.resource_id === resource.id && p.planned_on && p.planned_on >= today));
          const out = posted.get(resource.id) ?? [];
          return (
            <li key={resource.id} className={`min-w-0 rounded-2xl border border-[#e5e5ec] bg-white p-4 ${resource.archived_at ? "opacity-60" : ""}`}>
              <div className="mb-1 flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">{resource.title}</h3>
                  {resource.note && <p className="text-sm text-[#55536a]">{resource.note}</p>}
                  <p className="text-xs text-[#8b8998]">
                    {kindLabel(resource.kind, slideCount(files))} · {resource.slug}
                    {resource.archived_at ? " · arkistoitu" : ""}
                  </p>
                </div>
                <button className={`${ghostButton} -mr-2 px-2`} onClick={() => onEdit(resource)} aria-label={`Muokkaa: ${resource.title}`}>
                  <Pencil size={15} /> <span className="hidden sm:inline">Muokkaa</span>
                </button>
              </div>
              <p className="mb-3 text-xs">
                <span className={out.length ? "text-[#0f7a55]" : "text-[#8b8998]"}>
                  {out.length ? `Julkaistu: ${out.join(", ")}` : "Ei julkaistu vielä"}
                </span>
                {upcoming.length > 0 && (
                  <span className="text-[#55536a]"> · Suunniteltu {upcoming.map((p) => dayLabel(p.planned_on!)).join(", ")}</span>
                )}
              </p>
              <ResourceFiles resource={resource} files={files} />
              <div className="mt-3 border-t border-[#f0f0f5] pt-3">
                <button className={`${ghostButton} -ml-3`} onClick={() => onPlan(resource)}>
                  <CalendarPlus size={15} /> Suunnittele julkaisu
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {archivedCount > 0 && (
        <button className={`${ghostButton} mt-4 -ml-3`} onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? "Piilota arkistoidut" : `Näytä arkistoidut (${archivedCount})`}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// New resource
// ---------------------------------------------------------------------------

export function NewResourceDialog({ store, onClose }: { store: SomeStore; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<ResourceKind>("post");
  const [files, setFiles] = useState<File[]>([]);

  async function create() {
    const created = await store.createResource({ title: title.trim(), note: note.trim(), kind }, files);
    if (created) onClose();
  }

  return (
    <Dialog title="Uusi materiaali" onClose={onClose}>
      <div className="space-y-4">
        <Field label="Otsikko">
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Kauden korkein syöttö" autoFocus />
        </Field>
        <Field label="Mitä se näyttää (tarkka rajaus tai kuvaus)">
          <textarea className={`${inputClass} h-20 resize-y py-2`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Takatilanne, Oulu, 2026" />
        </Field>
        <Field label="Laji">
          <select className={`${selectClass} w-full`} value={kind} onChange={(e) => setKind(e.target.value as ResourceKind)}>
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tiedostot (valinnainen, voi lisätä myöhemminkin)">
          <input type="file" multiple accept={ACCEPT} onChange={(e) => setFiles(Array.from(e.target.files ?? []))} className="text-sm" />
        </Field>
        <p className="text-xs text-[#6e6c7d]">
          Kuvat järjestetään nimen mukaan. 4:5-kuvat menevät Instagram-kokoon ja 9:16-kuvat TikTok-kokoon, joten
          karusellin voi lisätä kerralla molemmissa koissa.
        </p>
        <div className="flex justify-end gap-2">
          <button className={ghostButton} onClick={onClose}>
            Peruuta
          </button>
          <button className={primaryButton} disabled={!title.trim() || !!store.busy} onClick={() => void create()}>
            {store.busy ?? "Luo"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Edit resource
// ---------------------------------------------------------------------------

function FilePickButton({ onPick, multiple = false, children }: { onPick: (files: File[]) => void; multiple?: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={`${ghostButton} h-8 px-2 text-xs`} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        multiple={multiple}
        accept={ACCEPT}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onPick(files);
        }}
      />
    </>
  );
}

export function ResourceDialog({ store, resource: initial, onClose }: { store: SomeStore; resource: SocialResource; onClose: () => void }) {
  const resource = store.data.resources.find((r) => r.id === initial.id) ?? initial;
  const files = store.data.files.filter((f) => f.resource_id === resource.id);
  const slides = slidesOf(files);
  const count = slides.length;
  const [title, setTitle] = useState(resource.title);
  const [note, setNote] = useState(resource.note);
  const [slug, setSlug] = useState(resource.slug);

  function saveText() {
    const patch: Partial<SocialResource> = {};
    if (title.trim() && title.trim() !== resource.title) patch.title = title.trim();
    if (note.trim() !== resource.note) patch.note = note.trim();
    if (slug !== resource.slug) patch.slug = slug;
    if (Object.keys(patch).length) void store.updateResource(resource.id, patch);
  }

  async function remove() {
    const plans = store.data.posts.filter((p) => p.resource_id === resource.id).length;
    const ok = window.confirm(
      `Poistetaanko "${resource.title}" pysyvästi? ${files.length} tiedostoa${plans ? ` ja ${plans} suunniteltua julkaisua` : ""} poistetaan. Tätä ei voi perua.`,
    );
    if (!ok) return;
    await store.deleteResource(resource);
    onClose();
  }

  function slot(slide: number, variant: Variant, file: SocialFile | undefined) {
    const warning = file ? sizeWarning(variant, file.width, file.height) : null;
    return (
      <div key={variant} className="w-36 shrink-0">
        <p className="mb-1 text-[11px] font-semibold text-[#55536a]">{VARIANTS[variant].label}</p>
        {file ? (
          <>
            <MediaPreview
              path={file.storage_path}
              type={file.content_type}
              alt={fileLabel(file, count)}
              className={`w-full rounded-lg ${variant === "instagram" ? "aspect-[4/5]" : "aspect-[9/16]"}`}
            />
            <p className="mt-1 text-[11px] leading-snug text-[#6e6c7d]">{fileLabel(file, count)}</p>
            <p className="truncate text-[11px] text-[#8b8998]" title={file.file_name}>
              {file.file_name}
            </p>
            {warning && <p className="text-[11px] text-[#b45309]">{warning}</p>}
          </>
        ) : (
          <div className={`grid w-full place-items-center rounded-lg border border-dashed border-[#d9d8e3] text-xs text-[#8b8998] ${variant === "instagram" ? "aspect-[4/5]" : "aspect-[9/16]"}`}>
            Puuttuu
          </div>
        )}
        <div className="mt-1 flex flex-wrap">
          <FilePickButton onPick={([f]) => void store.putFile(resource, slide, variant, f)}>
            <Upload size={13} /> {file ? "Vaihda" : "Lisää"}
          </FilePickButton>
          {file && (
            <button
              className={`${dangerButton} h-8 px-2 text-xs`}
              onClick={() => window.confirm(`Poistetaanko ${fileLabel(file, count)}?`) && void store.removeFile(file)}
              aria-label={`Poista ${fileLabel(file, count)}`}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
    );
  }

  const variants = variantsFor(resource.kind);
  // A video always has its one slot; a carousel grows with "Lisää kuvia loppuun".
  const rows = resource.kind === "video" ? 1 : count;

  return (
    <Dialog title={`Muokkaa: ${resource.title}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Otsikko">
            <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveText} />
          </Field>
          <Field label="Tunniste (Claude ja skriptit käyttävät tätä)">
            <input className={`${inputClass} font-mono`} value={slug} onChange={(e) => setSlug(e.target.value)} onBlur={saveText} />
          </Field>
        </div>
        <Field label="Mitä se näyttää (tarkka rajaus tai kuvaus)">
          <textarea className={`${inputClass} h-20 resize-y py-2`} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveText} />
        </Field>

        {store.busy && <p className="rounded-lg bg-[#eef0ff] px-3 py-2 text-sm text-[#4b44c8]">{store.busy}</p>}

        <div>
          <h3 className="mb-2 text-sm font-semibold">
            {resource.kind === "video" ? "Video" : count > 1 ? `Karuselli, ${count} kuvaa julkaisujärjestyksessä` : "Kuva"}
          </h3>
          <ol className="space-y-3">
            {Array.from({ length: rows }, (_, slide) => (
              <li key={slide} className="rounded-xl border border-[#e4e3eb] p-3">
                {resource.kind === "post" && (
                  <div className="mb-2 flex items-center gap-1">
                    <span className="text-sm font-semibold">Kuva {slide + 1}</span>
                    <span className="ml-auto" />
                    <button className={`${ghostButton} h-8 px-2`} disabled={slide === 0} onClick={() => void store.moveSlide(resource, slide, -1)} aria-label={`Siirrä kuva ${slide + 1} aiemmaksi`}>
                      <ArrowUp size={15} />
                    </button>
                    <button className={`${ghostButton} h-8 px-2`} disabled={slide === rows - 1} onClick={() => void store.moveSlide(resource, slide, 1)} aria-label={`Siirrä kuva ${slide + 1} myöhemmäksi`}>
                      <ArrowDown size={15} />
                    </button>
                    <button
                      className={`${dangerButton} h-8 px-2`}
                      onClick={() => window.confirm(`Poistetaanko kuva ${slide + 1} kaikissa koissa?`) && void store.removeSlide(resource, slide)}
                      aria-label={`Poista kuva ${slide + 1}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
                <div className="flex gap-3 overflow-x-auto">
                  {variants.map((v) => slot(slide, v, slides[slide]?.find((f) => f.variant === v)))}
                </div>
              </li>
            ))}
          </ol>
          {resource.kind === "post" && (
            <div className="mt-2">
              <FilePickButton multiple onPick={(picked) => void store.addFiles(resource, picked)}>
                <Plus size={14} /> Lisää kuvia loppuun
              </FilePickButton>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#f0f0f5] pt-3">
          <button className={dangerButton} onClick={() => void remove()}>
            <Trash2 size={15} /> Poista
          </button>
          <button
            className={ghostButton}
            onClick={() => void store.updateResource(resource.id, { archived_at: resource.archived_at ? null : new Date().toISOString() })}
          >
            {resource.archived_at ? "Palauta arkistosta" : "Arkistoi"}
          </button>
          <button className={`${primaryButton} ml-auto`} onClick={() => { saveText(); onClose(); }}>
            Valmis
          </button>
        </div>
      </div>
    </Dialog>
  );
}
