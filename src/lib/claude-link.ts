import type { RichText, TicketStatus, TicketType } from "./projects";

/**
 * "Siirrä Claudelle": a ticket opens as a new Claude Code conversation in the
 * Claude desktop app, through its claude://code/new link (folder + prompt).
 */

/** The Claude app cuts a link's prompt at this many characters. */
export const MAX_PROMPT = 14_336;

/** The project's folder on the Mac (saved in projects.runner.local_folder); "" when unset. */
export function projectFolder(saved: unknown): string {
  const folder = saved && typeof saved === "object" ? (saved as Record<string, unknown>).local_folder : undefined;
  return typeof folder === "string" ? folder.trim() : "";
}

/** The settings to save with a new folder; keys this build does not know are kept. */
export function folderForSave(saved: unknown, folder: string): Record<string, unknown> {
  const rest = saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  return { ...rest, local_folder: folder.trim() };
}

/** Why a folder cannot be saved; null when it can. */
export function folderProblem(folder: string): string | null {
  const f = folder.trim();
  return f && !f.startsWith("/") ? "Kansion pitää olla koko polku, joka alkaa /-merkillä." : null;
}

export type PromptInput = {
  key: string;
  title: string;
  projectName: string;
  /** The description as Markdown. */
  description: string;
  dependsOn: { key: string; title: string; status: string }[];
  /** The branch the ticket's work goes on (ticketBranch, or the ticket's own Branch field). */
  branch: string;
};

/** The ticket's branch: fix/ for bugs, chore/ for chores, feature/ otherwise; key + short title slug. */
export function ticketBranch(type: TicketType, key: string, title: string): string {
  const prefix = type === "bug" ? "fix" : type === "chore" ? "chore" : "feature";
  const slug = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `${prefix}/${key.toLowerCase()}${slug ? `-${slug}` : ""}`;
}

/** What the new conversation starts with: the ticket, and how to finish it. */
export function ticketPrompt(t: PromptInput): string {
  const name = `${t.key} ${t.title}`;
  const head = `${name}\nProject: ${t.projectName}\n\n`;
  const deps = t.dependsOn.length
    ? `\n\nDepends on:\n${t.dependsOn.map((d) => `- ${d.key}: ${d.title} (${d.status})`).join("\n")}`
    : "";
  const tail =
    `${deps}\n\n---\nThis is Tiistai ticket ${t.key}. Name this conversation "${name}" if you can. ` +
    `Work on it with me here.\n\n` +
    `Before you change any file: this folder may hold uncommitted work that belongs to other tickets. ` +
    `Do not build on it and do not commit it. Fetch origin and make your own git worktree on a new branch ` +
    `${t.branch} from the latest origin version of the branch that is deployed (main, prod or whatever production deploys from; check the deploy config and origin's branches, and ask me if it is unclear), and do all of this ticket's work there ` +
    `(in each repo you change, if the folder holds several). Commit the ticket's work on that branch.\n\n` +
    `You can read the ticket with the Tiistai tools (get_ticket). ` +
    `When we're done, ask me whether to move ${t.key} to done. ` +
    `If I say yes, set its status to done with the Tiistai tools (update_ticket).`;
  const cut = "\n\n(The description is cut here; read the rest with get_ticket.)";
  let description = t.description.trim() || "(no description)";
  const room = MAX_PROMPT - head.length - tail.length;
  if (description.length > room) description = description.slice(0, Math.max(0, room - cut.length)) + cut;
  return (head + description + tail).slice(0, MAX_PROMPT);
}

/** The link that opens a new Claude Code conversation in `folder` with `prompt` typed in. */
export function claudeCodeLink(folder: string, prompt: string): string {
  const params = new URLSearchParams({ folder, q: prompt });
  return `claude://code/new?${params.toString().replace(/\+/g, "%20")}`;
}

/** When the ticket was handed to Claude, for the "Claudella" badge; null when no badge shows. */
export function claudeBadge(t: { status: TicketStatus; handed_to_claude_at: string | null }): string | null {
  return t.status === "done" || t.status === "cancelled" ? null : t.handed_to_claude_at;
}

/** Where a ticket goes when handed to Claude; null when it stays where it is. */
export function statusOnHandoff(status: TicketStatus): TicketStatus | null {
  return status === "in_progress" || status === "in_review" || status === "done" ? null : "in_progress";
}

type DocNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string }[]; content?: DocNode[] };

/** A Tiptap document as Markdown. `image` maps a ticket image's storage path to what the link should point at. */
export function docToMarkdown(doc: RichText, image: (path: string) => string = (p) => p): string {
  function inline(nodes: DocNode[] = []): string {
    return nodes
      .map((n) => {
        if (n.type === "hardBreak") return "\n";
        if (n.type !== "text") return "";
        let text = n.text ?? "";
        for (const mark of n.marks ?? []) {
          if (mark.type === "bold") text = `**${text}**`;
          else if (mark.type === "italic") text = `*${text}*`;
          else if (mark.type === "code") text = `\`${text}\``;
        }
        return text;
      })
      .join("");
  }

  function block(node: DocNode, indent = ""): string {
    switch (node.type) {
      case "paragraph":
        return indent + inline(node.content);
      case "heading":
        return `${"#".repeat(Number(node.attrs?.level) || 1)} ${inline(node.content)}`;
      case "bulletList":
      case "orderedList":
        return (node.content ?? [])
          .map((item, i) => {
            const marker = node.type === "orderedList" ? `${i + 1}. ` : "- ";
            const [first, ...rest] = (item.content ?? []).map((child) => block(child, indent + "  ").trimStart());
            return [indent + marker + (first ?? ""), ...rest.map((r) => indent + "  " + r)].join("\n");
          })
          .join("\n");
      case "codeBlock":
        return "```\n" + (node.content ?? []).map((c) => c.text ?? "").join("") + "\n```";
      case "blockquote":
        return (node.content ?? []).map((c) => "> " + block(c)).join("\n");
      case "ticketImage":
        return typeof node.attrs?.path === "string" ? `![](${image(node.attrs.path)})` : "";
      default:
        return node.content ? (node.content as DocNode[]).map((c) => block(c, indent)).join("\n\n") : "";
    }
  }

  return ((doc.content ?? []) as DocNode[])
    .map((n) => block(n))
    .filter((s) => s.trim() !== "")
    .join("\n\n");
}
