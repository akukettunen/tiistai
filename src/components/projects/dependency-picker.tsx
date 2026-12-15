"use client";

import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { parseTicketKey, type DependencyTicket } from "@/lib/dependencies";
import { ALL_STATUSES, errorText } from "@/lib/projects";
import { createClient } from "@/lib/supabase/client";

type Row = { id: string; number: number; title: string; status: string; project: { key: string } | null };

const toTicket = (r: Row): DependencyTicket => ({
  id: r.id,
  key: `${r.project?.key ?? "?"}-${r.number}`,
  title: r.title,
  status: r.status,
});

const statusLabel = (status: string) => ALL_STATUSES.find((s) => s.id === status)?.label ?? status;

/**
 * "Riippuu tiketeistä": the tickets this one waits for, from any project.
 * They are listed in the text "Siirrä Claudelle" opens the Claude conversation with.
 */
export function DependencyPicker({ ticketId, notify }: { ticketId: string; notify: (text: string) => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [parents, setParents] = useState<DependencyTicket[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DependencyTicket[]>([]);

  const load = useCallback(async () => {
    const deps = await supabase.from("ticket_dependencies").select("depends_on").eq("ticket_id", ticketId);
    if (deps.error) return notify(errorText(deps.error.message));
    const ids = (deps.data ?? []).map((d) => d.depends_on as string);
    if (!ids.length) return setParents([]);
    const rows = await supabase.from("tickets").select("id, number, title, status, project:projects(key)").in("id", ids);
    if (rows.error) return notify(errorText(rows.error.message));
    setParents(((rows.data ?? []) as unknown as Row[]).map(toTicket).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })));
  }, [supabase, ticketId, notify]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(first);
  }, [load]);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    const timer = window.setTimeout(async () => {
      const key = parseTicketKey(text);
      const base = supabase.from("tickets").select("id, number, title, status, project:projects!inner(key)").neq("id", ticketId);
      const found = key
        ? await base.eq("number", key.number).eq("project.key", key.projectKey).limit(8)
        : await base.ilike("title", `%${text.replace(/[%_]/g, "")}%`).neq("status", "cancelled").limit(8);
      if (!found.error) setResults(((found.data ?? []) as unknown as Row[]).map(toTicket));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, supabase, ticketId]);

  async function add(parent: DependencyTicket) {
    setQuery("");
    setResults([]);
    const { error } = await supabase.from("ticket_dependencies").insert({ ticket_id: ticketId, depends_on: parent.id });
    if (error && !/duplicate/i.test(error.message)) {
      notify(/kehän/.test(error.message) ? "Riippuvuus tekisi kehän: tiketti odottaisi itseään." : errorText(error.message));
    }
    await load();
  }

  async function remove(parent: DependencyTicket) {
    const { error } = await supabase.from("ticket_dependencies").delete().eq("ticket_id", ticketId).eq("depends_on", parent.id);
    if (error) notify(errorText(error.message));
    await load();
  }

  const shown = query.trim().length >= 2 ? results.filter((r) => !parents.some((p) => p.id === r.id)) : [];
  return (
    <div className="space-y-1.5">
      {parents.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {parents.map((p) => (
            <li
              key={p.id}
              className="flex items-center gap-1 rounded-full border border-[#e4e3eb] bg-white py-0.5 pr-1 pl-2 text-xs"
              title={`${p.title} · ${statusLabel(p.status)}`}
            >
              <span className={`h-2 w-2 rounded-full ${p.status === "done" ? "bg-[#2f9e6b]" : "bg-[#e8a317]"}`} aria-hidden />
              <span className="font-mono">{p.key}</span>
              <span className="max-w-40 truncate text-[#6e6c7d]">{p.title}</span>
              <button
                type="button"
                aria-label={`Poista riippuvuus ${p.key}`}
                className="rounded-full p-0.5 text-[#8b8998] hover:bg-[#f0eff5] hover:text-[#29283a]"
                onClick={() => void remove(p)}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <input
          aria-label="Lisää riippuvuus"
          className="h-8 w-full rounded-md border border-[#e4e3eb] bg-white px-2 text-sm outline-none focus:border-[#6c63ff]"
          placeholder="Tiketin tunnus tai nimi, esim. SUP-2"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {shown.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border border-[#e4e3eb] bg-white py-1 shadow-lg">
            {shown.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 px-2 py-1.5 text-left text-sm hover:bg-[#f4f3fa]"
                  onClick={() => void add(r)}
                >
                  <span className="font-mono text-xs text-[#8b8998]">{r.key}</span>
                  <span className="truncate">{r.title}</span>
                  <span className="ml-auto text-xs text-[#8b8998]">{statusLabel(r.status)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
