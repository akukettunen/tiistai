import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const tsx = resolve(__dirname, "../../node_modules/.bin/tsx");
const script = resolve(__dirname, "screenshot.ts");

describe("screenshot CLI", () => {
  let server: Server;
  let port = 0;
  const seen: string[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req.url ?? "");
      res.setHeader("content-type", "text/html");
      res.end("<h1>Hei</h1>");
    });
    await new Promise<void>((r) => server.listen(0, r));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => server.close());

  it("saves a png into the shots folder and prints its path", async () => {
    const shots = mkdtempSync(join(tmpdir(), "shots-"));
    const { stdout } = await run(tsx, [script, "/projects", "kortti"], {
      env: { ...process.env, TIISTAI_PREVIEW: `http://localhost:${port}`, TIISTAI_SHOTS: shots, TIISTAI_PREVIEW_SIGN_IN: "1" },
    });
    expect(stdout.trim()).toBe(join(shots, "kortti.png"));
    expect(existsSync(join(shots, "kortti.png"))).toBe(true);
    expect(seen).toContain("/dev/preview-login?next=%2Fprojects");
  }, 60_000);

  it("refuses without a preview", async () => {
    await expect(run(tsx, [script, "/", "x"], { env: { ...process.env, TIISTAI_PREVIEW: "" } })).rejects.toThrow();
  }, 30_000);
});
