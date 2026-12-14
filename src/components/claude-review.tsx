"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppTopBar } from "@/components/app-top-bar";
import { ClaudePanel, type RequestClaude } from "@/components/projects/claude-section";
import { docToMarkdown } from "@/lib/claude";
import { WAITING_STATES, groupWaiting, waitingSince, type WaitingSection } from "@/lib/claude-review";
import { errorText, type Project, type Ticket } from "@/lib/projects";
import { fetchFailedDeploys } from "@/lib/deploy-failures";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 5000;

type WaitingProject = Pick<Project, "id" | "key" | "name" | "color" | "logo" | "runner">;
type Waiting = Ticket & { project: WaitingProject; since: string };
type FailedDeploy = Ticket & { project: WaitingProject; failures: { body: string; created_at: string }[] };

const SECTIONS: { id: WaitingSection; title: string; hint: string }[] = [
  { id: "questions", title: "Kysymykset", hint: "Claude tarvitsee vastauksen, hyväksynnän tai korjauspyynnön." },
  { id: "review", title: "Tarkistettavana", hint: "Valmis työ: katso esikatselu ja yhdistä mainiin tai hylkää." },
  { id: "failed", title: "Epäonnistuneet", hint: "Pyydä uutta yritystä tai hylkää." },
];

function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes} min sitten`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h sitten`;
  return `${Math.round(hours / 24)} pv sitten`;
}

/** The ticket's own text, images left out (they stay in the ticket). */
function descriptionText(ticket: Ticket): string {
  return docToMarkdown(ticket.description)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .trim();
}

