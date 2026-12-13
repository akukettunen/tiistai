"use client";

import { useState } from "react";
import {
  VARIANTS,
  downloadName,
  fileLabel,
  filesInPostingOrder,
  slideCount,
  variantsFor,
  type SocialFile,
  type SocialResource,
  type Variant,
} from "@/lib/social";
import { MediaPreview, SaveButton } from "./media";

/**
 * A resource's files for grabbing on the phone: pick the size, see every
 * slide labelled with exactly what it is, save one or all in posting order.
 */
export function ResourceFiles({
  resource,
  files,
  preferred,
}: {
  resource: SocialResource;
  files: SocialFile[];
  /** Size to show first, e.g. the one the planned channels need. */
  preferred?: Variant;
}) {
  const available = variantsFor(resource.kind).filter((v) => files.some((f) => f.variant === v));
  const [picked, setPicked] = useState<Variant | null>(null);
  const variant = picked ?? (preferred && available.includes(preferred) ? preferred : available[0]);
  const count = slideCount(files);

  if (!variant) return <p className="text-sm text-[#8b8998]">Ei tiedostoja vielä.</p>;

  const shown = filesInPostingOrder(files, variant);
  const missing = count - shown.length;
  const item = (f: SocialFile) => ({ path: f.storage_path, name: downloadName(resource.slug, f, count), type: f.content_type });

  return (
    <div>
      {available.length > 1 && (
        <div className="mb-2 inline-flex rounded-lg bg-[#f2f2f6] p-0.5" role="tablist" aria-label="Koko">
          {available.map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={v === variant}
              onClick={() => setPicked(v)}
              className={`h-8 rounded-md px-3 text-xs font-semibold ${
                v === variant ? "bg-white text-[#29283a] shadow-sm" : "text-[#6e6c7d]"
              }`}
            >
              {VARIANTS[v].label}
            </button>
          ))}
        </div>
      )}

      <ul className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
        {shown.map((f) => (
          <li key={f.id} className="w-40 shrink-0 snap-start sm:w-44">
            <MediaPreview
              path={f.storage_path}
              type={f.content_type}
              alt={`${resource.title}: ${fileLabel(f, count)}`}
              className={`w-full rounded-lg ${variant === "instagram" ? "aspect-[4/5]" : "aspect-[9/16]"}`}
            />
            <p className="mt-1 text-[11px] leading-snug text-[#6e6c7d]">{fileLabel(f, count)}</p>
            <div className="mt-1">
              <SaveButton compact items={[item(f)]} label={count > 1 ? `Tallenna kuva ${f.slide + 1}` : "Tallenna"} />
            </div>
          </li>
        ))}
      </ul>

      {missing > 0 && (
        <p className="mb-2 text-xs text-[#b45309]">
          {VARIANTS[variant].label}: {missing} kuva{missing > 1 ? "a" : ""} puuttuu tästä koosta.
        </p>
      )}

      {shown.length > 1 && (
        <SaveButton
          items={shown.map(item)}
          label={`Tallenna kaikki ${shown.length} (${VARIANTS[variant].short}, julkaisujärjestyksessä)`}
        />
      )}
    </div>
  );
}
