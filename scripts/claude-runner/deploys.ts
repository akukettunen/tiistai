/**
 * Following a deploy after a merge: the runner records which commit went to
 * which Amplify app and branch, polls Amplify until that commit's build ends,
 * and posts the result on the ticket. Watches live in a file so they survive
 * the runner restarting itself (which it does after a Tiistai merge).
 */
import { execFile } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { DEPLOY_FAILED, DEPLOYED } from "../../src/lib/claude";

export type DeployWatch = {
  ticketId: string;
  /** The repo's name in a multi-repo project, else "". */
  repo: string;
  appId: string;
  branch: string;
  /** The pushed commit (short sha). */
  sha: string;
  since: string;
};

export type AmplifyJob = { jobId: string; commitId: string; status: string };

export type DeployCheck =
  | { state: "pending" }
  | { state: "succeeded"; jobId: string }
  | { state: "failed"; jobId: string; status: string };

/** Longer than any normal build: then the result is reported as unknown. */
export const DEPLOY_LIMIT_MS = 60 * 60_000;

/** The newest Amplify job for the commit decides; no job yet is pending. */
export function amplifyCheck(jobs: AmplifyJob[], sha: string): DeployCheck {
  const found = jobs.find((j) => j.commitId.startsWith(sha));
  if (!found) return { state: "pending" };
  if (found.status === "SUCCEED") return { state: "succeeded", jobId: found.jobId };
  if (found.status === "FAILED" || found.status === "CANCELLED") {
    return { state: "failed", jobId: found.jobId, status: found.status };
  }
  return { state: "pending" };
}

function consoleLink(w: DeployWatch, jobId: string): string {
  return `https://console.aws.amazon.com/amplify/apps/${w.appId}/branches/${encodeURIComponent(w.branch)}/deployments/${jobId}`;
}

function target(w: DeployWatch): string {
  return w.repo ? `${w.repo} → ${w.branch}` : w.branch;
}

const exec = promisify(execFile);

/** The branch's latest Amplify jobs, newest first. */
export async function listAmplifyJobs(appId: string, branch: string): Promise<AmplifyJob[]> {
  const { stdout } = await exec(
    "aws",
    ["amplify", "list-jobs", "--app-id", appId, "--branch-name", branch, "--max-items", "25", "--output", "json"],
    { timeout: 30_000 },
  );
  const parsed = JSON.parse(stdout) as { jobSummaries?: AmplifyJob[] };
  return parsed.jobSummaries ?? [];
}

type Options = {
  file: string;
  list: (appId: string, branch: string) => Promise<AmplifyJob[]>;
  post: (ticketId: string, body: string) => Promise<void>;
  now: () => Date;
  log?: (line: string) => void;
};

export class Deploys {
  private watches: DeployWatch[];
  private lastError = new Map<DeployWatch, string>();
  private polling = false;

  constructor(private opts: Options) {
    this.watches = this.read();
  }

  private read(): DeployWatch[] {
    try {
      const value = JSON.parse(readFileSync(this.opts.file, "utf8")) as unknown;
      return Array.isArray(value) ? (value as DeployWatch[]) : [];
    } catch {
      return [];
    }
  }

  private save() {
    const temp = `${this.opts.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.watches, null, 2));
    renameSync(temp, this.opts.file);
  }

  add(watch: DeployWatch) {
    this.watches.push(watch);
    this.save();
  }

  pending(): DeployWatch[] {
    return [...this.watches];
  }

  /** One pass over every watch; finished ones are posted and dropped. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const w of [...this.watches]) {
        const body = await this.result(w);
        if (body === null) continue;
        try {
          await this.opts.post(w.ticketId, body);
        } catch (error) {
          this.opts.log?.(`Julkaisun tulosta ei saatu tikettiin ${w.ticketId}: ${(error as Error).message}`);
          continue;
        }
        this.watches = this.watches.filter((x) => x !== w);
        this.lastError.delete(w);
        this.save();
      }
    } finally {
      this.polling = false;
    }
  }

  /** The message to post, or null while still waiting. */
  private async result(w: DeployWatch): Promise<string | null> {
    const minutes = Math.max(1, Math.round((this.opts.now().getTime() - new Date(w.since).getTime()) / 60_000));
    let check: DeployCheck = { state: "pending" };
    try {
      check = amplifyCheck(await this.opts.list(w.appId, w.branch), w.sha);
    } catch (error) {
      this.lastError.set(w, (error as Error).message);
    }
    if (check.state === "succeeded") return `${DEPLOYED}${target(w)} (Amplify, ${minutes} min)`;
    if (check.state === "failed") {
      return `${DEPLOY_FAILED}${target(w)}: Amplify-ajo ${check.jobId} päättyi tilaan ${check.status}.\n${consoleLink(w, check.jobId)}`;
    }
    if (this.opts.now().getTime() - new Date(w.since).getTime() <= DEPLOY_LIMIT_MS) return null;
    const why = this.lastError.get(w);
    return `${DEPLOY_FAILED}${target(w)}: julkaisu ${w.sha} ei valmistunut tunnissa.${why ? `\nViimeisin virhe: ${why}` : ""}`;
  }
}
