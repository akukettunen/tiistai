"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { Check, ImagePlus, X } from "lucide-react";
import { discardTicketImages, imageFilesOf, uploadTicketImage, useTicketImageUrl } from "@/components/ticket-image";
import { docWithImages } from "@/lib/ticket-images";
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
  const { features, milestones, tags, createTicket, notify } = useProject();
  // Uploaded already; they join the description when the ticket is created.
  const [images, setImages] = useState<{ path: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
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

  async function addImages(files: File[]) {
    setUploading((count) => count + files.length);
    for (const file of files) {
      const result = await uploadTicketImage(file);
      setUploading((count) => count - 1);
      if ("error" in result) notify(result.error);
      else setImages((list) => [...list, { path: result.path, name: file.name }]);
    }
  }

  function removeImage(path: string) {
    setImages((list) => list.filter((image) => image.path !== path));
    void discardTicketImages([path]);
  }

  /** Closing without creating leaves the uploaded files in no ticket, so they are removed. */
  function close() {
    void discardTicketImages(images.map((image) => image.path));
    onClose();
  }

  function onDrop(event: DragEvent) {
    setDragOver(false);
    const files = imageFilesOf(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  }

  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    // Without this the browser opens the dropped file in place of the page.
    event.preventDefault();
    setDragOver(true);
  }

  function onPaste(event: ClipboardEvent) {
    const files = imageFilesOf(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  }

  async function submit(another: boolean) {
    // The buttons are disabled while saving or uploading; this also stops a second Enter.
    if (saving || uploading > 0 || !title.trim()) return;
    setSaving(true);
    const created = await createTicket({
      title,
      type,
      status: preset.status,
      feature_id: preset.feature_id,
      milestone_id: preset.milestone_id,
      description:
        notes.trim() || images.length > 0
          ? docWithImages(
              textToDoc(notes),
              images.map((image) => image.path),
            )
          : undefined,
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
    setImages([]);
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
    <Dialog title="Uusi tiketti" onClose={close} wide>
      <form
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
        onDragOver={onDragOver}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onPaste={onPaste}
        className={`grid gap-5 rounded-xl md:grid-cols-[1fr_15rem] ${
          dragOver ? "outline-2 outline-offset-4 outline-dashed outline-[#6c63ff]" : ""
        }`}
      >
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
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-[#6c63ff] hover:bg-[#f3f2ff]"
              >
                <ImagePlus size={14} /> Kuva
              </button>
              <span className="text-xs text-[#8b8998]">
                {uploading > 0 ? "Ladataan kuvaa…" : "tai raahaa tai liitä (⌘V) kuvakaappaus tähän ikkunaan"}
              </span>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                hidden
                onChange={(event) => {
                  void addImages(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </div>
            {images.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Kuvat">
                {images.map((image) => (
                  <ImageThumb key={image.path} image={image} onRemove={() => removeImage(image.path)} />
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className={ghostButton} onClick={close}>
              Peruuta
            </button>
            <button
              type="button"
              className={ghostButton}
              disabled={!title.trim() || saving || uploading > 0}
              onClick={() => void submit(true)}
            >
              Luo ja uusi
            </button>
            <button type="submit" className={primaryButton} disabled={!title.trim() || saving || uploading > 0}>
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

function ImageThumb({ image, onRemove }: { image: { path: string; name: string }; onRemove: () => void }) {
  const url = useTicketImageUrl(image.path);
  return (
    <li className="relative size-20 overflow-hidden rounded-lg border border-[#e4e3eb] bg-[#f6f6fa]">
      {url && (
        // A local or signed URL of a just-uploaded file; next/image has nothing to optimise.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={image.name} className="size-full object-cover" />
      )}
      <button
        type="button"
        aria-label={`Poista kuva ${image.name}`}
        onClick={onRemove}
        className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-[#29283a]/80 text-white hover:bg-[#29283a]"
      >
        <X size={12} />
      </button>
    </li>
  );
}
