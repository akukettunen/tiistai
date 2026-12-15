"use client";

import { useMemo, useState } from "react";
import { Bot } from "lucide-react";
import { claudeCodeLink, docToMarkdown, projectFolder, statusOnHandoff, ticketPrompt } from "@/lib/claude-link";
import { ALL_STATUSES, labelOf, ticketKey, type Ticket, type TicketStatus } from "@/lib/projects";
import { createClient } from "@/lib/supabase/client";
import { useProject } from "./project-workspace";
import { Hint, primaryButton } from "./ui";

type DepRow = { number: number; title: string; status: TicketStatus; project: { key: string } | null };

/**
 * "Siirrä Claudelle": opens a new Claude Code conversation in the Claude app, in the
 * project's folder, with the ticket typed in. The conversation asks at the end whether
 * to move the ticket to done.
 */
export function ClaudeHandoff({ ticket }: { ticket: Ticket }) {
  const { project, updateTicket } = useProject();
  const supabase = useMemo(() => createClient(), []);
  const folder = projectFolder(project.runner);
  const [error, setError] = useState<string | null>(null);

  async function handOff() {
    setError(null);
    const deps = await supabase.from("ticket_dependencies").select("depends_on").eq("ticket_id", ticket.id);
    const ids = (deps.data ?? []).map((d) => d.depends_on as string);
    const rows = ids.length
      ? await supabase.from("tickets").select("number, title, status, project:projects(key)").in("id", ids)
      : { data: [] as DepRow[], error: null };
    if (deps.error || rows.error) return setError("Riippuvuuksien haku epäonnistui. Yritä uudelleen.");
    const key = ticketKey(project, ticket);
    const prompt = ticketPrompt({
      key,
      title: ticket.title,
      projectName: project.name,
      description: docToMarkdown(ticket.description),
      dependsOn: ((rows.data ?? []) as unknown as DepRow[]).map((d) => ({
        key: `${d.project?.key ?? "?"}-${d.number}`,
        title: d.title,
        status: labelOf(ALL_STATUSES, d.status),
      })),
    });
    window.location.href = claudeCodeLink(folder, prompt);
    const next = statusOnHandoff(ticket.status);
    if (next) await updateTicket(ticket.id, { status: next });
  }

  return (
    <section className="border-t border-[#f0f0f5] px-5 py-4">
      <h3 className="mb-2 text-xs font-semibold text-[#6e6c7d]">Claude</h3>
      <button type="button" className={primaryButton} disabled={!folder} onClick={() => void handOff()}>
        <Bot size={15} aria-hidden />
        Siirrä Claudelle
      </button>
      <Hint className="mt-1.5">
        {folder
          ? "Avaa uuden keskustelun Claude-sovelluksessa projektin kansiossa, tiketti valmiiksi kirjoitettuna."
          : "Aseta projektin kansio Macilla projektin asetuksista, niin tiketin voi avata Claudessa."}
      </Hint>
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-[#c62f3a]">
          {error}
        </p>
      )}
    </section>
  );
}
