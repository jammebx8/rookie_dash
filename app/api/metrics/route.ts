import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import {
  computeTodaySolvedData,
  FEATURE_META,
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
} from "@/lib/activity";
import { computeBuddyUsage } from "@/lib/buddyUsage";
import { resolveDashUserTier, toISTDateKey } from "@/lib/tierHelpers";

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
    const sevenDaysStr = sevenDaysISO.slice(0, 10);

    // ── Run Supabase table queries in parallel ────────────────────────────────
    const [
      todaySolved,
      allSnapshot,
      ordersRes,
      entitlementsRes,
      streakStatsRes,
      buddyUsage,
      authUsers,
      pwaSubsRes,
    ] = await Promise.all([
      computeTodaySolvedData(sb, todayISO),
      fetchPlatformActivitySnapshot(sb, {
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),

      sb
        .from("orders")
        .select("id, user_id, plan_id, status, created_at, amount")
        .order("created_at", { ascending: false })
        .limit(10000),

      sb
        .from("entitlements")
        .select("user_id, access_until")
        .limit(10000),

      sb.from("user_streaks").select("current_streak, longest_streak"),
      computeBuddyUsage(sb),
      fetchAllAuthUsers(sb),
      fetchPaginatedSince<{
        user_id: string;
        active: boolean;
        is_standalone: boolean;
        created_at: string;
      }>(
        sb,
        "pwa_push_subscriptions",
        "user_id, active, is_standalone, created_at",
        "updated_at",
        undefined,
        50000
      ),
    ]);

    // ── Per-query error surface ───────────────────────────────────────────────
    const queryErrors: Record<string, string> = {
      ...todaySolved.errors,
      ...allSnapshot.errors,
    };
    if (streakStatsRes.error) queryErrors.streakStats = streakStatsRes.error.message;
    if (ordersRes.error)      queryErrors.orders      = ordersRes.error.message;

    const orderRows  = ordersRes.data        ?? [];
    const entRows    = entitlementsRes.data  ?? [];
    const streakRows = streakStatsRes.data   ?? [];

    const todayISTKey = toISTDateKey();
    const pwaSubRows = pwaSubsRes.error ? [] : (pwaSubsRes.data ?? []);
    const activeReminderUsers = new Set<string>();
    const standaloneReminderUsers = new Set<string>();
    const browserReminderUsers = new Set<string>();
    const enabledTodayUsers = new Set<string>();
    let activeReminderDevices = 0;

    for (const s of pwaSubRows) {
      if (!s.active || !s.user_id) continue;
      activeReminderDevices++;
      activeReminderUsers.add(s.user_id);
      if (s.is_standalone) standaloneReminderUsers.add(s.user_id);
      else browserReminderUsers.add(s.user_id);
      if (s.created_at && toISTDateKey(s.created_at) === todayISTKey) {
        enabledTodayUsers.add(s.user_id);
      }
    }

    const pwaReminders = {
      usersOn: activeReminderUsers.size,
      standaloneUsersOn: standaloneReminderUsers.size,
      browserUsersOn: browserReminderUsers.size,
      activeDevices: activeReminderDevices,
      enabledToday: enabledTodayUsers.size,
    };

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
    for (const ev of allSnapshot.activeEvents) {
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
    for (const ev of allSnapshot.activeEvents) {
      if (ev.day >= sevenDaysStr || ev.ts >= sevenDaysISO) {
        if (!dayBuckets[ev.day]) dayBuckets[ev.day] = new Set();
        dayBuckets[ev.day].add(ev.uid);
      }
    }
    for (const ev of allSnapshot.solvedEvents) {
      if (!ev.userId || !ev.ts) continue;
      const day = ev.ts.slice(0, 10);
      if (day >= sevenDaysStr || ev.ts >= sevenDaysISO) {
        if (!dayBuckets[day]) dayBuckets[day] = new Set();
        dayBuckets[day].add(ev.userId);
      }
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

    // ── 7. Freemium Tier Breakdown, Trial Active-Days Left & Weak Topic Solving ──
    const userAttemptDaysIST = new Map<string, Set<string>>();
    const userTotalSolved = new Map<string, number>();
    let weakTopicQuestionsTotal = 0;
    let weakTopicCorrectKnown = 0;
    let weakTopicCorrectTrue = 0;
    const weakTopicUserIds = new Set<string>();

    for (const ev of allSnapshot.solvedEvents) {
      const uid = ev.userId;
      const ts = ev.ts;
      if (ev.feature === "insights") {
        weakTopicQuestionsTotal++;
        if (uid) weakTopicUserIds.add(uid);
        if (ev.isCorrect !== null) {
          weakTopicCorrectKnown++;
          if (ev.isCorrect) weakTopicCorrectTrue++;
        }
      }
      if (!uid || !ts) continue;
      const dayIST = toISTDateKey(ts);
      if (!userAttemptDaysIST.has(uid)) userAttemptDaysIST.set(uid, new Set());
      userAttemptDaysIST.get(uid)!.add(dayIST);
      userTotalSolved.set(uid, (userTotalSolved.get(uid) ?? 0) + 1);
    }

    const userAllActiveDays = new Map<string, Set<string>>();
    for (const ev of allSnapshot.activeEvents) {
      if (!userAllActiveDays.has(ev.uid)) userAllActiveDays.set(ev.uid, new Set());
      userAllActiveDays.get(ev.uid)!.add(ev.day);
    }

    const activeDaysLeftBuckets = { d5: 0, d4: 0, d3: 0, d2: 0, d1: 0, d0: 0 };
    const tierStats = {
      paid:  { users: 0, activeToday: 0, totalQuestions: 0, retainedUsers: 0 },
      trial: { users: 0, activeToday: 0, totalQuestions: 0, retainedUsers: 0 },
      free:  { users: 0, activeToday: 0, totalQuestions: 0, retainedUsers: 0 },
    };

    for (const u of authUsers) {
      const isPaid = paidUserIds.has(u.id);
      const attemptDays = [...(userAttemptDaysIST.get(u.id) ?? [])];
      const resolved = resolveDashUserTier(isPaid, u.app_metadata, attemptDays);
      const bucket = tierStats[resolved.tier];
      bucket.users++;
      if (activeStudentIds.has(u.id)) bucket.activeToday++;
      bucket.totalQuestions += userTotalSolved.get(u.id) ?? 0;
      if ((userAllActiveDays.get(u.id)?.size ?? 0) >= 2 || attemptDays.length >= 2) {
        bucket.retainedUsers++;
      }

      if (resolved.tier === "trial") {
        if (resolved.activeDaysLeft >= 5) activeDaysLeftBuckets.d5++;
        else if (resolved.activeDaysLeft === 4) activeDaysLeftBuckets.d4++;
        else if (resolved.activeDaysLeft === 3) activeDaysLeftBuckets.d3++;
        else if (resolved.activeDaysLeft === 2) activeDaysLeftBuckets.d2++;
        else if (resolved.activeDaysLeft === 1) activeDaysLeftBuckets.d1++;
        else activeDaysLeftBuckets.d0++;
      }
    }

    const formatTierRow = (key: "paid" | "trial" | "free") => {
      const st = tierStats[key];
      return {
        tier: key,
        users: st.users,
        activeToday: st.activeToday,
        totalQuestions: st.totalQuestions,
        avgQuestionsPerUser: st.users > 0 ? Math.round((st.totalQuestions / st.users) * 10) / 10 : 0,
        retentionRate: st.users > 0 ? Math.round((st.retainedUsers / st.users) * 100) : 0,
      };
    };

    const tierSummary = {
      totalUsers: authUsers.length,
      paidUsers: tierStats.paid.users,
      trialUsers: tierStats.trial.users,
      freeUsers: tierStats.free.users,
      activeDaysLeftBuckets,
      engagementByTier: [
        formatTierRow("paid"),
        formatTierRow("trial"),
        formatTierRow("free"),
      ],
      weakTopicSummary: {
        questionsAnswered: weakTopicQuestionsTotal,
        uniqueUsers: weakTopicUserIds.size,
        accuracyRate: weakTopicCorrectKnown > 0 ? Math.round((weakTopicCorrectTrue / weakTopicCorrectKnown) * 100) : 0,
      },
    };

    // ── 8. Recently Active Students across ALL 7 features ─────────────────────
    const latestByUser = new Map<string, { chapter: string; subject: string; lastSeen: string }>();
    const considerRecent = (uid: string | null | undefined, ts: string | null | undefined, subject: string, chapter: string) => {
      if (!uid || !ts) return;
      const existing = latestByUser.get(uid);
      if (!existing || ts > existing.lastSeen) {
        latestByUser.set(uid, { subject, chapter, lastSeen: ts });
      }
    };

    for (const s of allSnapshot.recentSessions) {
      considerRecent(
        s.user_id,
        s.updated_at,
        s.subject_name ?? "Question Viewer",
        s.chapter_title ?? "Practice"
      );
    }
    for (const ev of allSnapshot.solvedEvents) {
      const featLabel = FEATURE_META[ev.feature]?.label ?? ev.feature;
      considerRecent(
        ev.userId,
        ev.ts,
        ev.subject ?? featLabel,
        ev.chapter ?? featLabel
      );
    }
    for (const t of allSnapshot.testAttempts) {
      const ts = t.submitted_at || t.started_at || t.created_at;
      const isPyq = Boolean(t.config?.isPyq);
      considerRecent(
        t.user_id,
        ts,
        isPyq ? "Mock Tests (PYQ)" : "Custom Tests",
        t.title ?? (isPyq ? "Mock Test" : "Custom Test")
      );
    }

    const topRecentEntries = [...latestByUser.entries()]
      .sort((a, b) => b[1].lastSeen.localeCompare(a[1].lastSeen))
      .slice(0, 20);

    // ── Fetch profiles ────────────────────────────────────────────────────────
    const recentUserIds = topRecentEntries.map(([uid]) => uid);
    const multiCheckoutUids = multiCheckoutEntries.slice(0, 50).map(([uid]) => uid);

    const allProfileUids = [...new Set([...recentUserIds, ...multiCheckoutUids])];
    const profileMap = await getUserProfiles(allProfileUids);

    const recentUsers = topRecentEntries.map(([uid, info]) => {
      const profile = profileMap.get(uid);
      return {
        userId:    uid,
        name:      profile?.name      ?? uid.slice(0, 8),
        email:     profile?.email     ?? "",
        avatarUrl: profile?.avatarUrl ?? "",
        chapter:   info.chapter,
        subject:   info.subject,
        lastSeen:  info.lastSeen,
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
      tierSummary,
      buddyUsage,
      pwaReminders,
      _debug: {
        attemptsTotal:       allSnapshot.counts.attempts,
        ...todaySolved.counts,
        errors:              queryErrors,
      },
    });
  } catch (err) {
    console.error("[metrics]", err);
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
