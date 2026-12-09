import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import {
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
} from "@/lib/activity";
import { BASE_PASS_PRICE, resolveDashUserTier, toISTDateKey } from "@/lib/tierHelpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const [
      authUsers,
      publicUsersRes,
      snapshot,
      entRes,
      ordRes,
    ] = await Promise.all([
      fetchAllAuthUsers(sb),
      fetchPaginatedSince<{
        id: string;
        name: string | null;
        email: string | null;
        cl: string | null;
        exam: string | null;
        avatar_url: string | null;
        rookieCoinsEarned: number | null;
        created_at: string;
        phone: string | null;
      }>(
        sb,
        "users",
        "id, name, email, cl, exam, avatar_url, rookieCoinsEarned, created_at, phone",
        "created_at",
        undefined,
        50000
      ),
      fetchPlatformActivitySnapshot(sb, {
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb.from("entitlements").select("user_id, plan_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status, plan_id").limit(10000),
    ]);

    const publicUsers = publicUsersRes.data;
    const entitlements = entRes.data ?? [];
    const orders = ordRes.data ?? [];

    const nowIso = new Date().toISOString();
    const paidUserMap = new Map<string, string>();
    entitlements.forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserMap.set(e.user_id as string, e.plan_id as string);
    });
    orders.forEach((o) => {
      if (o.status === "paid") paidUserMap.set(o.user_id as string, (o.plan_id as string) ?? "rookie_pass_yearly");
    });

    const publicUserMap = new Map<string, (typeof publicUsers)[0]>();
    publicUsers.forEach((p) => publicUserMap.set(p.id, p));

    const attemptsCountMap = new Map<string, number>();
    const userAttemptDaysIST = new Map<string, Set<string>>();
    const lastActivityMap = new Map<string, string>();
    const activeUserSet = new Set<string>();

    const bumpLastSeen = (uid: string, ts?: string | null) => {
      if (!uid || !ts) return;
      activeUserSet.add(uid);
      if (!lastActivityMap.has(uid) || ts > lastActivityMap.get(uid)!) {
        lastActivityMap.set(uid, ts);
      }
    };

    for (const ev of snapshot.activeEvents) {
      bumpLastSeen(ev.uid, ev.ts);
    }

    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId) continue;
      attemptsCountMap.set(ev.userId, (attemptsCountMap.get(ev.userId) ?? 0) + 1);
      if (ev.ts) {
        if (!userAttemptDaysIST.has(ev.userId)) userAttemptDaysIST.set(ev.userId, new Set());
        userAttemptDaysIST.get(ev.userId)!.add(toISTDateKey(ev.ts));
      }
      bumpLastSeen(ev.userId, ev.ts);
    }

    const nowTime = Date.now();
    const ONE_DAY_MS = 24 * 3600 * 1000;

    const users = authUsers.map((u) => {
      const p = publicUserMap.get(u.id);
      const meta = (u.user_metadata ?? {}) as Record<string, string>;
      const appMeta = (u.app_metadata ?? {}) as Record<string, unknown>;
      const name = p?.name ?? meta.full_name ?? meta.name ?? meta.display_name ?? u.email?.split("@")[0] ?? u.id.slice(0, 8);
      const email = p?.email ?? u.email ?? "";
      const avatarUrl = p?.avatar_url ?? meta.avatar_url ?? meta.picture ?? "";
      const totalAttempts = attemptsCountMap.get(u.id) ?? 0;
      const isActive = activeUserSet.has(u.id) || totalAttempts > 0;
      const lastSeen = lastActivityMap.get(u.id) ?? u.last_sign_in_at ?? u.created_at;
      const isPaid = paidUserMap.has(u.id);
      const signupAgeMs = nowTime - new Date(u.created_at).getTime();
      const attemptDays = [...(userAttemptDaysIST.get(u.id) ?? [])];
      const tierResolved = resolveDashUserTier(isPaid, appMeta, attemptDays);

      // Standard annual price is ₹299
      let currentPrice = BASE_PASS_PRICE;
      let saleType: "custom" | "welcome" | "none" = "none";
      let saleExpiresAt: string | null = null;
      let saleRemainingMs = 0;
      let saleHoursLeft = 0;

      const customSale = appMeta.custom_sale as Record<string, unknown> | undefined;
      if (
        customSale &&
        customSale.is_active !== false &&
        new Date(String(customSale.expires_at)).getTime() > nowTime &&
        Number(customSale.custom_price_paise) > 0
      ) {
        currentPrice = Math.round(Number(customSale.custom_price_paise) / 100);
        saleType = "custom";
        saleExpiresAt = String(customSale.expires_at);
        saleRemainingMs = Math.max(0, new Date(saleExpiresAt).getTime() - nowTime);
        saleHoursLeft = Number((saleRemainingMs / (3600 * 1000)).toFixed(1));
      }

      const rawPhone = p?.phone ?? meta.phone ?? u.phone ?? "";
      const phone = typeof rawPhone === "string" ? rawPhone.trim() : "";

      return {
        userId: u.id,
        name,
        email,
        phone,
        avatarUrl,
        class: p?.cl ?? "—",
        exam: p?.exam ?? "—",
        rookieCoins: p?.rookieCoinsEarned ?? 0,
        createdAt: u.created_at,
        totalAttempts,
        isActive,
        lastSeen,
        isPaid,
        tier: tierResolved.tier,
        activeDaysUsed: tierResolved.activeDaysUsed,
        activeDaysLeft: tierResolved.activeDaysLeft,
        maxTrialDays: tierResolved.maxTrialDays,
        trialStartedAt: tierResolved.trialStartedAt,
        planId: paidUserMap.get(u.id) ?? "free",
        isNew: signupAgeMs < ONE_DAY_MS,
        currentPrice,
        saleType,
        saleExpiresAt,
        saleRemainingMs,
        saleHoursLeft,
      };
    });

    // Sort by most recently active first
    users.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));

    return NextResponse.json({
      totalUsers: users.length,
      users,
    });
  } catch (err) {
    console.error("[all-users]", err);
    return NextResponse.json({ error: String(err), users: [] }, { status: 500 });
  }
}
