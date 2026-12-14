import { redirect } from "next/navigation";
import { ClaudeReview } from "@/components/claude-review";
import { createClient } from "@/lib/supabase/server";

/** Everything Claude is waiting on the user for, across projects. */
export default async function ClaudePage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/auth");
  return <ClaudeReview />;
}
