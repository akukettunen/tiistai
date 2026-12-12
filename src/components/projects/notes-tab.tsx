"use client";

import type { JSONContent } from "@tiptap/react";
import { DocEditor } from "@/components/doc-editor";
import { isEmptyDoc, type RichText } from "@/lib/projects";
import { useProject } from "./project-workspace";
import { Hint, useDebouncedSave } from "./ui";

const EMPTY: RichText = { type: "doc", content: [{ type: "paragraph" }] };

/** The project's free-form page: loose planning that is not a feature or a ticket yet. */
export function NotesTab() {
  const { project, updateProject, notify } = useProject();
  const notes = project.notes ?? EMPTY;
  const save = useDebouncedSave<JSONContent>((content) => void updateProject({ notes: content as RichText }));

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-7">
      {isEmptyDoc(notes) && (
        <Hint className="mb-3">
          Vapaa sivu projektin pohdinnalle: ajatukset, luonnokset, avoimet kysymykset ja päätökset. Kun jokin
          kirkastuu, tee siitä idea tai feature Suunnitelmaan.
        </Hint>
      )}
      <div className="rounded-2xl border border-[#e4e3eb] bg-white px-4 py-4 md:px-8 md:py-6 [&_.doc-editor]:min-h-[60vh] [&_.sticky]:top-2">
        <DocEditor content={notes as JSONContent} onChange={save} images onImageError={notify} />
      </div>
      <Hint className="mt-2">Tallentuu itsestään. Kuvan voi raahata tai liittää (⌘V).</Hint>
    </div>
  );
}
