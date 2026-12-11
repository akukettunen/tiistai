"use client";

import { CircleHelp, X } from "lucide-react";
import { PAGE_GUIDE, STATUS_MEANING, type GuidePage } from "@/lib/project-guide";
import { STATUS_TONE } from "@/lib/project-colors";
import { BOARD_STATUSES } from "@/lib/projects";
import { ToneDot } from "./ui";
import { useHydrated, useLocalStorage } from "./use-local-storage";

/**
 * Whether a page's guide card is showing. It is open the first time a page
 * kind is visited and stays closed once closed, across projects.
 */
export function useGuide(page: GuidePage): { open: boolean; toggle: () => void } {
  const hydrated = useHydrated();
  const [saved, save] = useLocalStorage(`tiistai.guide.${page}`);
  const open = hydrated && saved !== "closed";
  return { open, toggle: () => save(open ? "closed" : null) };
}

export function GuideButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label="Ohje"
      aria-expanded={open}
      onClick={onToggle}
      className={`rounded-lg p-1.5 hover:bg-[#f2f2f6] ${open ? "text-[#6c63ff]" : "text-[#6e6c7d]"}`}
    >
      <CircleHelp size={18} />
    </button>
  );
}

/** What this page's things are, and what its colours mean. */
export function GuideCard({ page, onClose }: { page: GuidePage; onClose: () => void }) {
  const guide = PAGE_GUIDE[page];
  return (
    <section
      aria-label="Ohje"
      className="relative rounded-2xl border border-[#dddbf5] bg-[#f8f7ff] px-4 py-3 text-sm text-[#4a4858]"
    >
      <button
        type="button"
        aria-label="Sulje ohje"
        onClick={onClose}
        className="absolute right-2 top-2 rounded-lg p-1 text-[#8b8998] hover:bg-white hover:text-[#29283a]"
      >
        <X size={15} />
      </button>
      <h2 className="mb-1.5 pr-8 text-sm font-semibold text-[#29283a]">{guide.title}</h2>
      <ul className="space-y-1 leading-5">
        {guide.body.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {page === "tickets" && (
        <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
          {BOARD_STATUSES.map((status) => (
            <div key={status.id} className="contents">
              <dt className="flex items-center gap-1.5 font-semibold text-[#29283a]">
                <ToneDot tone={STATUS_TONE[status.id]} label={status.label} />
                {status.label}
              </dt>
              <dd>{STATUS_MEANING[status.id]}</dd>
            </div>
          ))}
        </dl>
      )}
      {page !== "tickets" && guide.legend.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#6e6c7d]" aria-label="Värit">
          {guide.legend.map((entry) => (
            <li key={entry.label} className="flex items-center gap-1.5">
              <ToneDot tone={entry.tone} label={entry.label} />
              {entry.label}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
