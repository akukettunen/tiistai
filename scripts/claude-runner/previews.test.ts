import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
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

  it("fails when the server never answers", async () => {
    previews = new Previews({ previewLimit: 4, portRange: [3160, 3169] }, { readyTimeoutMs: 1500 });
    await expect(previews.start("t1", { cwd, command: "sleep 30", env: {} })).rejects.toThrow(/esikatselu/i);
    expect(previews.running()).toEqual([]);
  });
});
