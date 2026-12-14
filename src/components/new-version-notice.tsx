"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  APP_VERSION,
  OUTDATED_TEXT,
  isOutdated,
  pageIsOutdated,
  setPageOutdated,
  subscribeOutdated,
} from "@/lib/app-version";

const CHECK_MS = 60_000;

async function check() {
  try {
    const response = await fetch("/api/version", { cache: "no-store" });
    if (!response.ok) return;
    const { version } = (await response.json()) as { version?: string };
    setPageOutdated(isOutdated(APP_VERSION, version ?? null));
  } catch {
    // Offline or mid-deploy: ask again later.
  }
}

/** A bar asking to reload once a newer build is live; checks every minute and when the tab comes back. */
export function NewVersionNotice() {
  const outdated = useSyncExternalStore(subscribeOutdated, pageIsOutdated, () => false);

  useEffect(() => {
    const first = window.setTimeout(() => void check(), 0);
    const timer = window.setInterval(() => void check(), CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!outdated) return null;
  return (
    <div role="alert" className="flex items-center gap-3 bg-[#fff4dc] px-4 py-2 text-sm text-[#6b4a00] md:px-7">
      <span>{OUTDATED_TEXT}</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="ml-auto rounded-md bg-[#e8a317] px-3 py-1 text-xs font-semibold text-white hover:bg-[#cf9010]"
      >
        Lataa uudelleen
      </button>
    </div>
  );
}
