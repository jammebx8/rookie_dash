import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchPaginatedSince, isActiveFeatureEvent } from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const [
      authList,
      publicUsersRes,
      attRes,
      activityRes,
      testAttemptsRes,
      testAnswersRes,
      analyticsRes,
      sessionsRes,
      entRes,
      ordRes,
    ] = await Promise.all([
      sb.auth.admin.listUsers({ perPage: 1000 }),
      sb.from("users").select("id, name, email, cl, exam, avatar_url, rookieCoinsEarned, created_at, phone").limit(1000),
      fetchPaginatedSince<{ student_id: string | null; created_at: string }>(
        sb,
        "attempts",
        "student_id, created_at",
        "created_at",
        undefined,
        50000
      ),
      fetchPaginatedSince<{ user_id: string | null; answered_at: string }>(
        sb,
        "user_activity",
        "user_id, answered_at",
        "answered_at",
        undefined,
        50000
      ),
      fetchPaginatedSince<{ id: string; user_id: string | null; created_at: string; started_at: string | null; submitted_at: string | null }>(
        sb,
        "test_attempts",
        "id, user_id, created_at, started_at, submitted_at",
        "created_at",
        undefined,
        10000
      ),
      fetchPaginatedSince<{ attempt_id: string; q_status: string; updated_at: string }>(
        sb,
        "test_answers",
        "attempt_id, q_status, updated_at",
        "updated_at",
        undefined,
        50000
      ),
      fetchPaginatedSince<{ student_id: string | null; event_name: string; feature: string | null; ts: string }>(
        sb,
        "analytics_events",
        "student_id, event_name, feature, ts",
        "ts",
        undefined,
        50000
      ),
      sb.from("user_recent_session").select("user_id, updated_at").limit(5000),
      sb.from("entitlements").select("user_id, plan_id, access_until"),
      sb.from("orders").select("user_id, status, plan_id"),
    ]);

    const authUsers = authList.data?.users ?? [];
    const publicUsers = publicUsersRes.data ?? [];
    const attempts = attRes.data;
    const activities = activityRes.data;
    const testAttempts = testAttemptsRes.data;
    const testAnswers = testAnswersRes.data;
    const analytics = analyticsRes.data;
    const sessions = sessionsRes.data ?? [];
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

    const publicUserMap = new Map<string, typeof publicUsers[0]>();
    publicUsers.forEach((p) => publicUserMap.set(p.id, p));

    const attemptsCountMap = new Map<string, number>();
    const lastActivityMap = new Map<string, string>();
    const activeUserSet = new Set<string>();

    const bumpLastSeen = (uid: string, ts?: string | null) => {
      if (!uid || !ts) return;
      activeUserSet.add(uid);
      if (!lastActivityMap.has(uid) || ts > lastActivityMap.get(uid)!) {
        lastActivityMap.set(uid, ts);
      }
    };

    attempts.forEach((a) => {
      if (!a.student_id) return;
      attemptsCountMap.set(a.student_id, (attemptsCountMap.get(a.student_id) ?? 0) + 1);
      bumpLastSeen(a.student_id, a.created_at);
    });

    activities.forEach((a) => {
      if (!a.user_id) return;
      bumpLastSeen(a.user_id, a.answered_at);
    });

    sessions.forEach((s) => {
      if (s.user_id) bumpLastSeen(s.user_id as string, s.updated_at as string);
    });

    const attemptOwnerMap = new Map<string, string>();
    testAttempts.forEach((t) => {
      if (!t.user_id) return;
      attemptOwnerMap.set(t.id, t.user_id);
      bumpLastSeen(t.user_id, t.submitted_at || t.started_at || t.created_at);
    });

    testAnswers.forEach((ta) => {
      if (ta.q_status !== "answered" && ta.q_status !== "marked_answered") return;
      const uid = attemptOwnerMap.get(ta.attempt_id);
      if (!uid) return;
      attemptsCountMap.set(uid, (attemptsCountMap.get(uid) ?? 0) + 1);
      bumpLastSeen(uid, ta.updated_at);
    });

    analytics.forEach((ae) => {
      if (!ae.student_id || !isActiveFeatureEvent(ae.event_name)) return;
      bumpLastSeen(ae.student_id, ae.ts);
      if (
        ae.event_name === "compete_question_answered" ||
        (ae.feature === "compete" && ae.event_name === "question_answered") ||
        (ae.feature === "similar" && ae.event_name === "question_answered")
      ) {
        attemptsCountMap.set(ae.student_id, (attemptsCountMap.get(ae.student_id) ?? 0) + 1);
      }
    });

    const nowTime = Date.now();
    const ONE_DAY_MS = 24 * 3600 * 1000;

    const users = authUsers.map((u) => {
      const p = publicUserMap.get(u.id);
      const meta = (u.user_metadata ?? {}) as Record<string, string>;
      const appMeta = (u.app_metadata ?? {}) as Record<string, any>;
      const name = p?.name ?? meta.full_name ?? meta.name ?? meta.display_name ?? u.email?.split("@")[0] ?? u.id.slice(0, 8);
      const email = p?.email ?? u.email ?? "";
      const avatarUrl = p?.avatar_url ?? meta.avatar_url ?? meta.picture ?? "";
      const totalAttempts = attemptsCountMap.get(u.id) ?? 0;
      const isActive = activeUserSet.has(u.id) || totalAttempts > 0;
      const lastSeen = lastActivityMap.get(u.id) ?? u.last_sign_in_at ?? u.created_at;
      const isPaid = paidUserMap.has(u.id);
      const signupAgeMs = nowTime - new Date(u.created_at).getTime();

      // Standard annual price is ₹399 unless a custom sale is active
      let currentPrice = 399;
      let saleType: "custom" | "welcome" | "none" = "none";
      let saleExpiresAt: string | null = null;
      let saleRemainingMs = 0;
      let saleHoursLeft = 0;

      const customSale = appMeta.custom_sale;
      if (
        customSale &&
        customSale.is_active !== false &&
        new Date(customSale.expires_at).getTime() > nowTime &&
        Number(customSale.custom_price_paise) > 0
      ) {
        currentPrice = Math.round(Number(customSale.custom_price_paise) / 100);
        saleType = "custom";
        saleExpiresAt = customSale.expires_at;
        saleRemainingMs = Math.max(0, new Date(customSale.expires_at).getTime() - nowTime);
        saleHoursLeft = Number((saleRemainingMs / (3600 * 1000)).toFixed(1));
      }

      const rawPhone = (p as any)?.phone ?? meta.phone ?? (u as any).phone ?? "";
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
