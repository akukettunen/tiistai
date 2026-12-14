import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEPLOY_FAILED, DEPLOYED } from "../../src/lib/claude";
import { amplifyCheck, Deploys, DEPLOY_LIMIT_MS, type AmplifyJob, type DeployWatch } from "./deploys";

const job = (commitId: string, status: string, jobId = "7"): AmplifyJob => ({ jobId, commitId, status });

describe("amplifyCheck", () => {
  it("finds the job for the pushed commit by its short sha", () => {
    const jobs = [job("ffff000", "RUNNING", "9"), job("abc1234def5678", "SUCCEED", "8")];
    expect(amplifyCheck(jobs, "abc1234")).toEqual({ state: "succeeded", jobId: "8" });
  });
  it("is pending while the job runs or before it shows up", () => {
    expect(amplifyCheck([job("abc1234", "RUNNING")], "abc1234")).toEqual({ state: "pending" });
    expect(amplifyCheck([job("abc1234", "PENDING")], "abc1234")).toEqual({ state: "pending" });
    expect(amplifyCheck([], "abc1234")).toEqual({ state: "pending" });
  });
  it("a failed or cancelled job is a failure", () => {
    expect(amplifyCheck([job("abc1234", "FAILED")], "abc1234")).toEqual({ state: "failed", jobId: "7", status: "FAILED" });
    expect(amplifyCheck([job("abc1234", "CANCELLED")], "abc1234")).toMatchObject({ state: "failed", status: "CANCELLED" });
  });
});

function setup(jobs: () => Promise<AmplifyJob[]>) {
  const file = join(mkdtempSync(join(tmpdir(), "deploys-")), "deploys.json");
  const posted: { ticketId: string; body: string }[] = [];
  let now = new Date("2026-12-15T10:00:00Z");
  const make = () =>
    new Deploys({
      file,
      list: () => jobs(),
      post: async (ticketId, body) => void posted.push({ ticketId, body }),
      now: () => now,
    });
  return { file, posted, make, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

const watch: DeployWatch = {
  ticketId: "t1",
  repo: "web",
  appId: "d2z1",
  branch: "main",
  sha: "abc1234",
  since: "2026-12-15T10:00:00Z",
};

describe("Deploys", () => {
  it("posts the deploy result once and stops watching", async () => {
    let jobs = [job("abc1234", "RUNNING")];
    const { posted, make, advance } = setup(async () => jobs);
    const deploys = make();
    deploys.add(watch);
    await deploys.poll();
    expect(posted).toEqual([]);
    jobs = [job("abc1234", "SUCCEED")];
    advance(3 * 60_000);
    await deploys.poll();
    await deploys.poll();
    expect(posted).toHaveLength(1);
    expect(posted[0].ticketId).toBe("t1");
    expect(posted[0].body).toMatch(new RegExp(`^${DEPLOYED}web → main \\(Amplify, 3 min\\)`));
    expect(deploys.pending()).toEqual([]);
  });

  it("a failed deploy links to the Amplify job", async () => {
    const { posted, make } = setup(async () => [job("abc1234", "FAILED", "42")]);
    const deploys = make();
    deploys.add(watch);
    await deploys.poll();
    expect(posted[0].body).toMatch(new RegExp(`^${DEPLOY_FAILED}web → main`));
    expect(posted[0].body).toContain("FAILED");
    expect(posted[0].body).toContain("https://console.aws.amazon.com/amplify/apps/d2z1/branches/main/deployments/42");
  });

  it("gives up after the time limit and says why, including the last aws error", async () => {
    const { posted, make, advance } = setup(async () => {
      throw new Error("Unable to locate credentials");
    });
    const deploys = make();
    deploys.add(watch);
    await deploys.poll();
    expect(posted).toEqual([]);
    advance(DEPLOY_LIMIT_MS + 1);
    await deploys.poll();
    expect(posted[0].body).toMatch(new RegExp(`^${DEPLOY_FAILED}`));
    expect(posted[0].body).toContain("Unable to locate credentials");
    expect(deploys.pending()).toEqual([]);
  });

  it("watches survive a restart (the file)", async () => {
    const { file, make } = setup(async () => [job("abc1234", "RUNNING")]);
    make().add(watch);
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(1);
    expect(make().pending()).toEqual([watch]);
  });

  it("a broken file starts empty instead of crashing the runner", async () => {
    const { file, make } = setup(async () => []);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(file, "{not json");
    expect(make().pending()).toEqual([]);
  });
});
