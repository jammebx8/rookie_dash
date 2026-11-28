/**
 * Fetches auth.users profiles for a list of UUIDs using the Admin API.
 * Requires SUPABASE_SERVICE_ROLE_KEY — never call from the browser.
 *
 * Returns a map of userId → { name, email, avatarUrl }
 * Falls back gracefully: missing fields default to empty strings.
 */

import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchAllAuthUsers } from "@/lib/activity";

export interface UserProfile {
  id:        string;
  name:      string;   // display_name → user_metadata.full_name → email prefix
  email:     string;
  avatarUrl: string;   // user_metadata.avatar_url (Google / GitHub OAuth)
}

export async function getUserProfiles(
  userIds: string[]
): Promise<Map<string, UserProfile>> {
  const profileMap = new Map<string, UserProfile>();
  if (userIds.length === 0) return profileMap;

  try {
    const sb = createServerSupabaseClient();
    const users = await fetchAllAuthUsers(sb);

    const idSet = new Set(userIds);

    for (const user of users) {
      if (!idSet.has(user.id)) continue;

      const meta      = (user.user_metadata ?? {}) as Record<string, string>;
      const name      = meta.full_name
                     ?? meta.name
                     ?? meta.display_name
                     ?? user.email?.split("@")[0]
                     ?? user.id.slice(0, 8);
      const avatarUrl = meta.avatar_url ?? meta.picture ?? "";

      profileMap.set(user.id, {
        id:        user.id,
        name,
        email:     user.email ?? "",
        avatarUrl,
      });
    }
  } catch (err) {
    console.error("[getUserProfiles] unexpected error:", err);
  }

  return profileMap;
}
