import { sendNotification, setVapidDetails } from "web-push";
import { createServerSupabaseClient } from "@/lib/supabase";
import { toISTDateKey } from "@/lib/tierHelpers";
import {
  normalizeBuddyId,
  pickNotificationCopy,
  type NotificationTrigger,
} from "@/lib/pwaNotifications";

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: string;
  is_standalone: boolean;
  buddy_id: string | null;
  active: boolean;
  last_notified_at: string | null;
}

export interface DispatchItemResult {
  userId: string;
  trigger: NotificationTrigger;
  buddyId: string;
  buddyName: string;
  variantIndex: number;
  title: string;
  body: string;
  url: string;
  status: "sent" | "dry_run" | "failed" | "skipped";
  reason?: string;
}

export interface DispatchSummary {
  ok: boolean;
  dryRun: boolean;
  todayIST: string;
  totalActiveSubscribers: number;
  eligibleUsers: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  deactivatedCount: number;
  migrationRequired?: boolean;
  vapidMissing?: boolean;
  items: DispatchItemResult[];
}

function configureVapid(): boolean {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:support@rookie.ai";
  if (!pub || !priv) return false;
  setVapidDetails(subject, pub, priv);
  return true;
}

function isMissingTable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message ?? "").toLowerCase();
  return err.code === "42P01" || err.code === "PGRST205" || msg.includes("does not exist");
}

