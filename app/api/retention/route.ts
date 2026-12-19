/**
 * /api/retention
 *
 * Supports:
 *   ?interval=daily | weekly | monthly (default: daily)
 *   ?segment=all | free | paid         (default: all)
 *
 * Evaluates product usage, cohort retention, and drop-offs across ALL 8 features:
 *   - Mock Tests (PYQ)
 *   - Custom Tests
 *   - Adaptive Practice
 *   - Daily Practice
 *   - Question Viewer
 *   - Compete (1v1)
 *   - Similar Questions
 *   - Weak Topic Solving (Insights)
 *
 * Evaluates drop-offs with 24-hour rule to eliminate false positives for brand-new signups.
 */
import { NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import {
  FEATURE_META,
  fetchAllAuthUsers,
  fetchPlatformActivitySnapshot,
} from "@/lib/activity";

export const dynamic = "force-dynamic";

function getWeekKey(isoDate: string): string {
  const d = new Date(isoDate);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function addWeeksToWeekKey(wKey: string, weeksToAdd: number): string {
  const [yearStr, wPart] = wKey.split("-W");
  const yr = parseInt(yearStr, 10);
  const wk = parseInt(wPart, 10);
  // Jan 4 is always in ISO week 1
  const jan4 = new Date(Date.UTC(yr, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1Thursday = new Date(jan4.getTime() + (4 - jan4Day) * 86400000);
  const targetThursday = new Date(week1Thursday.getTime() + (wk - 1 + weeksToAdd) * 7 * 86400000);
  return getWeekKey(targetThursday.toISOString());
}

export async function GET(req: NextRequest) {
  try {
    const sb = createServerSupabaseClient();
    const { searchParams } = new URL(req.url);
    const interval = (searchParams.get("interval") ?? "daily").toLowerCase(); // daily | weekly | monthly
    const segment = (searchParams.get("segment") ?? "all").toLowerCase();     // all | free | paid

    const nowTime = Date.now();
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;

    // ── 1. Fetch unified snapshot + auth + paid entitlements in parallel ──────
    const [snapshot, entRes, ordersRes, authUsers] = await Promise.all([
      fetchPlatformActivitySnapshot(sb, {
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb.from("entitlements").select("user_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status").limit(10000),
      fetchAllAuthUsers(sb),
    ]);

    // ── 2. Identify paid vs free users ───────────────────────────────────────
    const nowIso = new Date().toISOString();
    const paidUserIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidUserIds.add(o.user_id as string);
    });

    const matchesSegment = (uid: string) => {
      if (segment === "paid") return paidUserIds.has(uid);
      if (segment === "free") return !paidUserIds.has(uid);
      return true;
    };

    // ── 3. Build per-user calendar activity across ALL 7 features ────────────
    const userDays = new Map<string, Set<string>>();
    const userWeeks = new Map<string, Set<string>>();
    const userMonths = new Map<string, Set<string>>();
    const userQuestionsCount = new Map<string, number>();
    const userFirstActivity = new Map<string, string>();
    const userLastActivity = new Map<string, string>();
    const userFirstChapter = new Map<string, { ts: string; label: string }>();

    const recordActivity = (uid: string, ts: string) => {
      if (!uid || !ts || !matchesSegment(uid)) return;
      const day = ts.slice(0, 10);
      const week = getWeekKey(ts);
      const month = ts.slice(0, 7);

      if (!userDays.has(uid)) userDays.set(uid, new Set());
      userDays.get(uid)!.add(day);

      if (!userWeeks.has(uid)) userWeeks.set(uid, new Set());
      userWeeks.get(uid)!.add(week);

      if (!userMonths.has(uid)) userMonths.set(uid, new Set());
      userMonths.get(uid)!.add(month);

      if (!userFirstActivity.has(uid) || ts < userFirstActivity.get(uid)!) {
        userFirstActivity.set(uid, ts);
      }
      if (!userLastActivity.has(uid) || ts > userLastActivity.get(uid)!) {
        userLastActivity.set(uid, ts);
      }
    };

    for (const ev of snapshot.activeEvents) {
      recordActivity(ev.uid, ev.ts);
    }

    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId || !matchesSegment(ev.userId)) continue;
      userQuestionsCount.set(ev.userId, (userQuestionsCount.get(ev.userId) ?? 0) + 1);
      if (ev.ts) {
        recordActivity(ev.userId, ev.ts);
        const featLabel = FEATURE_META[ev.feature]?.label ?? ev.feature;
        const desc = ev.chapter
          ? `${featLabel} · ${ev.chapter}`
          : ev.subject
          ? `${featLabel} · ${ev.subject}`
          : featLabel;
        const existing = userFirstChapter.get(ev.userId);
        if (!existing || ev.ts < existing.ts) {
          userFirstChapter.set(ev.userId, { ts: ev.ts, label: desc });
        }
      }
    }

    for (const s of snapshot.recentSessions) {
      if (!s.user_id || !s.updated_at || !matchesSegment(s.user_id)) continue;
      if (!userFirstChapter.has(s.user_id) && s.chapter_title) {
        userFirstChapter.set(s.user_id, {
          ts: s.updated_at,
          label: `${s.subject_name ?? "Question Viewer"} · ${s.chapter_title}`,
        });
      }
    }

    // ── 4. Never returned after using product (Fix: 24h rule) ────────────────
    const dropoffProductUserIds: string[] = [];
    let neverReturnedAfterUsingCount = 0;

    userDays.forEach((days, uid) => {
      if (days.size === 1) {
        const firstAct = userFirstActivity.get(uid);
        if (firstAct) {
          const firstActTime = new Date(firstAct).getTime();
          if (nowTime - firstActTime >= ONE_DAY_MS) {
            neverReturnedAfterUsingCount++;
            dropoffProductUserIds.push(uid);
          }
        }
      }
    });

    dropoffProductUserIds.sort((a, b) => {
      const tA = userLastActivity.get(a) ?? "";
      const tB = userLastActivity.get(b) ?? "";
      return tB.localeCompare(tA);
    });

    const totalProductUsers = userDays.size;
    const returnedProductUsers = Math.max(0, totalProductUsers - neverReturnedAfterUsingCount);

    // ── 5. Never returned after sign up (Fix: 24h rule to eliminate false positives) ──
    let neverReturnedAfterSignupCount = 0;
    let zeroActivityAfterSignupCount = 0;
    let day1OnlyAfterSignupCount = 0;
    let newSignupsUnder24hCount = 0;
    const dropoffSignupUserIds: string[] = [];

    const relevantAuthUsers = authUsers.filter((u) => matchesSegment(u.id));
    const authUserMap = new Map(relevantAuthUsers.map((u) => [u.id, u]));

    relevantAuthUsers.forEach((u) => {
      const signupTime = new Date(u.created_at).getTime();
      const ageMs = nowTime - signupTime;

      if (ageMs < ONE_DAY_MS) {
        newSignupsUnder24hCount++;
        return;
      }

      const days = userDays.get(u.id);
      if (!days || days.size === 0) {
        neverReturnedAfterSignupCount++;
        zeroActivityAfterSignupCount++;
        dropoffSignupUserIds.push(u.id);
      } else if (days.size === 1) {
        neverReturnedAfterSignupCount++;
        day1OnlyAfterSignupCount++;
        dropoffSignupUserIds.push(u.id);
      }
    });

    dropoffSignupUserIds.sort((a, b) => {
      const uA = authUserMap.get(a);
      const uB = authUserMap.get(b);
      return (uB?.created_at ?? "").localeCompare(uA?.created_at ?? "");
    });

    const evaluatedSignups = Math.max(1, relevantAuthUsers.length - newSignupsUnder24hCount);
    const returnedAfterSignupCount = Math.max(0, evaluatedSignups - neverReturnedAfterSignupCount);

    // ── 6. Repeat Platform Usage Distribution ────────────────────────────────
    const distBuckets = {
      day1: 0,
      days2to3: 0,
      days4to7: 0,
      days8to14: 0,
      days15plus: 0,
    };

    userDays.forEach((days) => {
      const count = days.size;
      if (count === 1) distBuckets.day1++;
      else if (count <= 3) distBuckets.days2to3++;
      else if (count <= 7) distBuckets.days4to7++;
      else if (count <= 14) distBuckets.days8to14++;
      else distBuckets.days15plus++;
    });

    const repeatUsersCount = totalProductUsers - distBuckets.day1;
    const repeatRate = totalProductUsers > 0 ? Math.round((repeatUsersCount / totalProductUsers) * 100) : 0;

    // ── 7. Cohort Retention Computation (Daily / Weekly / Monthly) ────────────
    const nowUtc = new Date();
    const todayUtc = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate()));

    let headers: string[] = [];
    const cohortTable: {
      cohortDate:  string;
      cohortLabel: string;
      cohortSize:  number;
      dn:          (number | null)[];
    }[] = [];

    if (interval === "weekly") {
      headers = ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8"];

      const firstWeek = new Map<string, string>();
      userWeeks.forEach((weeks, uid) => {
        const sorted = [...weeks].sort();
        firstWeek.set(uid, sorted[0]);
      });

      const weeklyCohorts = new Map<string, Set<string>>();
      firstWeek.forEach((w, uid) => {
        if (!weeklyCohorts.has(w)) weeklyCohorts.set(w, new Set());
        weeklyCohorts.get(w)!.add(uid);
      });

      const sortedWeeks = [...weeklyCohorts.keys()].sort().slice(-12);
      const currentWeekKey = getWeekKey(todayUtc.toISOString());

      for (const wKey of sortedWeeks) {
        const cohort = weeklyCohorts.get(wKey);
        if (!cohort || cohort.size === 0) continue;

        const dn: (number | null)[] = [];
        for (let n = 1; n <= 8; n++) {
          const targetKey = addWeeksToWeekKey(wKey, n);

          if (targetKey > currentWeekKey) {
            dn.push(null);
            continue;
          }

          const returned = [...cohort].filter((uid) => userWeeks.get(uid)?.has(targetKey)).length;
          dn.push(Math.round((returned / cohort.size) * 100));
        }

        cohortTable.push({
          cohortDate: wKey,
          cohortLabel: wKey,
          cohortSize: cohort.size,
          dn,
        });
      }
    } else if (interval === "monthly") {
      headers = ["M1", "M2", "M3", "M4", "M5", "M6"];

      const firstMonth = new Map<string, string>();
      userMonths.forEach((months, uid) => {
        const sorted = [...months].sort();
        firstMonth.set(uid, sorted[0]);
      });

      const monthlyCohorts = new Map<string, Set<string>>();
      firstMonth.forEach((m, uid) => {
        if (!monthlyCohorts.has(m)) monthlyCohorts.set(m, new Set());
        monthlyCohorts.get(m)!.add(uid);
      });

      const sortedMonths = [...monthlyCohorts.keys()].sort().slice(-8);
      const currentMonthKey = todayUtc.toISOString().slice(0, 7);

      for (const mKey of sortedMonths) {
        const cohort = monthlyCohorts.get(mKey);
        if (!cohort || cohort.size === 0) continue;

        const [yrStr, moStr] = mKey.split("-");
        const yr = parseInt(yrStr, 10);
        const mo = parseInt(moStr, 10);

        const dn: (number | null)[] = [];
        for (let n = 1; n <= 6; n++) {
          const targetMo = mo + n;
          const targetYr = yr + Math.floor((targetMo - 1) / 12);
          const targetMoRem = ((targetMo - 1) % 12) + 1;
          const targetKey = `${targetYr}-${String(targetMoRem).padStart(2, "0")}`;

          if (targetKey > currentMonthKey) {
            dn.push(null);
            continue;
          }

          const returned = [...cohort].filter((uid) => userMonths.get(uid)?.has(targetKey)).length;
          dn.push(Math.round((returned / cohort.size) * 100));
        }

        const dateObj = new Date(Date.UTC(yr, mo - 1, 1));
        cohortTable.push({
          cohortDate: mKey,
          cohortLabel: dateObj.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }),
          cohortSize: cohort.size,
          dn,
        });
      }
    } else {
      // Default: daily cohorts D1–D7
      headers = ["D1", "D2", "D3", "D4", "D5", "D6", "D7"];

      const firstSeen = new Map<string, string>();
      userDays.forEach((days, uid) => {
        const sorted = [...days].sort();
        firstSeen.set(uid, sorted[0]);
      });

      const cohorts = new Map<string, Set<string>>();
      firstSeen.forEach((day, uid) => {
        if (!cohorts.has(day)) cohorts.set(day, new Set());
        cohorts.get(day)!.add(uid);
      });

      for (let c = 29; c >= 0; c--) {
        const cohortDate = new Date(todayUtc.getTime() - c * 86400000);
        const cohortKey = cohortDate.toISOString().slice(0, 10);
        const cohort = cohorts.get(cohortKey);
        if (!cohort || cohort.size === 0) continue;

        const dn: (number | null)[] = [];
        for (let n = 1; n <= 7; n++) {
          const targetDate = new Date(cohortDate.getTime() + n * 86400000);
          if (targetDate > todayUtc) {
            dn.push(null);
            continue;
          }
          const targetKey = targetDate.toISOString().slice(0, 10);
          const returned = [...cohort].filter((uid) => userDays.get(uid)?.has(targetKey)).length;
          dn.push(Math.round((returned / cohort.size) * 100));
        }

        cohortTable.push({
          cohortDate: cohortKey,
          cohortLabel: cohortDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
          cohortSize: cohort.size,
          dn,
        });
      }
    }

    // Rolling averages
    const colCount = headers.length;
    const rollingDn: (number | null)[] = Array.from({ length: colCount }, (_, n) => {
      const observable = cohortTable.filter((row) => row.dn[n] !== null);
      if (observable.length === 0) return null;
      return Math.round(
        observable.reduce((s, row) => s + (row.dn[n] as number), 0) / observable.length
      );
    });

    // ── 8. Monthly Retention (across ALL 7 features) ─────────────────────────
    const thisMonthKey = todayUtc.toISOString().slice(0, 7);
    const lastMonthDate = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1));
    const lastMonthKey = lastMonthDate.toISOString().slice(0, 7);

    const lastMonthSet = new Set<string>();
    const thisMonthSet = new Set<string>();

    userMonths.forEach((months, uid) => {
      if (months.has(lastMonthKey)) lastMonthSet.add(uid);
      if (months.has(thisMonthKey)) thisMonthSet.add(uid);
    });

    const monthlyRetained = [...lastMonthSet].filter((uid) => thisMonthSet.has(uid)).length;
    const monthlyRetention = lastMonthSet.size > 0 ? Math.round((monthlyRetained / lastMonthSet.size) * 100) : 0;

    // ── 9. Profiles enrichment for power users & drop-off samples ─────────────
    const sevenDaysAgoStr = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    const highRetentionUids: string[] = [];
    userDays.forEach((days, uid) => {
      const recentDays = [...days].filter((d) => d >= sevenDaysAgoStr).length;
      if (recentDays >= 5) highRetentionUids.push(uid);
    });

    const dropoffSampleUids = [
      ...dropoffProductUserIds.slice(0, 30),
      ...dropoffSignupUserIds.slice(0, 30),
      ...highRetentionUids.slice(0, 25),
    ];
    const profileMap = await getUserProfiles([...new Set(dropoffSampleUids)]);

    const topRetainedUsers = highRetentionUids.slice(0, 25).map((uid) => {
      const p = profileMap.get(uid);
      const days = [...(userDays.get(uid) ?? [])].filter((d) => d >= sevenDaysAgoStr).length;
      return {
        userId: uid,
        name: p?.name ?? uid.slice(0, 8),
        email: p?.email ?? "",
        avatarUrl: p?.avatarUrl ?? "",
        activeDaysLast7: days,
        isPaid: paidUserIds.has(uid),
      };
    }).sort((a, b) => b.activeDaysLast7 - a.activeDaysLast7);

    const neverReturnedProductUsersSample = dropoffProductUserIds.slice(0, 30).map((uid) => {
      const p = profileMap.get(uid);
      const days = [...(userDays.get(uid) ?? [])].sort();
      return {
        userId: uid,
        name: p?.name ?? uid.slice(0, 8),
        email: p?.email ?? "",
        avatarUrl: p?.avatarUrl ?? "",
        onlyActiveDate: days[0] ?? "",
        questionsCount: userQuestionsCount.get(uid) ?? 0,
        firstChapter: userFirstChapter.get(uid)?.label ?? "Practice",
        isPaid: paidUserIds.has(uid),
      };
    });

    const neverReturnedSignupUsersSample = dropoffSignupUserIds.slice(0, 30).map((uid) => {
      const p = profileMap.get(uid);
      const authUser = authUserMap.get(uid);
      const days = userDays.get(uid);
      return {
        userId: uid,
        name: p?.name ?? uid.slice(0, 8),
        email: p?.email ?? authUser?.email ?? "",
        avatarUrl: p?.avatarUrl ?? "",
        signupAt: authUser?.created_at ?? "",
        activityType: (!days || days.size === 0) ? ("zero_activity" as const) : ("day1_only" as const),
        questionsCount: userQuestionsCount.get(uid) ?? 0,
        isPaid: paidUserIds.has(uid),
      };
    });

    return Response.json({
      interval,
      segment,
      headers,
      cohortTable,
      rollingDn,
      monthlyRetention,
      lastMonthActiveUsers: lastMonthSet.size,
      thisMonthActiveUsers: thisMonthSet.size,
      monthlyRetained,
      topRetainedUsers,

      // Item 1: Students who never returned after using product
      neverReturnedAfterUsing: {
        total: totalProductUsers,
        neverReturnedCount: neverReturnedAfterUsingCount,
        neverReturnedPct: totalProductUsers > 0 ? Math.round((neverReturnedAfterUsingCount / totalProductUsers) * 100) : 0,
        returnedCount: returnedProductUsers,
        returnedPct: totalProductUsers > 0 ? Math.round((returnedProductUsers / totalProductUsers) * 100) : 0,
        sampleUsers: neverReturnedProductUsersSample,
      },

      // Item 2: Students who never returned after signup (with 24h grace period)
      neverReturnedAfterSignup: {
        totalSignups: evaluatedSignups,
        newSignupsUnder24h: newSignupsUnder24hCount,
        neverReturnedCount: neverReturnedAfterSignupCount,
        neverReturnedPct: evaluatedSignups > 0 ? Math.round((neverReturnedAfterSignupCount / evaluatedSignups) * 100) : 0,
        zeroActivityCount: zeroActivityAfterSignupCount,
        zeroActivityPct: evaluatedSignups > 0 ? Math.round((zeroActivityAfterSignupCount / evaluatedSignups) * 100) : 0,
        day1OnlyCount: day1OnlyAfterSignupCount,
        day1OnlyPct: evaluatedSignups > 0 ? Math.round((day1OnlyAfterSignupCount / evaluatedSignups) * 100) : 0,
        returnedCount: returnedAfterSignupCount,
        returnedPct: evaluatedSignups > 0 ? Math.round((returnedAfterSignupCount / evaluatedSignups) * 100) : 0,
        sampleUsers: neverReturnedSignupUsersSample,
      },

      // Item 6: Repeat Platform Usage
      repeatPlatformUsage: {
        totalUsers: totalProductUsers,
        repeatUsersCount,
        repeatRate,
        distribution: [
          { label: "1 day only", days: 1, count: distBuckets.day1, pct: totalProductUsers > 0 ? Math.round((distBuckets.day1 / totalProductUsers) * 100) : 0 },
          { label: "2–3 days", days: "2-3", count: distBuckets.days2to3, pct: totalProductUsers > 0 ? Math.round((distBuckets.days2to3 / totalProductUsers) * 100) : 0 },
          { label: "4–7 days", days: "4-7", count: distBuckets.days4to7, pct: totalProductUsers > 0 ? Math.round((distBuckets.days4to7 / totalProductUsers) * 100) : 0 },
          { label: "8–14 days", days: "8-14", count: distBuckets.days8to14, pct: totalProductUsers > 0 ? Math.round((distBuckets.days8to14 / totalProductUsers) * 100) : 0 },
          { label: "15+ days", days: "15+", count: distBuckets.days15plus, pct: totalProductUsers > 0 ? Math.round((distBuckets.days15plus / totalProductUsers) * 100) : 0 },
        ],
      },
    });
  } catch (err) {
    console.error("[retention]", err);
    return Response.json(
      {
        cohortTable: [],
        rollingDn: [],
        headers: ["D1", "D2", "D3", "D4", "D5", "D6", "D7"],
        monthlyRetention: 0,
        lastMonthActiveUsers: 0,
        thisMonthActiveUsers: 0,
        monthlyRetained: 0,
        topRetainedUsers: [],
        neverReturnedAfterUsing: { total: 0, neverReturnedCount: 0, neverReturnedPct: 0, returnedCount: 0, returnedPct: 0, sampleUsers: [] },
        neverReturnedAfterSignup: { totalSignups: 0, neverReturnedCount: 0, neverReturnedPct: 0, zeroActivityCount: 0, zeroActivityPct: 0, day1OnlyCount: 0, day1OnlyPct: 0, returnedCount: 0, returnedPct: 0, sampleUsers: [] },
        repeatPlatformUsage: { totalUsers: 0, repeatUsersCount: 0, repeatRate: 0, distribution: [] },
        error: String(err),
      },
      { status: 200 }
    );
  }
}
