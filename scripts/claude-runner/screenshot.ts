/**
 * The screenshot command Claude runs while building:
 *   tsx screenshot.ts <path-in-app> <name> [--full]
 * The runner sets TIISTAI_PREVIEW (http://localhost:<port>), TIISTAI_SHOTS
 * (<worktree>/.claude-shots) and TIISTAI_PREVIEW_SIGN_IN=1 when the preview
 * signs in through /dev/preview-login. Prints the saved file's path.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

async function main() {
  const [path = "/", rawName = "shot", ...flags] = process.argv.slice(2);
  const base = process.env.TIISTAI_PREVIEW;
  if (!base) throw new Error("Esikatselu ei ole käynnissä (TIISTAI_PREVIEW puuttuu).");
  const page = path.startsWith("/") ? path : `/${path}`;
  const name = rawName.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60) || "shot";
  const dir = process.env.TIISTAI_SHOTS || join(process.cwd(), ".claude-shots");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${name}.png`);

  const url =
    process.env.TIISTAI_PREVIEW_SIGN_IN === "1"
      ? `${base}/dev/preview-login?next=${encodeURIComponent(page)}`
      : `${base}${page}`;

  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await tab.goto(url, { waitUntil: "load", timeout: 90_000 });
    await tab.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await tab.screenshot({ path: out, fullPage: flags.includes("--full") });
  } finally {
    await browser.close();
  }
  console.log(out);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
