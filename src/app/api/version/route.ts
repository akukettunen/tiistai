import { APP_VERSION } from "@/lib/app-version";

export const dynamic = "force-dynamic";

/** The build this server runs; open pages compare it with their own. */
export function GET() {
  return Response.json({ version: APP_VERSION }, { headers: { "Cache-Control": "no-store" } });
}
