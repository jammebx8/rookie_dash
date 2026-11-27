import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import {
  computeTodaySolvedData,
  fetchPaginatedSince,
  fetchUnifiedActiveEvents,
} from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayISO = todayStart.toISOString();

    const sevenDaysAgo = new Date(Date.now() - 6 * 86400000);
    sevenDaysAgo.setHours(0, 0, 0, 0);
    const sevenDaysISO = sevenDaysAgo.toISOString();

    // ── Run Supabase table queries in parallel ────────────────────────────────
    const [
      todaySolved,
      weeklyUnified,
      allAttemptsRes,
      allActivityRes,
      ordersRes,
      entitlementsRes,
      streakStatsRes,
      recentSessionsRes,
    ] = await Promise.all([
      computeTodaySolvedData(sb, todayISO),
      fetchUnifiedActiveEvents(sb, sevenDaysISO),

      fetchPaginatedSince<{
        id: number;
        student_id: string;
        created_at: string;
        correct: boolean;
        time_taken_sec: number;
      }>(sb, "attempts", "id, student_id, created_at, correct, time_taken_sec", "created_at", undefined, 50000),

      fetchPaginatedSince<{ user_id: string | null; answered_at: string }>(
        sb,
        "user_activity",
        "user_id, answered_at",
        "answered_at",
        undefined,
        50000
      ),

      sb
        .from("orders")
        .select("id, user_id, plan_id, status, created_at, amount")
        .order("created_at", { ascending: false })
        .limit(10000),

      sb
        .from("entitlements")
        .select("user_id, access_until")
        .limit(5000),

      sb.from("user_streaks").select("current_streak, longest_streak"),

      sb
        .from("user_recent_session")
        .select("user_id, chapter_title, subject_name, updated_at")
        .order("updated_at", { ascending: false })
        .limit(20),
    ]);

    const allAttempts = allAttemptsRes.data;
    const allActRows = allActivityRes.data;

    // ── Per-query error surface ───────────────────────────────────────────────
    const queryErrors: Record<string, string> = {
      ...todaySolved.errors,
      ...weeklyUnified.errors,
    };
    if (allAttemptsRes.error)    queryErrors.allAttempts    = allAttemptsRes.error;
    if (allActivityRes.error)    queryErrors.allActivity    = allActivityRes.error;
    if (streakStatsRes.error)    queryErrors.streakStats    = streakStatsRes.error.message;
    if (recentSessionsRes.error) queryErrors.recentSessions = recentSessionsRes.error.message;
    if (ordersRes.error)         queryErrors.orders         = ordersRes.error.message;

    const orderRows    = ordersRes.data         ?? [];
    const entRows      = entitlementsRes.data   ?? [];
    const streakRows   = streakStatsRes.data    ?? [];
    const recentRows   = recentSessionsRes.data ?? [];

    // ── Paid users set ────────────────────────────────────────────────────────
    const nowIso = new Date().toISOString();
    const paidUserIds = new Set<string>();
    entRows.forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
    });
    orderRows.forEach((o) => {
      if (o.status === "paid") paidUserIds.add(o.user_id as string);
    });

    // ── 1. Active students today (union across ALL platform features) ─────────
    const todayStr = new Date().toISOString().slice(0, 10);
    const activeStudentIds = new Set<string>(todaySolved.activeStudentIdsToday);
    for (const ev of weeklyUnified.events) {
      if (ev.day === todayStr || ev.ts >= todayISO) {
        activeStudentIds.add(ev.uid);
      }
    }
    const activeStudentsToday = activeStudentIds.size;

    // ── 2. Total questions solved today & breakdowns ──────────────────────────
    const {
      totalQuestionsToday,
      featureBreakdown,
      topChapters,
      avgTimeSec,
      accuracyRate,
    } = todaySolved;

    // ── 3. 7-day sparkline (unified across all features) ──────────────────────
    const dayBuckets: Record<string, Set<string>> = {};
    for (const ev of weeklyUnified.events) {
      if (!dayBuckets[ev.day]) dayBuckets[ev.day] = new Set();
      dayBuckets[ev.day].add(ev.uid);
    }

    const weeklyActivity = Array.from({ length: 7 }, (_, i) => {
      const d   = new Date(Date.now() - (6 - i) * 86400000);
      const key = d.toISOString().slice(0, 10);
      return {
        date:  key,
        label: d.toLocaleDateString("en-IN", { weekday: "short" }),
        users: dayBuckets[key]?.size ?? 0,
      };
    });

    // ── 4. Retention (yesterday -> today) ─────────────────────────────────────
    const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const todaySet = dayBuckets[todayStr] ?? new Set();
    const yesterdaySet = dayBuckets[yesterdayStr] ?? new Set();
    const retainedCount = [...yesterdaySet].filter((uid) => todaySet.has(uid)).length;
    const retention =
      yesterdaySet.size > 0
        ? Math.round((retainedCount / yesterdaySet.size) * 100)
        : 0;

    // ── 5. Streak stats ───────────────────────────────────────────────────────
    const avgStreak =
      streakRows.length > 0
        ? Math.round(
            streakRows.reduce((s, r) => s + ((r.current_streak as number) ?? 0), 0) /
              streakRows.length
          )
        : 0;
    const maxStreak =
      streakRows.length > 0
        ? Math.max(...streakRows.map((r) => (r.longest_streak as number) ?? 0))
        : 0;

    // ── 6. Multiple Checkout Openers Analysis ─────────────────────────────────
    const userOrderMap = new Map<string, {
      count: number;
      paid: boolean;
      plans: Set<string>;
      lastCheckoutAt: string;
      firstCheckoutAt: string;
    }>();

    orderRows.forEach((o) => {
      const uid = o.user_id as string;
      if (!uid) return;
      const createdAt = o.created_at as string;
      const isPaid = o.status === "paid";
      const plan = (o.plan_id as string) ?? "rookie_pass_yearly";

      if (!userOrderMap.has(uid)) {
        userOrderMap.set(uid, {
          count: 0,
          paid: false,
          plans: new Set(),
          lastCheckoutAt: createdAt,
          firstCheckoutAt: createdAt,
        });
      }
      const uData = userOrderMap.get(uid)!;
      uData.count++;
      if (isPaid) uData.paid = true;
      uData.plans.add(plan);
      if (createdAt > uData.lastCheckoutAt) uData.lastCheckoutAt = createdAt;
      if (createdAt < uData.firstCheckoutAt) uData.firstCheckoutAt = createdAt;
    });

    const totalCheckoutOpeners = userOrderMap.size;
    const multiCheckoutEntries = [...userOrderMap.entries()].filter(([_, v]) => v.count > 1);
    multiCheckoutEntries.sort((a, b) => b[1].lastCheckoutAt.localeCompare(a[1].lastCheckoutAt));

    const multiCheckoutConverted = multiCheckoutEntries.filter(([uid, v]) => v.paid || paidUserIds.has(uid)).length;
    const multiCheckoutAbandoned = multiCheckoutEntries.length - multiCheckoutConverted;

    // ── 7. Daily Limit Exceeded Analysis (> 3 questions/day) ──────────────────
    const userDayActivity = new Map<string, Map<string, number>>();

    allAttempts.forEach((a) => {
      const uid = a.student_id;
      if (!uid) return;
      const day = a.created_at.slice(0, 10);
      if (!userDayActivity.has(uid)) userDayActivity.set(uid, new Map());
      const dayMap = userDayActivity.get(uid)!;
      dayMap.set(day, (dayMap.get(day) ?? 0) + 1);
    });

    allActRows.forEach((r) => {
      const uid = r.user_id as string;
      if (!uid || !r.answered_at) return;
      const day = (r.answered_at as string).slice(0, 10);
      if (!userDayActivity.has(uid)) userDayActivity.set(uid, new Map());
      const dayMap = userDayActivity.get(uid)!;
      if (!dayMap.has(day)) {
        dayMap.set(day, 1);
      }
    });

    interface ExceededUserEntry {
      userId: string;
      maxInSingleDay: number;
      totalAnswered: number;
      daysExceededCount: number;
      lastExceededDate: string;
      isPaid: boolean;
    }

    const exceededUsersList: ExceededUserEntry[] = [];
    const keptSolvingBuckets = {
      q4to5: 0,
      q6to10: 0,
      q11to20: 0,
      q21plus: 0,
    };

    userDayActivity.forEach((days, uid) => {
      let maxCount = 0;
      let totalCount = 0;
      let daysExceeded = 0;
      let lastDate = "";

      days.forEach((count, day) => {
        totalCount += count;
        if (count > maxCount) maxCount = count;
        if (count > 3) {
          daysExceeded++;
          if (!lastDate || day > lastDate) lastDate = day;
        }
      });

      if (daysExceeded > 0) {
        exceededUsersList.push({
          userId: uid,
          maxInSingleDay: maxCount,
          totalAnswered: totalCount,
          daysExceededCount: daysExceeded,
          lastExceededDate: lastDate,
          isPaid: paidUserIds.has(uid),
        });

        if (maxCount <= 5) keptSolvingBuckets.q4to5++;
        else if (maxCount <= 10) keptSolvingBuckets.q6to10++;
        else if (maxCount <= 20) keptSolvingBuckets.q11to20++;
        else keptSolvingBuckets.q21plus++;
      }
    });

    exceededUsersList.sort((a, b) => b.lastExceededDate.localeCompare(a.lastExceededDate) || b.maxInSingleDay - a.maxInSingleDay);

    // ── Fetch profiles ────────────────────────────────────────────────────────
    const recentUserIds = recentRows.map((r) => r.user_id as string).filter(Boolean);
    const multiCheckoutUids = multiCheckoutEntries.slice(0, 50).map(([uid]) => uid);
    const exceededUids = exceededUsersList.slice(0, 50).map((u) => u.userId);

    const allProfileUids = [...new Set([...recentUserIds, ...multiCheckoutUids, ...exceededUids])];
    const profileMap = await getUserProfiles(allProfileUids);

    // ── 8. Recent users — enriched with auth profile ──────────────────────────
    const recentUsers = recentRows.map((r) => {
      const uid     = r.user_id as string;
      const profile = profileMap.get(uid);
      return {
        userId:    uid,
        name:      profile?.name      ?? uid.slice(0, 8),
        email:     profile?.email     ?? "",
        avatarUrl: profile?.avatarUrl ?? "",
        chapter:   r.chapter_title as string,
        subject:   (r.subject_name as string) ?? "—",
        lastSeen:  r.updated_at as string,
      };
    });

    const multipleCheckoutUsers = {
      totalOpeners: totalCheckoutOpeners,
      multiOpenersCount: multiCheckoutEntries.length,
      multiOpenersRate: totalCheckoutOpeners > 0 ? Math.round((multiCheckoutEntries.length / totalCheckoutOpeners) * 100) : 0,
      convertedCount: multiCheckoutConverted,
      abandonedCount: multiCheckoutAbandoned,
      users: multiCheckoutEntries.slice(0, 40).map(([uid, v]) => {
        const p = profileMap.get(uid);
        const isPaid = v.paid || paidUserIds.has(uid);
        return {
          userId: uid,
          name: p?.name ?? uid.slice(0, 8),
          email: p?.email ?? "",
          avatarUrl: p?.avatarUrl ?? "",
          checkoutCount: v.count,
          isPaid,
          status: isPaid ? ("paid" as const) : ("abandoned" as const),
          planId: [...v.plans].join(", ") || "rookie_pass_yearly",
          lastCheckoutAt: v.lastCheckoutAt,
          firstCheckoutAt: v.firstCheckoutAt,
        };
      }),
    };

    const limitExceededUsers = {
      totalSolvers: userDayActivity.size,
      exceededCount: exceededUsersList.length,
      exceededRate: userDayActivity.size > 0 ? Math.round((exceededUsersList.length / userDayActivity.size) * 100) : 0,
      keptSolvingBuckets,
      users: exceededUsersList.slice(0, 40).map((u) => {
        const p = profileMap.get(u.userId);
        return {
          ...u,
          name: p?.name ?? u.userId.slice(0, 8),
          email: p?.email ?? "",
          avatarUrl: p?.avatarUrl ?? "",
        };
      }),
    };

    return Response.json({
      activeStudentsToday,
      totalQuestionsToday,
      featureBreakdown,
      avgTimeSec,
      accuracyRate,
      retention,
      avgStreak,
      maxStreak,
      topChapters,
      weeklyActivity,
      recentUsers,
      multipleCheckoutUsers,
      limitExceededUsers,
      _debug: {
        attemptsTotal:       allAttempts.length,
        ...todaySolved.counts,
        errors:              queryErrors,
      },
    });
  } catch (err) {
    console.error("[metrics]", err);
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
