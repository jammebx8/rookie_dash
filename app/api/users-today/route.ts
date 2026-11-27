import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import { fetchUnifiedActiveEvents, fetchPaginatedSince, isActiveFeatureEvent } from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayISO = todayStart.toISOString();

    const [unifiedRes, activityRes, attemptsRes, testAnswersRes, testAttemptsRes, analyticsRes, sessionsRes] =
      await Promise.all([
        fetchUnifiedActiveEvents(sb, todayISO),
        sb
          .from("user_activity")
          .select("user_id, chapter_title, subject_name, time_spent_seconds, answered_at")
          .gte("answered_at", todayISO)
          .order("answered_at", { ascending: false })
          .limit(5000),
        sb
          .from("attempts")
          .select("student_id, time_taken_sec, created_at")
          .gte("created_at", todayISO)
          .limit(10000),
        fetchPaginatedSince<{ attempt_id: string; q_status: string; time_spent_seconds: number | null; updated_at: string }>(
          sb,
          "test_answers",
          "attempt_id, q_status, time_spent_seconds, updated_at",
          "updated_at",
          todayISO,
          10000
        ),
        sb
          .from("test_attempts")
          .select("id, user_id, title, created_at")
          .limit(5000),
        sb
          .from("analytics_events")
          .select("student_id, event_name, feature, chapter, subject, duration_ms, ts")
          .gte("ts", todayISO)
          .limit(10000),
        sb
          .from("user_recent_session")
          .select("user_id, chapter_title, subject_name, updated_at"),
      ]);

    const errors: Record<string, string> = { ...unifiedRes.errors };
    if (activityRes.error) errors.activity = activityRes.error.message;
    if (sessionsRes.error) errors.sessions = sessionsRes.error.message;

    const activityRows = activityRes.data ?? [];
    const attemptRows = attemptsRes.data ?? [];
    const testAnswerRows = testAnswersRes.data.filter(
      (a) => a.q_status === "answered" || a.q_status === "marked_answered"
    );
    const testAttemptMap = new Map(
      (testAttemptsRes.data ?? []).map((t) => [t.id as string, t])
    );
    const analyticsRows = analyticsRes.data ?? [];
    const sessionRows = sessionsRes.data ?? [];
    const sessionMap = new Map(sessionRows.map((r) => [r.user_id as string, r]));

    type UserAgg = {
      userId:        string;
      totalTimeSec:  number;
      questionCount: number;
      firstSeenAt:   string;
      lastSeenAt:    string;
      chapter:       string;
      subject:       string;
    };

    const userMap = new Map<string, UserAgg>();

    const ensureUser = (uid: string, ts: string, chapter = "—", subject = "—") => {
      const session = sessionMap.get(uid);
      if (!userMap.has(uid)) {
        userMap.set(uid, {
          userId:        uid,
          totalTimeSec:  0,
          questionCount: 0,
          firstSeenAt:   ts,
          lastSeenAt:    ts,
          chapter:       chapter !== "—" ? chapter : ((session?.chapter_title as string) ?? "—"),
          subject:       subject !== "—" ? subject : ((session?.subject_name as string) ?? "—"),
        });
      }
      const agg = userMap.get(uid)!;
      if (ts < agg.firstSeenAt) agg.firstSeenAt = ts;
      if (ts > agg.lastSeenAt) {
        agg.lastSeenAt = ts;
        if (chapter !== "—") agg.chapter = chapter;
        if (subject !== "—") agg.subject = subject;
      }
      return agg;
    };

    unifiedRes.events.forEach((ev) => {
      ensureUser(ev.uid, ev.ts);
    });

    activityRows.forEach((r) => {
      const uid = r.user_id as string | null;
      if (!uid) return;
      const agg = ensureUser(
        uid,
        r.answered_at as string,
        (r.chapter_title as string) ?? "—",
        (r.subject_name as string) ?? "—"
      );
      agg.totalTimeSec += (r.time_spent_seconds as number) ?? 0;
    });

    // Count questions from attempts, test_answers, and compete/similar
    attemptRows.forEach((a) => {
      const uid = a.student_id as string | null;
      if (!uid) return;
      const agg = ensureUser(uid, a.created_at as string);
      agg.questionCount += 1;
      if (typeof a.time_taken_sec === "number" && a.time_taken_sec > 0 && agg.totalTimeSec === 0) {
        agg.totalTimeSec += a.time_taken_sec;
      }
    });

    testAnswerRows.forEach((ta) => {
      const parent = testAttemptMap.get(ta.attempt_id);
      const uid = parent?.user_id as string | undefined;
      if (!uid) return;
      const agg = ensureUser(uid, ta.updated_at, (parent?.title as string) ?? "Test", "Tests");
      agg.questionCount += 1;
      agg.totalTimeSec += ta.time_spent_seconds ?? 0;
    });

    analyticsRows.forEach((ae) => {
      const uid = ae.student_id as string | null;
      if (!uid || !isActiveFeatureEvent(ae.event_name as string)) return;
      const agg = ensureUser(
        uid,
        ae.ts as string,
        (ae.chapter as string) ?? (ae.feature as string) ?? "—",
        (ae.subject as string) ?? "—"
      );
      if (
        ae.event_name === "compete_question_answered" ||
        (ae.feature === "compete" && ae.event_name === "question_answered") ||
        (ae.feature === "similar" && ae.event_name === "question_answered")
      ) {
        agg.questionCount += 1;
        if (typeof ae.duration_ms === "number" && ae.duration_ms > 0) {
          agg.totalTimeSec += Math.round(ae.duration_ms / 1000);
        }
      }
    });

    const rawUsers = Array.from(userMap.values()).sort(
      (a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime()
    );

    const profileMap = await getUserProfiles(rawUsers.map((u) => u.userId));

    const usersToday = rawUsers.map((u) => {
      const profile = profileMap.get(u.userId);
      return {
        userId:        u.userId,
        name:          profile?.name      ?? u.userId.slice(0, 8),
        email:         profile?.email     ?? "",
        avatarUrl:     profile?.avatarUrl ?? "",
        totalTimeSec:  u.totalTimeSec,
        questionCount: u.questionCount,
        firstSeenAt:   u.firstSeenAt,
        lastSeenAt:    u.lastSeenAt,
        chapter:       u.chapter,
        subject:       u.subject,
      };
    });

    const totalVisitors = usersToday.length;
    const avgDurationSec =
      totalVisitors > 0
        ? Math.round(
            usersToday.reduce((s, u) => s + u.totalTimeSec, 0) / totalVisitors
          )
        : 0;

    return Response.json({
      totalVisitors,
      avgDurationSec,
      usersToday,
      ...(Object.keys(errors).length > 0 ? { errors } : {}),
    });
  } catch (err) {
    console.error("[users-today]", err);
    return Response.json(
      {
        totalVisitors: 0,
        avgDurationSec: 0,
        usersToday: [],
        error: String(err),
        hint: "Check SUPABASE_SERVICE_ROLE_KEY in .env and restart the dev server.",
      },
      { status: 200 }
    );
  }
}