/** Every ticket waiting on the user, across projects, with the ticket's own Claude controls. */
export function ClaudeReview() {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<Waiting[] | null>(null);
  const [deploys, setDeploys] = useState<FailedDeploy[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const tickets = await supabase
      .from("tickets")
      .select("*, project:projects(id, key, name, color, logo, runner)")
      .in("claude_state", WAITING_STATES);
    if (tickets.error) {
      setError(errorText(tickets.error.message));
      return;
    }
    const rows = (tickets.data ?? []) as (Ticket & { project: WaitingProject })[];
    const last = new Map<string, string>();
    if (rows.length > 0) {
      const messages = await supabase
        .from("ticket_messages")
        .select("ticket_id, created_at")
        .in(
          "ticket_id",
          rows.map((r) => r.id),
        )
        .order("created_at", { ascending: false });
      for (const m of (messages.data ?? []) as { ticket_id: string; created_at: string }[]) {
        if (!last.has(m.ticket_id)) last.set(m.ticket_id, m.created_at);
      }
    }
    const deployResult = await fetchFailedDeploys(supabase);
    let failedTickets: FailedDeploy[] = [];
    if (deployResult.failed.size > 0) {
      const found = await supabase
        .from("tickets")
        .select("*, project:projects(id, key, name, color, logo, runner)")
        .in("id", [...deployResult.failed.keys()]);
      failedTickets = ((found.data ?? []) as (Ticket & { project: WaitingProject })[]).map((t) => ({
        ...t,
        tag_ids: [],
        failures: deployResult.failed.get(t.id) ?? [],
      }));
    }
    setDeploys(failedTickets);
    setError(null);
    setNow(Date.now());
    setItems(rows.map((r) => ({ ...r, tag_ids: [], since: waitingSince(r, last.get(r.id)) })));
  }, [supabase]);

  useEffect(() => {
    // Loads now and every few seconds while the page is open.
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  const requestClaude: RequestClaude = useCallback(
    async (ticketId, kind, opts = {}) => {
      const { error: rpcError } = await supabase.rpc("request_claude", {
        p_ticket: ticketId,
        p_kind: kind,
        p_body: opts.body ?? null,
        p_model: opts.model ?? null,
        p_cost_cap: opts.costCap ?? null,
      });
      if (rpcError) {
        setError(errorText(rpcError.message));
        return false;
      }
      await load();
      return true;
    },
    [supabase, load],
  );

  const groups = useMemo(() => groupWaiting(items ?? []), [items]);
  const total = groups.questions.length + groups.review.length + groups.failed.length + deploys.length;

  return (
    <div className="flex min-h-screen flex-col bg-[#f7f7fb] text-[#29283a]">
      <AppTopBar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-7 md:px-7">
        <header className="mb-5 flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold">Claude</h1>
          {items && total > 0 && <span className="text-sm text-[#6e6c7d]">{total} odottaa</span>}
        </header>
        {error && <p className="mb-4 rounded-lg bg-[#fdecee] p-3 text-sm text-[#c62f3a]">{error}</p>}
        {items === null && !error && <p className="text-sm text-[#6e6c7d]">Ladataan…</p>}
        {items && total === 0 && (
          <p className="rounded-xl border border-[#e4e3eb] bg-white p-6 text-sm text-[#6e6c7d]">
            Ei odottavia — Claude ei tarvitse sinulta mitään.
          </p>
        )}
        {deploys.length > 0 && (
          <section aria-label="Julkaisu epäonnistui" className="mb-8">
            <h2 className="text-sm font-semibold text-[#c62f3a]">
              Julkaisu epäonnistui <span className="text-[#8b8998]">({deploys.length})</span>
            </h2>
            <p className="mb-3 text-xs text-[#6e6c7d]">
              Koodi on yhdistetty, mutta tuotantoon julkaisu ei onnistunut. Katso Amplifyn loki.
            </p>
            <div className="space-y-4">
              {deploys.map((ticket) => (
                <DeployCard key={ticket.id} ticket={ticket} now={now} />
              ))}
            </div>
          </section>
        )}
        {SECTIONS.map(({ id, title, hint }) =>
          groups[id].length === 0 ? null : (
            <section key={id} aria-label={title} className="mb-8">
              <h2 className="text-sm font-semibold text-[#29283a]">
                {title} <span className="text-[#8b8998]">({groups[id].length})</span>
              </h2>
              <p className="mb-3 text-xs text-[#6e6c7d]">{hint}</p>
              <div className="space-y-4">
                {groups[id].map((ticket) => (
                  <WaitingCard key={ticket.id} ticket={ticket} now={now} requestClaude={requestClaude} />
                ))}
              </div>
            </section>
          ),
        )}
      </main>
    </div>
  );
}

function WaitingCard({ ticket, now, requestClaude }: { ticket: Waiting; now: number; requestClaude: RequestClaude }) {
  const { project } = ticket;
  const key = `${project.key}-${ticket.number}`;
  const description = descriptionText(ticket);
  return (
    <article aria-label={`${key} ${ticket.title}`} className="rounded-xl border border-[#e4e3eb] bg-white">
      <header className="flex flex-wrap items-center gap-2 px-5 pt-4">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#4a4858]">
          {project.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL logo
            <img src={project.logo} alt="" className="h-4 w-4 rounded" />
          ) : (
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: project.color }} aria-hidden />
          )}
          {project.name}
        </span>
        <Link
          href={`/projects/${project.key}?tab=tickets&ticket=${key}`}
          className="flex min-w-0 items-baseline gap-2 text-[15px] font-semibold text-[#29283a] hover:text-[#6c63ff]"
        >
          <span className="font-mono text-xs text-[#8b8998]">{key}</span>
          <span className="truncate">{ticket.title}</span>
        </Link>
        <span className="ml-auto text-xs text-[#8b8998]">{ago(ticket.since, now)}</span>
      </header>
      {description && (
        <details className="mx-5 mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-[#6e6c7d]">Alkuperäinen tiketti</summary>
          <p className="mt-1 whitespace-pre-wrap rounded-lg bg-[#fafafc] p-3 text-sm text-[#4a4858]">{description}</p>
        </details>
      )}
      <ClaudePanel ticket={ticket} project={project} requestClaude={requestClaude} />
    </article>
  );
}

/** Text with its web links clickable. */
function Linked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https:\/\/\S+)/).map((part, i) =>
        part.startsWith("https://") ? (
          <a key={i} href={part} target="_blank" rel="noreferrer" className="text-[#6c63ff] underline">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

function DeployCard({ ticket, now }: { ticket: FailedDeploy; now: number }) {
  const { project } = ticket;
  const key = `${project.key}-${ticket.number}`;
  return (
    <article aria-label={`${key} ${ticket.title}`} className="rounded-xl border border-[#f3c4c8] bg-white px-5 py-4">
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[#4a4858]">{project.name}</span>
        <Link
          href={`/projects/${project.key}?tab=tickets&ticket=${key}`}
          className="flex min-w-0 items-baseline gap-2 text-[15px] font-semibold text-[#29283a] hover:text-[#6c63ff]"
        >
          <span className="font-mono text-xs text-[#8b8998]">{key}</span>
          <span className="truncate">{ticket.title}</span>
        </Link>
        <span className="ml-auto text-xs text-[#8b8998]">{ago(ticket.failures.at(-1)!.created_at, now)}</span>
      </header>
      {ticket.failures.map((f) => (
        <p key={f.created_at} className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[#fdecee] p-3 text-sm text-[#4a4858]">
          <Linked text={f.body} />
        </p>
      ))}
    </article>
  );
}
