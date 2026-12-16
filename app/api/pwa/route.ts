import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import {
  ALL_FEATURE_KEYS,
  FEATURE_META,
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
  isActiveFeatureEvent,
  type FeatureKey,
} from "@/lib/activity";
import { computeBuddyUsage, BUDDY_CATALOG } from "@/lib/buddyUsage";
import { resolveDashUserTier, toISTDateKey } from "@/lib/tierHelpers";
import {
  ALL_TRIGGERS,
  BUDDY_VOICES,
  TRIGGER_LABELS,
  type BuddyId,
  type NotificationTrigger,
} from "@/lib/pwaNotifications";

export const dynamic = "force-dynamic";

function isMissingTable(err: { code?: string; message?: string } | string | null | undefined): boolean {
  if (!err) return false;
  const msg = (typeof err === "string" ? err : err.message ?? "").toLowerCase();
  const code = typeof err === "string" ? "" : err.code ?? "";
  return code === "42P01" || code === "PGRST205" || msg.includes("does not exist");
}

function pct(num: number, den: number): number {
  if (!den || den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function addDaysIST(dayStr: string, delta: number): string {
  const ms = new Date(`${dayStr}T00:00:00Z`).getTime() + delta * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  try {
    const sb = createServerSupabaseClient();
    const { searchParams } = new URL(req.url);
    const days = Math.min(90, Math.max(7, Number(searchParams.get("days") ?? "30") || 30));
    const requestedLaunchDate = searchParams.get("launchDate")?.trim() || null;

    const now = new Date();
    const nowMs = now.getTime();
    const todayIST = toISTDateKey(now);
    const sinceIso = new Date(nowMs - days * 86400000).toISOString();
    const sixtyDaysIso = new Date(nowMs - 60 * 86400000).toISOString();

    const [
      snapshot,
      analyticsRes,
      subsRes,
      notifRes,
      entRes,
      ordersRes,
      streaksRes,
      authUsers,
    ] = await Promise.all([
      fetchPlatformActivitySnapshot(sb, {
        sinceISO: sixtyDaysIso,
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      fetchPaginatedSince<{
        student_id: string | null;
        session_id: string | null;
        event_name: string;
        feature: string | null;
        duration_ms: number | null;
        ts: string;
        metadata: Record<string, unknown> | null;
      }>(
        sb,
        "analytics_events",
        "student_id, session_id, event_name, feature, duration_ms, ts, metadata",
        "ts",
        sixtyDaysIso,
        150000
      ),
      fetchPaginatedSince<{
        id: string;
        user_id: string;
        platform: string;
        is_standalone: boolean;
        buddy_id: string | null;
        active: boolean;
        last_notified_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        sb,
        "pwa_push_subscriptions",
        "id, user_id, platform, is_standalone, buddy_id, active, last_notified_at, created_at, updated_at",
        "updated_at",
        undefined,
        50000
      ),
      sb
        .from("pwa_notifications_log")
        .select(
          "id, user_id, trigger_type, variant_index, buddy_id, buddy_name, title, body, target_url, status, error_msg, sent_day_ist, sent_at, clicked_at, returned_at, practiced_at"
        )
        .order("sent_at", { ascending: false })
        .limit(5000),
      sb.from("entitlements").select("user_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status").limit(10000),
      sb.from("user_streaks").select("user_id, current_streak, longest_streak").limit(20000),
      fetchAllAuthUsers(sb),
    ]);

    const migrationRequired =
      isMissingTable(subsRes.error) || isMissingTable(notifRes.error);

    const analyticsRows = analyticsRes.data ?? [];
    const subsRows = migrationRequired ? [] : (subsRes.data ?? []);
    const notifRows = migrationRequired ? [] : (notifRes.data ?? []);

    // ── 1. Paid users & profiles ───────────────────────────────────────────
    const nowIso = now.toISOString();
    const paidUserIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidUserIds.add(o.user_id as string);
    });

    const authUserMap = new Map(authUsers.map((u) => [u.id, u]));

    // ── 2. Identify PWA installs, opens, standalone events & users ─────────
    const pwaUserIds = new Set<string>();
    const pwaInstalledKeys = new Set<string>(); // user_id or session_id
    const pwaInstalledUserIds = new Set<string>();
    const installClickKeys = new Set<string>();
    const installClicksBySource: Record<string, number> = { landing: 0, home: 0, other: 0 };
    const installsBySource: Record<string, Set<string>> = {
      landing: new Set(),
      home: new Set(),
      other: new Set(),
    };
    const installsByPlatform: Record<string, Set<string>> = {
      android: new Set(),
      ios: new Set(),
      desktop: new Set(),
    };

    let pwaOpensTotal = 0;
    let pwaOpensToday = 0;
    let pushDeniedCount = 0;
    let pushUnsubscribedCount = 0;

    // Track earliest PWA signal for launchDate auto-detection
    let earliestPwaTs: string | null = null;
    const considerLaunchTs = (ts?: string | null) => {
      if (!ts) return;
      if (!earliestPwaTs || ts < earliestPwaTs) earliestPwaTs = ts;
    };

    // Per-day buckets for trend chart
    const trendDays = Math.min(days, 30);
    const trendStartDay = addDaysIST(todayIST, -(trendDays - 1));
    const dailyBuckets = new Map<
      string,
      {
        installs: Set<string>;
        opens: number;
        pwaUsers: Set<string>;
        sent: number;
        returned: number;
      }
    >();
    for (let i = 0; i < trendDays; i++) {
      const d = addDaysIST(trendStartDay, i);
      dailyBuckets.set(d, {
        installs: new Set(),
        opens: 0,
        pwaUsers: new Set(),
        sent: 0,
        returned: 0,
      });
    }

    // Also track per-user PWA opens, last PWA activity, and feature usage
    const pwaOpensByUser = new Map<string, number>();
    const pwaLastSeenByUser = new Map<string, string>();
    const pwaPlatformByUser = new Map<string, string>();
    const pwaFeatureEvents = new Map<FeatureKey, { events: number; users: Set<string> }>();
    const overallFeatureEvents = new Map<FeatureKey, { events: number; users: Set<string> }>();
    for (const fk of ALL_FEATURE_KEYS) {
      pwaFeatureEvents.set(fk, { events: 0, users: new Set() });
      overallFeatureEvents.set(fk, { events: 0, users: new Set() });
    }

    // Track user activity timestamps from analytics_events for notification return sync
    const userAnalyticsTsMap = new Map<string, string[]>();
    const pwaDayUsersMap = new Map<string, Set<string>>(); // dayIST -> Set<uid>
    const allDayUsersMap = new Map<string, Set<string>>();

    for (const row of analyticsRows) {
      const uid = row.student_id;
      const sid = row.session_id;
      const key = uid || sid || "";
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const dayIST = toISTDateKey(row.ts);
      const isPwaMeta = meta.is_pwa === true || meta.display_mode === "standalone";
      const platform =
        meta.platform === "ios" || meta.platform === "android"
          ? String(meta.platform)
          : meta.device === "mobile"
            ? "android"
            : "desktop";

      if (uid) {
        if (!userAnalyticsTsMap.has(uid)) userAnalyticsTsMap.set(uid, []);
        userAnalyticsTsMap.get(uid)!.push(row.ts);
      }

      // Install funnel events
      if (row.event_name === "pwa_install_clicked") {
        if (key) installClickKeys.add(key);
        const src =
          meta.source === "landing" || meta.source === "home" ? String(meta.source) : "other";
        installClicksBySource[src] = (installClicksBySource[src] ?? 0) + 1;
      }

      if (row.event_name === "pwa_installed") {
        considerLaunchTs(row.ts);
        if (key) pwaInstalledKeys.add(key);
        if (uid) {
          pwaInstalledUserIds.add(uid);
          pwaUserIds.add(uid);
          pwaPlatformByUser.set(uid, platform);
        }
        const src =
          meta.source === "landing" || meta.source === "home" ? String(meta.source) : "other";
        if (key) installsBySource[src].add(key);
        if (key && installsByPlatform[platform]) installsByPlatform[platform].add(key);
        const bucket = dailyBuckets.get(dayIST);
        if (bucket && key) bucket.installs.add(key);
      }

      if (row.event_name === "pwa_app_opened") {
        considerLaunchTs(row.ts);
        pwaOpensTotal++;
        if (dayIST === todayIST) pwaOpensToday++;
        if (uid) {
          pwaUserIds.add(uid);
          pwaInstalledUserIds.add(uid);
          pwaOpensByUser.set(uid, (pwaOpensByUser.get(uid) ?? 0) + 1);
          pwaPlatformByUser.set(uid, platform);
          const prev = pwaLastSeenByUser.get(uid);
          if (!prev || row.ts > prev) pwaLastSeenByUser.set(uid, row.ts);
        }
        const bucket = dailyBuckets.get(dayIST);
        if (bucket) {
          bucket.opens += 1;
          if (uid) bucket.pwaUsers.add(uid);
        }
      }

      if (row.event_name === "pwa_push_denied") pushDeniedCount++;
      if (row.event_name === "pwa_push_unsubscribed") pushUnsubscribedCount++;

      if (isPwaMeta) {
        considerLaunchTs(row.ts);
        if (uid) {
          pwaUserIds.add(uid);
          if (!pwaPlatformByUser.has(uid)) pwaPlatformByUser.set(uid, platform);
          const prev = pwaLastSeenByUser.get(uid);
          if (!prev || row.ts > prev) pwaLastSeenByUser.set(uid, row.ts);
          if (!pwaDayUsersMap.has(dayIST)) pwaDayUsersMap.set(dayIST, new Set());
          pwaDayUsersMap.get(dayIST)!.add(uid);
        }
        const bucket = dailyBuckets.get(dayIST);
        if (bucket && uid) bucket.pwaUsers.add(uid);
      }

      // Feature comparison (within requested window)
      if (row.ts >= sinceIso && isActiveFeatureEvent(row.event_name)) {
        const feat = row.feature as FeatureKey | null;
        if (feat && overallFeatureEvents.has(feat)) {
          const ov = overallFeatureEvents.get(feat)!;
          ov.events += 1;
          if (uid) ov.users.add(uid);

          if (isPwaMeta) {
            const pw = pwaFeatureEvents.get(feat)!;
            pw.events += 1;
            if (uid) pw.users.add(uid);
          }
        }
      }

      if (uid && isActiveFeatureEvent(row.event_name)) {
        if (!allDayUsersMap.has(dayIST)) allDayUsersMap.set(dayIST, new Set());
        allDayUsersMap.get(dayIST)!.add(uid);
      }
    }

    // Merge standalone / subscribed users from pwa_push_subscriptions
    const activeSubs = subsRows.filter((s) => s.active);
    const subBuddyByUser = new Map<string, string>();
    const activeReminderUserSet = new Set<string>();
    const activeStandaloneReminderUserSet = new Set<string>();
    const activeBrowserReminderUserSet = new Set<string>();
    const allTimeReminderUserSet = new Set<string>();
    const enabledTodayReminderUserSet = new Set<string>();

    for (const s of subsRows) {
      considerLaunchTs(s.created_at);
      allTimeReminderUserSet.add(s.user_id);
      if (s.is_standalone) {
        pwaInstalledUserIds.add(s.user_id);
        pwaInstalledKeys.add(s.user_id);
        if (installsByPlatform[s.platform]) installsByPlatform[s.platform].add(s.user_id);
      }
      if (s.active) {
        pwaUserIds.add(s.user_id);
        activeReminderUserSet.add(s.user_id);
        if (s.is_standalone) activeStandaloneReminderUserSet.add(s.user_id);
        else activeBrowserReminderUserSet.add(s.user_id);
        if (toISTDateKey(s.created_at) === todayIST) {
          enabledTodayReminderUserSet.add(s.user_id);
        }
        if (!pwaPlatformByUser.has(s.user_id)) pwaPlatformByUser.set(s.user_id, s.platform);
        subBuddyByUser.set(s.user_id, s.buddy_id || "4");
      }
    }

    // ── 3. Build unified per-user activity & solve maps (window + 60d) ─────
    const pwaSolvedTotalWindow = { total: 0, today: 0, correct: 0, timedSum: 0, timedCount: 0 };
    const browserSolvedWindow = { total: 0, today: 0, correct: 0, timedSum: 0, timedCount: 0 };
    const userSolvedCountWindow = new Map<string, number>();
    const userCorrectCountWindow = new Map<string, number>();
    const userLastSeenAny = new Map<string, string>();
    const userActiveDaysAll = new Map<string, Set<string>>();
    const userFirstDayAll = new Map<string, string>();
    const userSolvedTsMap = new Map<string, string[]>();

    for (const ev of snapshot.activeEvents) {
      if (!ev.uid || !ev.ts) continue;
      const dayIST = toISTDateKey(ev.ts);
      if (!allDayUsersMap.has(dayIST)) allDayUsersMap.set(dayIST, new Set());
      allDayUsersMap.get(dayIST)!.add(ev.uid);

      if (!userActiveDaysAll.has(ev.uid)) userActiveDaysAll.set(ev.uid, new Set());
      userActiveDaysAll.get(ev.uid)!.add(dayIST);

      const prevFirst = userFirstDayAll.get(ev.uid);
      if (!prevFirst || dayIST < prevFirst) userFirstDayAll.set(ev.uid, dayIST);

      const prevLast = userLastSeenAny.get(ev.uid);
      if (!prevLast || ev.ts > prevLast) userLastSeenAny.set(ev.uid, ev.ts);
    }

    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId || !ev.ts) continue;
      const dayIST = toISTDateKey(ev.ts);

      if (!userSolvedTsMap.has(ev.userId)) userSolvedTsMap.set(ev.userId, []);
      userSolvedTsMap.get(ev.userId)!.push(ev.ts);

      if (!userActiveDaysAll.has(ev.userId)) userActiveDaysAll.set(ev.userId, new Set());
      userActiveDaysAll.get(ev.userId)!.add(dayIST);

      const prevFirst = userFirstDayAll.get(ev.userId);
      if (!prevFirst || dayIST < prevFirst) userFirstDayAll.set(ev.userId, dayIST);

      const prevLast = userLastSeenAny.get(ev.userId);
      if (!prevLast || ev.ts > prevLast) userLastSeenAny.set(ev.userId, ev.ts);

      if (ev.ts < sinceIso) continue;

      userSolvedCountWindow.set(ev.userId, (userSolvedCountWindow.get(ev.userId) ?? 0) + 1);
      if (ev.isCorrect === true) {
        userCorrectCountWindow.set(ev.userId, (userCorrectCountWindow.get(ev.userId) ?? 0) + 1);
      }

      const target = pwaUserIds.has(ev.userId) ? pwaSolvedTotalWindow : browserSolvedWindow;
      target.total += 1;
      if (dayIST === todayIST) target.today += 1;
      if (ev.isCorrect === true) target.correct += 1;
      if (typeof ev.timeSec === "number" && ev.timeSec > 0 && ev.timeSec < 1800) {
        target.timedSum += ev.timeSec;
        target.timedCount += 1;
      }

      if (pwaUserIds.has(ev.userId)) {
        if (!pwaDayUsersMap.has(dayIST)) pwaDayUsersMap.set(dayIST, new Set());
        pwaDayUsersMap.get(dayIST)!.add(ev.userId);
      }
    }

    // ── 4. DAU / WAU / MAU & Stickiness (PWA vs Overall) ───────────────────
    const sevenDaysStart = addDaysIST(todayIST, -6);
    const thirtyDaysStart = addDaysIST(todayIST, -29);

    const pwaDauSet = new Set<string>(pwaDayUsersMap.get(todayIST) ?? []);
    const pwaWauSet = new Set<string>();
    const pwaMauSet = new Set<string>();
    for (const [d, set] of pwaDayUsersMap.entries()) {
      if (d >= thirtyDaysStart) set.forEach((u) => pwaMauSet.add(u));
      if (d >= sevenDaysStart) set.forEach((u) => pwaWauSet.add(u));
    }

    const overallDauSet = new Set<string>(allDayUsersMap.get(todayIST) ?? []);
    const overallWauSet = new Set<string>();
    const overallMauSet = new Set<string>();
    for (const [d, set] of allDayUsersMap.entries()) {
      if (d >= thirtyDaysStart) set.forEach((u) => overallMauSet.add(u));
      if (d >= sevenDaysStart) set.forEach((u) => overallWauSet.add(u));
    }

    // ── 5. Sync & Summarize Push Notification Return Attribution ───────────
    const logUpdates: Array<{ id: string; returned_at: string | null; practiced_at: string | null }> = [];
    const enrichedNotifs = notifRows.map((n) => {
      const sentMs = new Date(n.sent_at).getTime();
      let returnedAt = n.returned_at;
      let practicedAt = n.practiced_at;

      if (!returnedAt && n.clicked_at) {
        returnedAt = n.clicked_at;
      }

      if (!returnedAt) {
        const tsList = userAnalyticsTsMap.get(n.user_id) ?? [];
        const firstVisitAfter = tsList
          .filter((t) => new Date(t).getTime() > sentMs)
          .sort()[0];
        if (firstVisitAfter) returnedAt = firstVisitAfter;
      }

      if (!practicedAt) {
        const solveList = userSolvedTsMap.get(n.user_id) ?? [];
        const firstSolveAfter = solveList
          .filter((t) => new Date(t).getTime() > sentMs)
          .sort()[0];
        if (firstSolveAfter) {
          practicedAt = firstSolveAfter;
          if (!returnedAt || firstSolveAfter < returnedAt) returnedAt = firstSolveAfter;
        }
      }

      if (returnedAt !== n.returned_at || practicedAt !== n.practiced_at) {
        logUpdates.push({ id: n.id, returned_at: returnedAt, practiced_at: practicedAt });
      }

      return { ...n, returned_at: returnedAt, practiced_at: practicedAt };
    });

    // Persist newly attributed return/practice timestamps asynchronously
    if (logUpdates.length > 0 && !migrationRequired) {
      await Promise.all(
        logUpdates.slice(0, 100).map((u) =>
          sb
            .from("pwa_notifications_log")
            .update({ returned_at: u.returned_at, practiced_at: u.practiced_at })
            .eq("id", u.id)
        )
      ).catch(() => {});
    }

    const sentNotifs = enrichedNotifs.filter((n) => n.status === "sent" || n.status === "clicked");
    const failedNotifsCount = enrichedNotifs.filter((n) => n.status === "failed").length;
    const sentTodayCount = sentNotifs.filter((n) => n.sent_day_ist === todayIST).length;
    const clickedCount = sentNotifs.filter((n) => Boolean(n.clicked_at)).length;
    const returnedCount = sentNotifs.filter((n) => Boolean(n.returned_at)).length;
    const practicedCount = sentNotifs.filter((n) => Boolean(n.practiced_at)).length;

    // Populate notification trend bars
    for (const n of sentNotifs) {
      const b = dailyBuckets.get(n.sent_day_ist);
      if (b) {
        b.sent += 1;
        if (n.returned_at) b.returned += 1;
      }
    }

    // Breakdown by Trigger
    const byTriggerMap = new Map<
      NotificationTrigger,
      { sent: number; clicked: number; returned: number; practiced: number }
    >();
    for (const tr of ALL_TRIGGERS) {
      byTriggerMap.set(tr, { sent: 0, clicked: 0, returned: 0, practiced: 0 });
    }
    for (const n of sentNotifs) {
      const tr = n.trigger_type as NotificationTrigger;
      if (!byTriggerMap.has(tr)) {
        byTriggerMap.set(tr, { sent: 0, clicked: 0, returned: 0, practiced: 0 });
      }
      const row = byTriggerMap.get(tr)!;
      row.sent += 1;
      if (n.clicked_at) row.clicked += 1;
      if (n.returned_at) row.returned += 1;
      if (n.practiced_at) row.practiced += 1;
    }

    const byTrigger = ALL_TRIGGERS.map((tr) => {
      const r = byTriggerMap.get(tr)!;
      return {
        trigger: tr,
        label: TRIGGER_LABELS[tr],
        ...r,
        returnRatePct: pct(r.returned, r.sent),
        practiceRatePct: pct(r.practiced, r.sent),
      };
    });

    // Breakdown by AI Buddy
    const byBuddyMap = new Map<
      BuddyId,
      { subscribers: number; sent: number; clicked: number; returned: number; practiced: number }
    >();
    for (const b of BUDDY_CATALOG) {
      byBuddyMap.set(b.id as BuddyId, {
        subscribers: 0,
        sent: 0,
        clicked: 0,
        returned: 0,
        practiced: 0,
      });
    }
    for (const [, rawBid] of subBuddyByUser.entries()) {
      const bid = (rawBid in BUDDY_VOICES ? rawBid : "4") as BuddyId;
      byBuddyMap.get(bid)!.subscribers += 1;
    }
    for (const n of sentNotifs) {
      const bid = (n.buddy_id && n.buddy_id in BUDDY_VOICES ? n.buddy_id : "4") as BuddyId;
      const row = byBuddyMap.get(bid)!;
      row.sent += 1;
      if (n.clicked_at) row.clicked += 1;
      if (n.returned_at) row.returned += 1;
      if (n.practiced_at) row.practiced += 1;
    }

    const byBuddy = BUDDY_CATALOG.map((b) => {
      const r = byBuddyMap.get(b.id as BuddyId)!;
      return {
        buddyId: b.id,
        name: b.name,
        dot: b.dot,
        badge: b.badge,
        ...r,
        returnRatePct: pct(r.returned, r.sent),
        practiceRatePct: pct(r.practiced, r.sent),
      };
    });

    // ── 6. Retention Lift Analysis (PWA vs Browser + Before vs After Launch) ─
    const computeCohortStats = (uids: string[]) => {
      let eligibleD1 = 0;
      let retainedD1 = 0;
      let eligibleD3 = 0;
      let retainedD3 = 0;
      let eligibleD7 = 0;
      let retainedD7 = 0;
      let totalActiveDays = 0;
      let totalQuestions = 0;

      for (const uid of uids) {
        const daysSet = userActiveDaysAll.get(uid);
        const firstDay = userFirstDayAll.get(uid);
        if (!daysSet || !firstDay) continue;

        totalActiveDays += daysSet.size;
        totalQuestions += userSolvedCountWindow.get(uid) ?? 0;

        const daysSinceFirst = Math.floor(
          (new Date(`${todayIST}T00:00:00Z`).getTime() -
            new Date(`${firstDay}T00:00:00Z`).getTime()) /
            86400000
        );

        const sortedDays = Array.from(daysSet).sort();
        const hasActivityInOffset = (minOff: number, maxOff: number) =>
          sortedDays.some((d) => {
            const diff = Math.round(
              (new Date(`${d}T00:00:00Z`).getTime() -
                new Date(`${firstDay}T00:00:00Z`).getTime()) /
                86400000
            );
            return diff >= minOff && diff <= maxOff;
          });

        if (daysSinceFirst >= 1) {
          eligibleD1++;
          if (hasActivityInOffset(1, 2)) retainedD1++;
        }
        if (daysSinceFirst >= 3) {
          eligibleD3++;
          if (hasActivityInOffset(3, 5)) retainedD3++;
        }
        if (daysSinceFirst >= 7) {
          eligibleD7++;
          if (hasActivityInOffset(7, 10)) retainedD7++;
        }
      }

      const n = uids.length;
      return {
        users: n,
        eligibleD1,
        retainedD1,
        d1Pct: pct(retainedD1, eligibleD1),
        eligibleD3,
        retainedD3,
        d3Pct: pct(retainedD3, eligibleD3),
        eligibleD7,
        retainedD7,
        d7Pct: pct(retainedD7, eligibleD7),
        avgActiveDays: n > 0 ? Math.round((totalActiveDays / n) * 10) / 10 : 0,
        avgQuestions: n > 0 ? Math.round((totalQuestions / n) * 10) / 10 : 0,
      };
    };

    const allKnownUids = Array.from(userFirstDayAll.keys());
    const pwaCohortUids = allKnownUids.filter((u) => pwaUserIds.has(u));
    const browserCohortUids = allKnownUids.filter((u) => !pwaUserIds.has(u));
    const pwaCohort = computeCohortStats(pwaCohortUids);
    const browserCohort = computeCohortStats(browserCohortUids);

    // Before vs After launch comparison
    const effectiveLaunchDate =
      requestedLaunchDate ||
      (earliestPwaTs ? toISTDateKey(earliestPwaTs) : todayIST);

    const daysSinceLaunch = Math.max(
      1,
      Math.min(
        14,
        Math.floor(
          (new Date(`${todayIST}T00:00:00Z`).getTime() -
            new Date(`${effectiveLaunchDate}T00:00:00Z`).getTime()) /
            86400000
        ) + 1
      )
    );
    const preStart = addDaysIST(effectiveLaunchDate, -daysSinceLaunch);
    const preEnd = addDaysIST(effectiveLaunchDate, -1);

    const computeWindowMetrics = (startDay: string, endDay: string) => {
      const activeUsers = new Set<string>();
      const dayActiveCounts: number[] = [];
      let cur = startDay;
      while (cur <= endDay) {
        const s = allDayUsersMap.get(cur);
        if (s) s.forEach((u) => activeUsers.add(u));
        dayActiveCounts.push(s?.size ?? 0);
        cur = addDaysIST(cur, 1);
      }
      const avgDau =
        dayActiveCounts.length > 0
          ? Math.round((dayActiveCounts.reduce((a, b) => a + b, 0) / dayActiveCounts.length) * 10) /
            10
          : 0;
      const cohortUids = Array.from(activeUsers);
      const cohort = computeCohortStats(cohortUids);
      return {
        startDay,
        endDay,
        uniqueUsers: activeUsers.size,
        avgDau,
        stickinessPct: pct(avgDau, activeUsers.size),
        d1Pct: cohort.d1Pct,
        d7Pct: cohort.d7Pct,
        eligibleD1: cohort.eligibleD1,
        eligibleD7: cohort.eligibleD7,
      };
    };

    const preLaunch = computeWindowMetrics(preStart, preEnd);
    const postLaunch = computeWindowMetrics(effectiveLaunchDate, todayIST);

    // ── 7. Buddy usage, Tier breakdown, Streaks & Top PWA Users ────────────
    const pwaBuddyUsage = await computeBuddyUsage(sb, {
      sinceISO: sinceIso,
      userFilter: (uid) => pwaUserIds.has(uid),
    });

    const pwaTierCounts = { paid: 0, trial: 0, free: 0 };
    const streakByUser = new Map<string, { current: number; longest: number }>();
    for (const st of streaksRes.data ?? []) {
      if (st.user_id) {
        streakByUser.set(st.user_id, {
          current: Number(st.current_streak ?? 0),
          longest: Number(st.longest_streak ?? 0),
        });
      }
    }

    let pwaStreakSum = 0;
    let pwaStreakUsers = 0;
    let pwaMaxStreak = 0;

    for (const uid of pwaUserIds) {
      const authU = authUserMap.get(uid);
      const tierInfo = resolveDashUserTier(
        paidUserIds.has(uid),
        authU?.app_metadata as Record<string, unknown> | undefined
      );
      pwaTierCounts[tierInfo.tier] += 1;

      const sk = streakByUser.get(uid);
      if (sk) {
        pwaStreakSum += sk.current;
        pwaStreakUsers += 1;
        if (sk.longest > pwaMaxStreak) pwaMaxStreak = sk.longest;
      }
    }

    // Profiles for top PWA users, active reminder users, + recent notification recipients
    const profileIdsNeeded = Array.from(
      new Set([
        ...Array.from(activeReminderUserSet).slice(0, 100),
        ...Array.from(pwaUserIds).slice(0, 100),
        ...enrichedNotifs.slice(0, 30).map((n) => n.user_id),
      ])
    );
    const profileMap = await getUserProfiles(profileIdsNeeded);

    const pwaUsersList = Array.from(pwaUserIds)
      .map((uid) => {
        const prof = profileMap.get(uid);
        const authU = authUserMap.get(uid);
        const tierInfo = resolveDashUserTier(
          paidUserIds.has(uid),
          authU?.app_metadata as Record<string, unknown> | undefined
        );
        const solved = userSolvedCountWindow.get(uid) ?? 0;
        const correct = userCorrectCountWindow.get(uid) ?? 0;
        const buddyId = subBuddyByUser.get(uid) ?? "4";
        return {
          userId: uid,
          name: prof?.name || authU?.email?.split("@")[0] || "Student",
          email: prof?.email || authU?.email || "",
          avatarUrl: prof?.avatarUrl || "",
          platform: pwaPlatformByUser.get(uid) || "desktop",
          installed: pwaInstalledUserIds.has(uid),
          pushEnabled: subBuddyByUser.has(uid),
          buddyName: BUDDY_VOICES[(buddyId in BUDDY_VOICES ? buddyId : "4") as BuddyId].name,
          tier: tierInfo.tier,
          pwaOpens: pwaOpensByUser.get(uid) ?? 0,
          questionsSolved: solved,
          accuracyPct: solved > 0 ? pct(correct, solved) : null,
          streak: streakByUser.get(uid)?.current ?? 0,
          lastSeen: pwaLastSeenByUser.get(uid) ?? userLastSeenAny.get(uid) ?? null,
        };
      })
      .sort((a, b) => {
        const aScore = (a.pushEnabled ? 100000 : 0) + a.pwaOpens * 10 + a.questionsSolved;
        const bScore = (b.pushEnabled ? 100000 : 0) + b.pwaOpens * 10 + b.questionsSolved;
        return bScore - aScore;
      })
      .slice(0, 100);

    const recentNotifications = enrichedNotifs.slice(0, 30).map((n) => {
      const prof = profileMap.get(n.user_id);
      const authU = authUserMap.get(n.user_id);
      return {
        id: n.id,
        userId: n.user_id,
        userName: prof?.name || authU?.email?.split("@")[0] || "Student",
        userEmail: prof?.email || authU?.email || "",
        trigger: n.trigger_type,
        triggerLabel:
          TRIGGER_LABELS[n.trigger_type as NotificationTrigger] ?? n.trigger_type,
        buddyName: n.buddy_name,
        title: n.title,
        body: n.body,
        status: n.status,
        sentAt: n.sent_at,
        clickedAt: n.clicked_at,
        returnedAt: n.returned_at,
        practicedAt: n.practiced_at,
      };
    });

    const featureBreakdown = ALL_FEATURE_KEYS.map((fk) => {
      const pw = pwaFeatureEvents.get(fk)!;
      const ov = overallFeatureEvents.get(fk)!;
      return {
        feature: fk,
        label: FEATURE_META[fk].label,
        color: FEATURE_META[fk].color,
        badge: FEATURE_META[fk].badge,
        pwaEvents: pw.events,
        pwaUsers: pw.users.size,
        overallEvents: ov.events,
        overallUsers: ov.users.size,
        pwaSharePct: pct(pw.events, ov.events),
      };
    }).sort((a, b) => b.pwaEvents - a.pwaEvents || b.overallEvents - a.overallEvents);

    const installsTotal = Math.max(pwaInstalledKeys.size, pwaInstalledUserIds.size);

    return NextResponse.json({
      generatedAt: nowIso,
      days,
      todayIST,
      migrationRequired,
      vapidConfigured: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),

      adoption: {
        installsTotal,
        installClicksTotal: installClickKeys.size,
        installConversionPct: pct(installsTotal, installClickKeys.size),
        pwaOpensTotal,
        pwaOpensToday,
        activePwaUsers: pwaUserIds.size,
        installsBySource: {
          landing: installsBySource.landing.size,
          home: installsBySource.home.size,
          other: installsBySource.other.size,
        },
        installClicksBySource,
        installsByPlatform: {
          android: installsByPlatform.android.size,
          ios: installsByPlatform.ios.size,
          desktop: installsByPlatform.desktop.size,
        },
      },

      usage: {
        pwaDau: pwaDauSet.size,
        pwaWau: pwaWauSet.size,
        pwaMau: pwaMauSet.size,
        pwaStickinessPct: pct(pwaDauSet.size, pwaMauSet.size),
        overallDau: overallDauSet.size,
        overallWau: overallWauSet.size,
        overallMau: overallMauSet.size,
        overallStickinessPct: pct(overallDauSet.size, overallMauSet.size),
        pwaQuestionsSolved: pwaSolvedTotalWindow.total,
        pwaQuestionsToday: pwaSolvedTotalWindow.today,
        pwaAccuracyPct: pct(pwaSolvedTotalWindow.correct, pwaSolvedTotalWindow.total),
        pwaAvgTimeSec:
          pwaSolvedTotalWindow.timedCount > 0
            ? Math.round(pwaSolvedTotalWindow.timedSum / pwaSolvedTotalWindow.timedCount)
            : 0,
        browserQuestionsSolved: browserSolvedWindow.total,
        browserAccuracyPct: pct(browserSolvedWindow.correct, browserSolvedWindow.total),
        pwaAvgStreak:
          pwaStreakUsers > 0 ? Math.round((pwaStreakSum / pwaStreakUsers) * 10) / 10 : 0,
        pwaMaxStreak,
        tierBreakdown: pwaTierCounts,
        featureBreakdown,
        buddyUsage: pwaBuddyUsage,
      },

      notifications: {
        reminderUsersOn: activeReminderUserSet.size,
        reminderStandaloneUsersOn: activeStandaloneReminderUserSet.size,
        reminderBrowserUsersOn: activeBrowserReminderUserSet.size,
        remindersEnabledToday: enabledTodayReminderUserSet.size,
        reminderOptInRatePct: pct(activeReminderUserSet.size, Math.max(pwaUserIds.size, activeReminderUserSet.size)),
        activeDevices: activeSubs.length,
        activeSubscribers: activeReminderUserSet.size,
        totalSubscribersAllTime: allTimeReminderUserSet.size,
        pushDeniedCount,
        pushUnsubscribedCount,
        totalSent: sentNotifs.length,
        sentToday: sentTodayCount,
        failedCount: failedNotifsCount,
        clickedCount,
        returnedCount,
        practicedCount,
        ctrPct: pct(clickedCount, sentNotifs.length),
        returnRatePct: pct(returnedCount, sentNotifs.length),
        practiceRatePct: pct(practicedCount, sentNotifs.length),
        byTrigger,
        byBuddy,
        recentNotifications,
      },

      retention: {
        effectiveLaunchDate,
        pwaVsBrowser: {
          pwa: pwaCohort,
          browser: browserCohort,
          d1LiftPts: Math.round((pwaCohort.d1Pct - browserCohort.d1Pct) * 10) / 10,
          d3LiftPts: Math.round((pwaCohort.d3Pct - browserCohort.d3Pct) * 10) / 10,
          d7LiftPts: Math.round((pwaCohort.d7Pct - browserCohort.d7Pct) * 10) / 10,
        },
        beforeVsAfterLaunch: {
          preLaunch,
          postLaunch,
          stickinessLiftPts:
            Math.round((postLaunch.stickinessPct - preLaunch.stickinessPct) * 10) / 10,
          d1LiftPts: Math.round((postLaunch.d1Pct - preLaunch.d1Pct) * 10) / 10,
          d7LiftPts: Math.round((postLaunch.d7Pct - preLaunch.d7Pct) * 10) / 10,
        },
      },

      dailyTrend: Array.from(dailyBuckets.entries()).map(([date, b]) => ({
        date,
        label: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }),
        installs: b.installs.size,
        opens: b.opens,
        activeUsers: b.pwaUsers.size,
        notificationsSent: b.sent,
        notificationsReturned: b.returned,
      })),

      pwaUsers: pwaUsersList,
    });
  } catch (err) {
    console.error("[api/pwa GET]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load PWA analytics" },
      { status: 500 }
    );
  }
}
