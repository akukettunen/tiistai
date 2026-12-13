import { redirect } from "next/navigation";
import { SomeWorkspace } from "@/components/some/some-workspace";
import { todayIso } from "@/lib/planning";
import { fetchAllRows } from "@/lib/projects";
import {
  DEFAULT_PLATFORMS,
  type SocialFile,
  type SocialPlatform,
  type SocialPost,
  type SocialResource,
  type SocialTarget,
} from "@/lib/social";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Some — Tiistai" };

export default async function SomePage() {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) redirect("/auth");
  const ownerId = authData.user.id;

  let resources: SocialResource[] = [];
  let files: SocialFile[] = [];
  let platforms: SocialPlatform[] = [];
  let posts: SocialPost[] = [];
  let targets: SocialTarget[] = [];
  let loadError: string | null = null;

  try {
    [resources, files, platforms, posts, targets] = await Promise.all([
      fetchAllRows<SocialResource>((from, to) =>
        supabase.from("social_resources").select("*").order("position").order("created_at").range(from, to),
      ),
      fetchAllRows<SocialFile>((from, to) =>
        supabase.from("social_resource_files").select("*").order("slide").order("id").range(from, to),
      ),
      fetchAllRows<SocialPlatform>((from, to) =>
        supabase.from("social_platforms").select("*").order("position").order("created_at").range(from, to),
      ),
      fetchAllRows<SocialPost>((from, to) =>
        supabase.from("social_posts").select("*").order("planned_on").order("created_at").range(from, to),
      ),
      fetchAllRows<SocialTarget>((from, to) =>
        supabase.from("social_post_targets").select("*").order("id").range(from, to),
      ),
    ]);

    // Everyone starts with the usual channels; more can be added on the page.
    if (platforms.length === 0) {
      const { data, error } = await supabase
        .from("social_platforms")
        .insert(DEFAULT_PLATFORMS.map((p, position) => ({ ...p, position, owner_id: ownerId })))
        .select("*");
      if (error) throw new Error(error.message);
      platforms = (data ?? []) as SocialPlatform[];
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Lataus epäonnistui.";
  }

  return (
    <SomeWorkspace
      ownerId={ownerId}
      initial={{ resources, files, platforms, posts, targets }}
      today={todayIso()}
      loadError={loadError}
    />
  );
}
