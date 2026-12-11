"use client";

import { Fragment, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** One step of a panel's path. Without `onOpen` it is plain text: the panel itself, or a place with no panel. */
export type Crumb = { label: ReactNode; key: string; onOpen?: () => void; title?: string };

/** Where a side panel sits in the plan: milestone › feature › ticket. */
export function Breadcrumb({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Sijainti" className="flex min-w-0 items-center gap-1 text-xs font-semibold text-[#8b8998]">
      {crumbs.map((crumb, index) => (
        <Fragment key={crumb.key}>
          {index > 0 && <ChevronRight size={13} className="shrink-0 text-[#b9b7c6]" aria-hidden />}
          {crumb.onOpen ? (
            <button
              type="button"
              onClick={crumb.onOpen}
              title={crumb.title}
              className="min-w-0 truncate rounded px-1 py-0.5 hover:bg-[#f2f2f6] hover:text-[#29283a]"
            >
              {crumb.label}
            </button>
          ) : (
            <span className="min-w-0 truncate px-1 py-0.5">{crumb.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
