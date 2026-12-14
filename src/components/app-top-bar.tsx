"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NewVersionNotice } from "@/components/new-version-notice";
import { fetchFailedDeploys } from "@/lib/deploy-failures";
import { createClient } from "@/lib/supabase/client";

const TABS = [
  { href: "/", label: "Etusivu" },
  { href: "/board", label: "Tiistai" },
  { href: "/projects", label: "Projektit" },
  { href: "/claude", label: "Claude" },
  // { href: "/putkiajo", label: "PutkiAjo" },
];

export function AppTopBar({
  leading,
  search,
}: {
  leading?: ReactNode;
  search?: ReactNode;
}) {
  const pathname = usePathname();
  const waiting = useClaudeWaiting();

  return (
    <>
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-[#e5e5ec] bg-white px-4 md:px-7">
      {leading}
      <nav className="flex h-full items-stretch gap-1" aria-label="Apps">
        {TABS.map((tab) => {
          const active =
            tab.href === "/"
              ? pathname === "/"
              : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`relative flex items-center px-3 text-sm font-semibold transition-colors ${
                active
                  ? "text-[#29283a] after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[#6c63ff]"
                  : "text-[#8b8998] hover:text-[#29283a]"
              }`}
            >
              {tab.label}
              {tab.href === "/claude" && waiting > 0 && (
                <span
                  className="ml-1.5 rounded-full bg-[#e8a317] px-1.5 text-[11px] leading-[18px] text-white"
                  aria-label={`${waiting} odottaa`}
                >
                  {waiting}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      {search && <div className="relative ml-auto w-full max-w-90">{search}</div>}
    </header>
    <NewVersionNotice />
    </>
  );
}

/** Tickets waiting on the user (a question, a review or a failed deploy), read every 30 s. */
function useClaudeWaiting(): number {
  const supabase = useMemo(() => createClient(), []);
  const [count, setCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const { count: n, error } = await supabase
        .from("tickets")
        .select("id", { count: "exact", head: true })
        .in("claude_state", ["needs_input", "review"]);
      const deploys = await fetchFailedDeploys(supabase);
      if (!cancelled && !error) setCount((n ?? 0) + deploys.failed.size);
    }
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [supabase]);
  return count;
}