export async function dispatchDailyPwaNotifications(
  sb: ReturnType<typeof createServerSupabaseClient>,
  options: { dryRun?: boolean; limit?: number } = {}
): Promise<DispatchSummary> {
  const dryRun = Boolean(options.dryRun);
  const limit = Math.min(2000, Math.max(1, options.limit ?? 500));
  const now = new Date();
  const nowMs = now.getTime();
  const todayIST = toISTDateKey(now);

  const vapidConfigured = configureVapid();
  if (!vapidConfigured && !dryRun) {
    return {
      ok: false,
      dryRun,
      todayIST,
      totalActiveSubscribers: 0,
      eligibleUsers: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      deactivatedCount: 0,
      vapidMissing: true,
      items: [],
    };
  }

  const fourteenDaysAgoIso = new Date(nowMs - 14 * 86400000).toISOString();
  const thirtyDaysAgoIso = new Date(nowMs - 30 * 86400000).toISOString();

  const [subsRes, logsRes] = await Promise.all([
    sb
      .from("pwa_push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth, platform, is_standalone, buddy_id, active, last_notified_at")
      .eq("active", true)
      .order("updated_at", { ascending: false })
      .limit(limit),
    sb
      .from("pwa_notifications_log")
      .select("user_id, trigger_type, variant_index, sent_day_ist, sent_at, status")
      .gte("sent_at", thirtyDaysAgoIso)
      .order("sent_at", { ascending: false })
      .limit(20000),
  ]);

  if (isMissingTable(subsRes.error) || isMissingTable(logsRes.error)) {
    return {
      ok: false,
      dryRun,
      todayIST,
      totalActiveSubscribers: 0,
      eligibleUsers: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      deactivatedCount: 0,
      migrationRequired: true,
      items: [],
    };
  }

  const subs = (subsRes.data ?? []) as PushSubscriptionRow[];
  if (subs.length === 0) {
    return {
      ok: true,
      dryRun,
      todayIST,
      totalActiveSubscribers: 0,
      eligibleUsers: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      deactivatedCount: 0,
      items: [],
    };
  }

  const subsByUser = new Map<string, PushSubscriptionRow[]>();
  for (const s of subs) {
    if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
    subsByUser.get(s.user_id)!.push(s);
  }

  const userIds = Array.from(subsByUser.keys());

  const [usersRes, attemptsRes, userActRes, analyticsRes, testsRes] = await Promise.all([
    sb.from("users").select("id, name, exam").in("id", userIds),
    sb
      .from("attempts")
      .select("student_id, correct, created_at")
      .in("student_id", userIds)
      .gte("created_at", fourteenDaysAgoIso)
      .order("created_at", { ascending: false })
      .limit(50000),
    sb
      .from("user_activity")
      .select("user_id, buddy_id, answered_at")
      .in("user_id", userIds)
      .gte("answered_at", fourteenDaysAgoIso)
      .order("answered_at", { ascending: false })
      .limit(20000),
    sb
      .from("analytics_events")
      .select("student_id, event_name, ts, metadata")
      .in("student_id", userIds)
      .gte("ts", fourteenDaysAgoIso)
      .order("ts", { ascending: false })
      .limit(50000),
    sb
      .from("test_attempts")
      .select("id, user_id, status, config, created_at, started_at, submitted_at")
      .in("user_id", userIds)
      .gte("created_at", fourteenDaysAgoIso)
      .order("created_at", { ascending: false })
      .limit(10000),
  ]);

  const userProfileMap = new Map<string, { name?: string | null; exam?: string | null }>();
  for (const u of usersRes.data ?? []) {
    userProfileMap.set(u.id, u);
  }

  const notifiedTodaySet = new Set<string>();
  const lastLogByUser = new Map<
    string,
    { trigger_type: string; variant_index: number; sent_at: string }
  >();
  const recentLogsByUser = new Map<string, Array<{ trigger_type: string; sent_at: string }>>();

  for (const log of logsRes.data ?? []) {
    if (log.sent_day_ist === todayIST && (log.status === "sent" || log.status === "clicked")) {
      notifiedTodaySet.add(log.user_id);
    }
    if (!lastLogByUser.has(log.user_id)) {
      lastLogByUser.set(log.user_id, {
        trigger_type: log.trigger_type,
        variant_index: Number(log.variant_index ?? 0),
        sent_at: log.sent_at,
      });
    }
    if (!recentLogsByUser.has(log.user_id)) recentLogsByUser.set(log.user_id, []);
    recentLogsByUser.get(log.user_id)!.push({
      trigger_type: log.trigger_type,
      sent_at: log.sent_at,
    });
  }

  const lastActiveMsMap = new Map<string, number>();
  const solvedTodaySet = new Set<string>();
  const buddyHintMap = new Map<string, string>();
  const accStatsMap = new Map<
    string,
    { thisWeekTotal: number; thisWeekCorrect: number; prevWeekTotal: number; prevWeekCorrect: number }
  >();

  const sevenDaysAgoMs = nowMs - 7 * 86400000;
  const touchActive = (uid: string, ts?: string | null) => {
    if (!uid || !ts) return;
    const ms = new Date(ts).getTime();
    if (Number.isNaN(ms)) return;
    const prev = lastActiveMsMap.get(uid) ?? 0;
    if (ms > prev) lastActiveMsMap.set(uid, ms);
  };

  for (const a of attemptsRes.data ?? []) {
    if (!a.student_id) continue;
    touchActive(a.student_id, a.created_at);
    if (toISTDateKey(a.created_at) === todayIST) solvedTodaySet.add(a.student_id);

    const ms = new Date(a.created_at).getTime();
    if (!accStatsMap.has(a.student_id)) {
      accStatsMap.set(a.student_id, {
        thisWeekTotal: 0,
        thisWeekCorrect: 0,
        prevWeekTotal: 0,
        prevWeekCorrect: 0,
      });
    }
    const st = accStatsMap.get(a.student_id)!;
    if (ms >= sevenDaysAgoMs) {
      st.thisWeekTotal += 1;
      if (a.correct) st.thisWeekCorrect += 1;
    } else {
      st.prevWeekTotal += 1;
      if (a.correct) st.prevWeekCorrect += 1;
    }
  }

  for (const ua of userActRes.data ?? []) {
    if (!ua.user_id) continue;
    touchActive(ua.user_id, ua.answered_at);
    if (toISTDateKey(ua.answered_at) === todayIST) solvedTodaySet.add(ua.user_id);
    if (ua.buddy_id && !buddyHintMap.has(ua.user_id)) {
      buddyHintMap.set(ua.user_id, String(ua.buddy_id));
    }
  }

  for (const ev of analyticsRes.data ?? []) {
    if (!ev.student_id) continue;
    touchActive(ev.student_id, ev.ts);
    const meta = (ev.metadata ?? {}) as Record<string, unknown>;
    if (!buddyHintMap.has(ev.student_id) && meta.buddy_id) {
      buddyHintMap.set(ev.student_id, String(meta.buddy_id));
    }
  }

  const unfinishedTestMap = new Map<string, string>();
  const recentMockUsers = new Set<string>();
  const twoHoursAgoMs = nowMs - 2 * 3600000;

  for (const t of testsRes.data ?? []) {
    if (!t.user_id) continue;
    touchActive(t.user_id, t.submitted_at || t.started_at || t.created_at);
    const cfg = (t.config ?? {}) as Record<string, unknown>;
    if (cfg.isPyq) recentMockUsers.add(t.user_id);

    const status = String(t.status || "").toLowerCase();
    const isUnfinished = status === "in_progress" || (status === "started" && !t.submitted_at);
    if (isUnfinished && !unfinishedTestMap.has(t.user_id)) {
      const refMs = new Date(t.started_at || t.created_at).getTime();
      if (!Number.isNaN(refMs) && refMs <= twoHoursAgoMs) {
        unfinishedTestMap.set(t.user_id, t.id);
      }
    }
  }

  const items: DispatchItemResult[] = [];
  let eligibleUsers = 0;
  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let deactivatedCount = 0;

  const hasRecentTrigger = (uid: string, trigger: NotificationTrigger, withinDays: number): boolean => {
    const cutoff = nowMs - withinDays * 86400000;
    return (recentLogsByUser.get(uid) ?? []).some(
      (l) => l.trigger_type === trigger && new Date(l.sent_at).getTime() >= cutoff
    );
  };

  for (const [userId, userSubs] of subsByUser.entries()) {
    if (notifiedTodaySet.has(userId)) {
      skippedCount++;
      continue;
    }
    const recentlyNotified = userSubs.some(
      (s) => s.last_notified_at && toISTDateKey(s.last_notified_at) === todayIST
    );
    if (recentlyNotified) {
      skippedCount++;
      continue;
    }

    const lastActiveMs = lastActiveMsMap.get(userId) ?? 0;
    const inactiveHours = lastActiveMs > 0 ? (nowMs - lastActiveMs) / 3600000 : 25;

    let chosenTrigger: NotificationTrigger | null = null;
    let targetUrlOverride: string | null = null;

    if (inactiveHours >= 7 * 24) {
      if (!hasRecentTrigger(userId, "inactive_7d", 3)) chosenTrigger = "inactive_7d";
    } else if (inactiveHours >= 5 * 24) {
      if (!hasRecentTrigger(userId, "inactive_5d", 2)) chosenTrigger = "inactive_5d";
    } else if (inactiveHours >= 72) {
      if (!hasRecentTrigger(userId, "inactive_72h", 1)) chosenTrigger = "inactive_72h";
    } else if (inactiveHours >= 48) {
      if (!hasRecentTrigger(userId, "inactive_48h", 1)) chosenTrigger = "inactive_48h";
    } else if (inactiveHours >= 24) {
      chosenTrigger = "inactive_24h";
    } else {
      const unfinishedId = unfinishedTestMap.get(userId);
      const acc = accStatsMap.get(userId);
      const improvedAccuracy =
        acc &&
        acc.thisWeekTotal >= 5 &&
        acc.prevWeekTotal >= 5 &&
        acc.thisWeekCorrect / acc.thisWeekTotal - acc.prevWeekCorrect / acc.prevWeekTotal >= 0.05;

      if (unfinishedId && !hasRecentTrigger(userId, "unfinished_test", 2)) {
        chosenTrigger = "unfinished_test";
        targetUrlOverride = `/tests/${unfinishedId}`;
      } else if (improvedAccuracy && !hasRecentTrigger(userId, "accuracy_improvement", 6)) {
        chosenTrigger = "accuracy_improvement";
      } else if (!recentMockUsers.has(userId) && !hasRecentTrigger(userId, "new_mock_test", 6)) {
        chosenTrigger = "new_mock_test";
      } else if (!solvedTodaySet.has(userId) && !hasRecentTrigger(userId, "daily_mission", 1)) {
        chosenTrigger = "daily_mission";
      }
    }

    if (!chosenTrigger) {
      skippedCount++;
      continue;
    }

    eligibleUsers++;

    const primarySub = userSubs[0];
    const buddyId = normalizeBuddyId(primarySub.buddy_id || buddyHintMap.get(userId));
    const lastLog = lastLogByUser.get(userId);
    const excludeVariant =
      lastLog && lastLog.trigger_type === chosenTrigger ? lastLog.variant_index : null;
    const seedIndex = (recentLogsByUser.get(userId)?.length ?? 0) + now.getUTCDate();
    const profile = userProfileMap.get(userId);

    const copy = pickNotificationCopy({
      trigger: chosenTrigger,
      buddyId,
      exam: profile?.exam,
      seedIndex,
      excludeVariantIndex: excludeVariant,
      targetUrl: targetUrlOverride,
    });

    if (dryRun) {
      items.push({
        userId,
        trigger: chosenTrigger,
        buddyId: copy.buddyId,
        buddyName: copy.buddyName,
        variantIndex: copy.variantIndex,
        title: copy.title,
        body: copy.body,
        url: copy.url,
        status: "dry_run",
      });
      continue;
    }

    const { data: insertedLog, error: logErr } = await sb
      .from("pwa_notifications_log")
      .insert({
        user_id: userId,
        subscription_id: primarySub.id,
        trigger_type: chosenTrigger,
        variant_index: copy.variantIndex,
        buddy_id: copy.buddyId,
        buddy_name: copy.buddyName,
        title: copy.title,
        body: copy.body,
        target_url: copy.url,
        status: "sent",
        sent_day_ist: todayIST,
        sent_at: now.toISOString(),
      })
      .select("id")
      .single();

    if (logErr) {
      skippedCount++;
      continue;
    }

    const notificationId = insertedLog.id as string;
    const payloadStr = JSON.stringify({
      title: copy.title,
      body: copy.body,
      url: copy.url,
      notificationId,
      tag: `rookie-${chosenTrigger}`,
    });

    let delivered = false;
    let lastErrorMsg = "";

    for (const sub of userSubs) {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payloadStr,
          { TTL: 60 * 60 * 12 }
        );
        delivered = true;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        lastErrorMsg = err instanceof Error ? err.message : String(err);
        if (statusCode === 404 || statusCode === 410) {
          deactivatedCount++;
          await sb
            .from("pwa_push_subscriptions")
            .update({ active: false, updated_at: now.toISOString() })
            .eq("id", sub.id);
        }
      }
    }

    if (delivered) {
      sentCount++;
      await sb
        .from("pwa_push_subscriptions")
        .update({ last_notified_at: now.toISOString(), updated_at: now.toISOString() })
        .eq("user_id", userId)
        .eq("active", true);

      items.push({
        userId,
        trigger: chosenTrigger,
        buddyId: copy.buddyId,
        buddyName: copy.buddyName,
        variantIndex: copy.variantIndex,
        title: copy.title,
        body: copy.body,
        url: copy.url,
        status: "sent",
      });
    } else {
      failedCount++;
      await sb
        .from("pwa_notifications_log")
        .update({ status: "failed", error_msg: lastErrorMsg.slice(0, 300) })
        .eq("id", notificationId);

      items.push({
        userId,
        trigger: chosenTrigger,
        buddyId: copy.buddyId,
        buddyName: copy.buddyName,
        variantIndex: copy.variantIndex,
        title: copy.title,
        body: copy.body,
        url: copy.url,
        status: "failed",
        reason: lastErrorMsg,
      });
    }
  }

  return {
    ok: true,
    dryRun,
    todayIST,
    totalActiveSubscribers: subs.length,
    eligibleUsers,
    sentCount,
    failedCount,
    skippedCount,
    deactivatedCount,
    items: items.slice(0, 100),
  };
}
