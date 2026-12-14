import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { safeNextPath } from "@/lib/claude";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Signs the developer into a local Claude preview without a login form.
 * Exists only in a development build, only on localhost, and only when the
 * runner started this preview with PREVIEW_SIGN_IN_EMAIL; anywhere else 404.
 */
export async function GET(request: NextRequest) {
  const email = process.env.PREVIEW_SIGN_IN_EMAIL;
  const host = request.nextUrl.hostname;
  const local = host === "localhost" || host === "127.0.0.1";
  if (process.env.NODE_ENV !== "development" || !email || !local) {
    return new Response("Not found", { status: 404 });
  }
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));

  const { data, error } = await createAdminClient().auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.hashed_token) redirect("/auth?virhe=esikatselu");

  const supabase = await createClient();
  const verified = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: data.properties.hashed_token });
  if (verified.error) redirect("/auth?virhe=esikatselu");

  redirect(next);
}
