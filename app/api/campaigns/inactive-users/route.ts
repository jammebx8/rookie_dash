import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchAllAuthUsers } from "@/lib/activity";
import { toISTDateKey } from "@/lib/tierHelpers";

export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns/inactive-users
 *
 * Query params:
 *   inactiveDays  – users with no activity in the last N days (default 7)
 *   maxAttempts   – upper bound on total question attempts (default 999999)
 *   tier          – filter by tier: "all" | "free" | "trial" | "paid" (default "all")
 *   limit         – max users returned (default 500)
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const inactiveDays = Math.max(1, Number(searchParams.get("inactiveDays") ?? "7"));
    const maxAttempts = Number(searchParams.get("maxAttempts") ?? "999999");
    const tierFilter = searchParams.get("tier") ?? "all";
    const limit = Math.min(5000, Number(searchParams.get("limit") ?? "500"));

    const sb = createServerSupabaseClient();
    const cutoffMs = Date.now() - inactiveDays * 24 * 60 * 60 * 1000;
    const cutoffIso = new Date(cutoffMs).toISOString();

    // Fetch all auth users + activity data in parallel
    const [authUsers, publicUsersRes, attemptsRes, activeRes, entRes] = await Promise.all([
      fetchAllAuthUsers(sb),
      sb.from("users").select("id, name, email, avatar_url, created_at").limit(50000),
      // attempts table: student_id + created_at — counts actual question solves
      sb
        .from("attempts")
        .select("student_id, created_at")
        .order("created_at", { ascending: false })
        .limit(100000),
      // analytics_events table: student_id + ts — tracks all activity including page visits
      sb
        .from("analytics_events")
        .select("student_id, ts")
        .gte("ts", new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString())
        .order("ts", { ascending: false })
        .limit(200000),
      sb
        .from("entitlements")
        .select("user_id, access_until")
        .limit(10000),
    ]);

    const publicMap = new Map<string, { name: string | null; email: string | null; avatar_url: string | null; created_at: string }>();
    (publicUsersRes.data ?? []).forEach((u) => publicMap.set(u.id, u));

    // Build last-seen + attempt count maps
    const lastSeenMap = new Map<string, string>(); // userId → ISO string
    const attemptCountMap = new Map<string, number>();

    for (const ev of attemptsRes.data ?? []) {
      if (!ev.student_id) continue;
      attemptCountMap.set(ev.student_id, (attemptCountMap.get(ev.student_id) ?? 0) + 1);
      const cur = lastSeenMap.get(ev.student_id);
      if (!cur || ev.created_at > cur) lastSeenMap.set(ev.student_id, ev.created_at);
    }
    for (const ev of activeRes.data ?? []) {
      if (!ev.student_id) continue;
      const cur = lastSeenMap.get(ev.student_id);
      if (!cur || ev.ts > cur) lastSeenMap.set(ev.student_id, ev.ts);
    }

    // Paid user set
    const nowIso = new Date().toISOString();
    const paidSet = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidSet.add(e.user_id);
    });

    const results: Array<{
      userId: string;
      name: string;
      email: string;
      avatarUrl: string;
      createdAt: string;
      lastSeen: string | null;
      inactiveDays: number;
      totalAttempts: number;
      tier: "paid" | "trial" | "free";
      signupDateIST: string;
    }> = [];

    for (const u of authUsers) {
      const p = publicMap.get(u.id);
      const meta = (u.user_metadata ?? {}) as Record<string, string>;
      const email = p?.email ?? u.email ?? "";
      if (!email || !email.includes("@")) continue;

      const name =
        p?.name ??
        meta.full_name ??
        meta.name ??
        meta.display_name ??
        email.split("@")[0] ??
        "Student";

      const lastSeen = lastSeenMap.get(u.id) ?? u.last_sign_in_at ?? null;
      const lastSeenMs = lastSeen ? new Date(lastSeen).getTime() : 0;
      const userInactiveDays = lastSeen
        ? Math.floor((Date.now() - lastSeenMs) / (24 * 60 * 60 * 1000))
        : 999;

      // Activity filter: last seen before cutoff
      if (lastSeenMs > cutoffMs) continue;

      const totalAttempts = attemptCountMap.get(u.id) ?? 0;
      if (totalAttempts > maxAttempts) continue;

      const isPaid = paidSet.has(u.id);
      const appMeta = (u.app_metadata ?? {}) as Record<string, unknown>;
      const tierRaw = (appMeta?.rookie_tier as { mode?: string } | undefined)?.mode;
      let tier: "paid" | "trial" | "free" = isPaid ? "paid" : tierRaw === "free" ? "free" : "trial";

      if (tierFilter !== "all" && tier !== tierFilter) continue;

      results.push({
        userId: u.id,
        name,
        email,
        avatarUrl: p?.avatar_url ?? meta.avatar_url ?? meta.picture ?? "",
        createdAt: u.created_at,
        lastSeen,
        inactiveDays: userInactiveDays,
        totalAttempts,
        tier,
        signupDateIST: toISTDateKey(u.created_at),
      });

      if (results.length >= limit) break;
    }

    // Sort by longest inactive first
    results.sort((a, b) => b.inactiveDays - a.inactiveDays);

    return NextResponse.json({ total: results.length, users: results });
  } catch (err) {
    console.error("[campaigns/inactive-users]", err);
    return NextResponse.json({ error: String(err), users: [] }, { status: 500 });
  }
}
