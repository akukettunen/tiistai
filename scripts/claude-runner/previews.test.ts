import { mkdtempSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Previews } from "./previews";

const SERVER = `node -e "require('http').createServer((q,s)=>s.end('ok')).listen(Number(process.argv[1]))" {port}`;

describe("Previews", () => {
  const cwd = mkdtempSync(join(tmpdir(), "runner-previews-"));
  let previews: Previews;
  afterEach(() => previews?.stopAll());

  it("starts servers on distinct ports inside the range and answers", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3190, 3199] });
    const a = await previews.start("t1", { cwd, command: SERVER, env: {} });
    const b = await previews.start("t2", { cwd, command: SERVER, env: {} });
    expect(a).not.toBe(b);
    for (const port of [a, b]) {
      expect(port).toBeGreaterThanOrEqual(3190);
      expect(port).toBeLessThanOrEqual(3199);
      expect(await (await fetch(`http://localhost:${port}`)).text()).toBe("ok");
    }
    // Starting the same ticket again returns its running preview.
    expect(await previews.start("t1", { cwd, command: SERVER, env: {} })).toBe(a);
  });

  it("stops the oldest when the limit is reached", async () => {
    previews = new Previews({ previewLimit: 2, portRange: [3180, 3189] });
    await previews.start("t1", { cwd, command: SERVER, env: {} });
    await previews.start("t2", { cwd, command: SERVER, env: {} });
    await previews.start("t3", { cwd, command: SERVER, env: {} });
    expect(previews.running().sort()).toEqual(["t2", "t3"]);
  });

  it("frees the port on stop", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3170, 3170] });
    const port = await previews.start("t1", { cwd, command: SERVER, env: {} });
    await previews.stop("t1");
    expect(previews.running()).toEqual([]);
    expect(await previews.start("t2", { cwd, command: SERVER, env: {} })).toBe(port);
  });

  it("runs one preview per repo of a ticket; stopping the ticket stops them all", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3120, 3129] });
    const web = await previews.start("t1", { cwd, command: SERVER, env: {}, repo: "web" });
    const admin = await previews.start("t1", { cwd, command: SERVER, env: {}, repo: "admin" });
    expect(web).not.toBe(admin);
    expect(previews.ports("t1")).toEqual({ web, admin });
    expect(previews.ports("t2")).toEqual({});
    expect(await previews.start("t1", { cwd, command: SERVER, env: {}, repo: "web" })).toBe(web);
    await previews.stop("t1");
    expect(previews.running()).toEqual([]);
    expect(previews.ports("t1")).toEqual({});
  });

  it("a single-repo ticket's preview is under the empty repo name", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3110, 3119] });
    const port = await previews.start("t1", { cwd, command: SERVER, env: {} });
    expect(previews.ports("t1")).toEqual({ "": port });
    expect(previews.port("t1")).toBe(port);
  });

  it("dev servers get room for many open files (launchd gives 256)", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3100, 3109] });
    const out = join(cwd, "limit.txt");
    await previews.start("t1", { cwd, command: `ulimit -n > ${out}; ${SERVER}`, env: {} });
    const { readFileSync } = await import("node:fs");
    const limit = readFileSync(out, "utf8").trim();
    expect(limit === "unlimited" || Number(limit) >= 10240).toBe(true);
  });

  it("fails when the server never answers", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3160, 3169] }, { readyTimeoutMs: 1500 });
    await expect(previews.start("t1", { cwd, command: "sleep 30", env: {} })).rejects.toThrow(/esikatselu/i);
    expect(previews.running()).toEqual([]);
  });
});

describe("Previews: exposure and stops", () => {
  const cwd = mkdtempSync(join(tmpdir(), "runner-previews2-"));
  const LOOPBACK = `node -e "require('http').createServer((q,s)=>s.end('ok')).listen(Number(process.argv[1]),'127.0.0.1')" {port}`;
  const lan = Object.values(networkInterfaces()).flat().some((a) => a && !a.internal);
  let previews: Previews;
  afterEach(() => previews?.stopAll());

  it.skipIf(!lan)("refuses a preview that listens beyond loopback", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3140, 3149] });
    await expect(previews.start("t1", { cwd, command: SERVER, env: {}, loopbackOnly: true })).rejects.toThrow(/127\.0\.0\.1/);
    expect(previews.running()).toEqual([]);
    expect(await previews.start("t2", { cwd, command: LOOPBACK, env: {}, loopbackOnly: true })).toBeGreaterThanOrEqual(3140);
  });

  it("reports previews that stop: evicted or exited", async () => {
    const stopped: string[] = [];
    previews = new Previews({ previewLimit: 1, portRange: [3130, 3139] }, { onStopped: (id) => stopped.push(id) });
    await previews.start("t1", { cwd, command: LOOPBACK, env: {} });
    await previews.start("t2", { cwd, command: LOOPBACK, env: {} });
    expect(stopped).toEqual(["t1"]);
    const crash = `node -e "require('http').createServer((q,s)=>{s.end('ok');setTimeout(()=>process.exit(1),50)}).listen(Number(process.argv[1]),'127.0.0.1')" {port}`;
    await previews.start("t3", { cwd, command: crash, env: {} });
    await fetch(`http://127.0.0.1:${previews.port("t3")}/`).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    expect(stopped).toContain("t3");
    expect(previews.running()).not.toContain("t3");
  });
});
