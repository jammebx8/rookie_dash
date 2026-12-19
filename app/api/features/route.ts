/**
 * /api/features
 *
 * Supports:
 *   ?segment=all | free | paid (default: all)
 *
 * Queries public.analytics_events to answer:
 *   feature_counts        — unique students + event count per (feature, event)
 *   repeat_feature_usage  — which features are used repeatedly (2+ days)
 *   solution_read         — avg / p50 / p90 duration_ms on 'solution_read' events
 *   test_funnel           — created → started → completed vs abandoned
 *   activation_funnel     — hit threshold in session 1
 *   daily_events          — 30-day sparkline of total events per day
 *   top_chapters          — chapters most opened in question_viewer / practice
 */
import { NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchPaginatedSince, fetchUnifiedActiveEvents, isActiveFeatureEvent } from "@/lib/activity";
import { computeBuddyUsage, type BuddyUsageSummary } from "@/lib/buddyUsage";

export const dynamic = "force-dynamic";

interface FeatureCount {
  feature:         string;
  event_name:      string;
  event_count:     number;
  unique_students: number;
}

interface RepeatFeatureUsage {
  feature:          string;
  totalStudents:    number;
  repeatStudents:   number;   // used on 2+ days
  repeatRate:       number;   // %
  totalEvents:      number;
  avgEventsPerUser: number;
}

interface SolutionStat {
  feature:       string;
  count:         number;
  avg_ms:        number;
  p50_ms:        number;
  p90_ms:        number;
  pct_over_10s:  number;   // % who spent > 10 s reading
}

interface TestFunnel {
  created:       number;
  started:       number;
  completed:     number;
  abandoned:     number;
  start_rate:    number;   // started / created %
  complete_rate: number;   // completed / started %
  abandon_rate:  number;   // abandoned / started %
}

interface ActivationData {
  total_students:   number;
  activated:        number;   // hit threshold in first session
  activation_rate:  number;
  threshold:        string;
}

export interface ImpactMetrics {
  dailyPractice: {
    started_users: number;
    completed_users: number;
    completion_rate: number;
    total_answers: number;
  };
  questionViewer: {
    unique_users: number;
    total_answers: number;
    solutions_viewed: number;
    similar_attempted: number;
  };
  retentionImpact: {
    repeat_daily_practice_users: number;
    daily_practice_repeat_rate: number;
  };
  weakTopicSolving: {
    questions_answered: number;
    unique_users: number;
    repeat_users: number;
    repeat_rate: number;
    accuracy_rate: number;
    genuine_attempts: number;
    guessed_attempts: number;
    avg_time_sec: number;
    drills_started: number;
    drill_users: number;
    top_topics: { topic: string; chapter: string; count: number; accuracy_pct: number | null }[];
  };
  compete: {
    clicked_count: number;
    clicked_users: number;
    matchmaking_started: number;
    matches_made: number;
    matches_started: number;
    matches_completed: number;
    completion_rate: number;
    total_questions_answered: number;
    rematch_count: number;
    unique_players: number;
    repeat_players: number;
    repeat_rate: number;
    retention_lift: number;
  };
  insights: {
    page_views: number;
    unique_viewers: number;
    repeat_viewers: number;
    repeat_rate: number;
    views_7d: number;
    cta_clicked: number;
    cta_users: number;
    drills_started: number;
    drill_users: number;
    filters_used: number;
    refreshes: number;
    questions_answered: number;
  };
}

export interface FeaturesData {
  segment:               string;
  feature_counts:        FeatureCount[];
  repeat_feature_usage:  RepeatFeatureUsage[];
  solution_stats:        SolutionStat[];
  test_funnel:           TestFunnel;
  activation:            ActivationData;
  impact_metrics?:       ImpactMetrics;
  daily_events:          { date: string; label: string; count: number }[];
  top_chapters:          { chapter: string; subject: string; opens: number }[];
  buddy_usage?:          BuddyUsageSummary;
  error?:                string;
}

async function fetchAllAnalyticsEvents(
  sb: ReturnType<typeof createServerSupabaseClient>,
  iso30: string
): Promise<Record<string, unknown>[]> {
  const PAGE_SIZE = 1000;

  // 1. Fetch first batch and exact total count
  const firstRes = await sb
    .from("analytics_events")
    .select(
      "student_id, session_id, event_name, feature, subject, chapter, duration_ms, ts, question_id, metadata",
      { count: "exact" }
    )
    .gte("ts", iso30)
    .order("ts", { ascending: false })
    .range(0, PAGE_SIZE - 1);

  if (firstRes.error) {
    console.error("[features] Error fetching analytics_events first page:", firstRes.error);
    return [];
  }

  const allEvents = [...(firstRes.data ?? [])] as Record<string, unknown>[];
  const total = firstRes.count ?? allEvents.length;

  // 2. Fetch remaining pages in parallel if total exceeds PAGE_SIZE
  if (total > PAGE_SIZE) {
    const promises = [];
    const MAX_EVENTS = 50_000;
    for (let from = PAGE_SIZE; from < total && from < MAX_EVENTS; from += PAGE_SIZE) {
      promises.push(
        sb
          .from("analytics_events")
          .select("student_id, session_id, event_name, feature, subject, chapter, duration_ms, ts, question_id, metadata")
          .gte("ts", iso30)
          .order("ts", { ascending: false })
          .range(from, from + PAGE_SIZE - 1)
      );
    }

    const results = await Promise.all(promises);
    for (const r of results) {
      if (r.data) {
        allEvents.push(...(r.data as Record<string, unknown>[]));
      }
    }
  }

  return allEvents;
}

export async function GET(req: NextRequest) {
  try {
    const sb = createServerSupabaseClient();
    const { searchParams } = new URL(req.url);
    const segment = (searchParams.get("segment") ?? "all").toLowerCase(); // all | free | paid

    const thirtyDaysAgo = new Date(Date.now() - 29 * 86_400_000);
    thirtyDaysAgo.setHours(0, 0, 0, 0);
    const iso30 = thirtyDaysAgo.toISOString();

    // ── Fetch paid users for segmentation + all events in parallel ──────────
    const [rawAllEvents, solutionRes, testRes, entRes, ordersRes, testAttemptsRes, testAnswersRes, unifiedRes] = await Promise.all([
      fetchAllAnalyticsEvents(sb, iso30),

      fetchPaginatedSince<{ student_id: string | null; feature: string | null; duration_ms: number | null }>(
        sb,
        "analytics_events",
        "student_id, feature, duration_ms",
        "ts",
        undefined,
        20_000,
        (q) => q.eq("event_name", "solution_read").not("duration_ms", "is", null)
      ),

      fetchPaginatedSince<{ student_id: string | null; event_name: string; test_id: string | null }>(
        sb,
        "analytics_events",
        "student_id, event_name, test_id",
        "ts",
        undefined,
        20_000,
        (q) => q.in("event_name", ["test_created", "test_started", "test_completed", "test_abandoned"])
      ),

      sb.from("entitlements").select("user_id, access_until").limit(10_000),
      sb.from("orders").select("user_id, status").limit(10_000),
      fetchPaginatedSince<{ id: string; user_id: string | null; config: Record<string, unknown> | null }>(
        sb,
        "test_attempts",
        "id, user_id, config",
        "created_at",
        undefined,
        50_000
      ),
      fetchPaginatedSince<{ attempt_id: string; q_status: string; updated_at: string }>(
        sb,
        "test_answers",
        "attempt_id, q_status, updated_at",
        "updated_at",
        iso30,
        50_000,
        (q) => q.in("q_status", ["answered", "marked_answered"])
      ),
      fetchUnifiedActiveEvents(sb, iso30),
    ]);

    const nowIso = new Date().toISOString();
    const paidUserIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidUserIds.add(o.user_id as string);
    });

    // ── Filter events by Free vs Paid segment ────────────────────────────────
    const filterBySegment = (e: Record<string, unknown>) => {
      const sid = (e.student_id as string | null) ?? "";
      if (segment === "paid") return paidUserIds.has(sid);
      if (segment === "free") return !paidUserIds.has(sid);
      return true;
    };

    const allEvents  = rawAllEvents.filter(filterBySegment);
    const solEvents  = ((solutionRes.data ?? []) as Record<string, unknown>[]).filter(filterBySegment);
    const testEvents = ((testRes.data ?? []) as Record<string, unknown>[]).filter(filterBySegment);

    // ── 1. Feature × event counts ─────────────────────────────────────────────
    type CountKey = string; // `${feature}::${event_name}`
    const countMap = new Map<CountKey, { events: number; students: Set<string> }>();

    for (const e of allEvents) {
      const feat  = (e.feature    as string | null) ?? "unknown";
      const evt   = (e.event_name as string)        ?? "unknown";
      const sid   = (e.student_id as string | null) ?? "";
      // Custom Test and Mock Test question_answered counts come authoritatively from test_answers below
      if ((feat === "custom_test" || feat === "mock_test") && evt === "question_answered") continue;
      const key   = `${feat}::${evt}`;
      if (!countMap.has(key)) countMap.set(key, { events: 0, students: new Set() });
      const bucket = countMap.get(key)!;
      bucket.events++;
      if (sid) bucket.students.add(sid);
    }

    // Authoritative deduplicated question_answered counts for custom_test & mock_test
    const testAttemptMap = new Map<string, { userId: string; isPyq: boolean }>();
    for (const ta of testAttemptsRes.data) {
      if (!ta.user_id) continue;
      testAttemptMap.set(ta.id, { userId: ta.user_id, isPyq: Boolean(ta.config?.isPyq) });
    }
    const testRepeatEvents: { feature: string; student_id: string; ts: string }[] = [];
    for (const ans of testAnswersRes.data) {
      if (ans.q_status !== "answered" && ans.q_status !== "marked_answered") continue;
      const parent = testAttemptMap.get(ans.attempt_id);
      if (!parent) continue;
      if (segment === "paid" && !paidUserIds.has(parent.userId)) continue;
      if (segment === "free" && paidUserIds.has(parent.userId)) continue;
      const feat = parent.isPyq ? "mock_test" : "custom_test";
      const key = `${feat}::question_answered`;
      if (!countMap.has(key)) countMap.set(key, { events: 0, students: new Set() });
      const bucket = countMap.get(key)!;
      bucket.events++;
      bucket.students.add(parent.userId);
      testRepeatEvents.push({ feature: feat, student_id: parent.userId, ts: ans.updated_at });
    }

    const feature_counts: FeatureCount[] = [];
    countMap.forEach((v, k) => {
      const [feature, event_name] = k.split("::");
      feature_counts.push({
        feature,
        event_name,
        event_count:     v.events,
        unique_students: v.students.size,
      });
    });
    feature_counts.sort((a, b) => b.event_count - a.event_count);

    // ── 2. Repeat Feature Usage Analysis ──────────────────────────────────────
    // For each feature, compute how many users engaged with it on 2+ distinct calendar days
    const featUserDays = new Map<string, Map<string, Set<string>>>(); // feature -> student_id -> Set of days
    const featEventCounts = new Map<string, number>();

    for (const e of allEvents) {
      const feat = (e.feature as string | null);
      const evt  = (e.event_name as string | null);
      const dur  = (e.duration_ms as number | null);
      const sid  = (e.student_id as string | null);
      const ts   = (e.ts as string | null);
      if (!feat || feat === "revision" || !sid || !ts) continue;
      if (!isActiveFeatureEvent(evt, dur)) continue;

      const day = ts.slice(0, 10);
      if (!featUserDays.has(feat)) featUserDays.set(feat, new Map());
      const userMap = featUserDays.get(feat)!;
      if (!userMap.has(sid)) userMap.set(sid, new Set());
      userMap.get(sid)!.add(day);

      featEventCounts.set(feat, (featEventCounts.get(feat) ?? 0) + 1);
    }

    for (const te of testRepeatEvents) {
      const day = te.ts.slice(0, 10);
      if (!featUserDays.has(te.feature)) featUserDays.set(te.feature, new Map());
      const userMap = featUserDays.get(te.feature)!;
      if (!userMap.has(te.student_id)) userMap.set(te.student_id, new Set());
      userMap.get(te.student_id)!.add(day);
      featEventCounts.set(te.feature, (featEventCounts.get(te.feature) ?? 0) + 1);
    }

    const repeat_feature_usage: RepeatFeatureUsage[] = [];
    featUserDays.forEach((users, feat) => {
      const totalStudents = users.size;
      const repeatStudents = [...users.values()].filter((days) => days.size > 1).length;
      const totalEvents = featEventCounts.get(feat) ?? 0;
      repeat_feature_usage.push({
        feature: feat,
        totalStudents,
        repeatStudents,
        repeatRate: totalStudents > 0 ? Math.round((repeatStudents / totalStudents) * 100) : 0,
        totalEvents,
        avgEventsPerUser: totalStudents > 0 ? Number((totalEvents / totalStudents).toFixed(1)) : 0,
      });
    });
    repeat_feature_usage.sort((a, b) => b.totalStudents - a.totalStudents);

    // ── 3. Solution read stats ─────────────────────────────────────────────────
    type SolBucket = { feat: string; durations: number[] };
    const solMap = new Map<string, SolBucket>();
    for (const e of solEvents) {
      const feat = (e.feature as string | null) ?? "unknown";
      const ms   = e.duration_ms as number;
      if (!solMap.has(feat)) solMap.set(feat, { feat, durations: [] });
      solMap.get(feat)!.durations.push(ms);
    }

    const solution_stats: SolutionStat[] = [];
    solMap.forEach(({ feat, durations }) => {
      if (durations.length === 0) return;
      durations.sort((a, b) => a - b);
      const avg    = Math.round(durations.reduce((s, n) => s + n, 0) / durations.length);
      const p50    = durations[Math.floor(durations.length * 0.5)] ?? 0;
      const p90    = durations[Math.floor(durations.length * 0.9)] ?? 0;
      const over10 = durations.filter(d => d >= 10_000).length;
      solution_stats.push({
        feature:      feat,
        count:        durations.length,
        avg_ms:       avg,
        p50_ms:       p50,
        p90_ms:       p90,
        pct_over_10s: Math.round((over10 / durations.length) * 100),
      });
    });

    // ── 4. Test funnel ────────────────────────────────────────────────────────
    const testByName: Record<string, Set<string>> = {
      test_created:   new Set(),
      test_started:   new Set(),
      test_completed: new Set(),
      test_abandoned: new Set(),
    };
    for (const e of testEvents) {
      const name = e.event_name as string;
      const id   = (e.test_id as string | null) ?? (e.student_id as string | null) ?? "";
      if (testByName[name]) testByName[name].add(id);
    }
    const created   = testByName.test_created.size;
    const started   = testByName.test_started.size;
    const completed = testByName.test_completed.size;
    const abandoned = testByName.test_abandoned.size;

    const test_funnel: TestFunnel = {
      created,
      started,
      completed,
      abandoned,
      start_rate:    created   > 0 ? Math.round((started   / created)   * 100) : 0,
      complete_rate: started   > 0 ? Math.round((completed / started)   * 100) : 0,
      abandon_rate:  started   > 0 ? Math.round((abandoned / started)   * 100) : 0,
    };

    // ── 5. Activation analysis ────────────────────────────────────────────────
    type SessionKey = string;
    const sessionMap = new Map<SessionKey, { answered: number; correct: number; student: string }>();

    for (const e of allEvents) {
      const sid  = (e.student_id as string | null);
      const sess = (e.session_id as string | null);
      const evt  = (e.event_name as string | null);
      const feat = (e.feature as string | null);
      const meta = (e.metadata as Record<string, unknown> | null) ?? {};
      if (!sid || !sess) continue;
      const key = `${sid}::${sess}`;

      if (evt === "question_answered" || evt === "compete_question_answered" || evt === "insights_question_answered") {
        if (!sessionMap.has(key)) sessionMap.set(key, { answered: 0, correct: 0, student: sid });
        sessionMap.get(key)!.answered++;
        if ((evt === "compete_question_answered" || evt === "insights_question_answered" || feat === "compete" || feat === "similar") && meta.correct === true) {
          sessionMap.get(key)!.correct++;
        }
      }
      if (evt === "question_correct") {
        if (!sessionMap.has(key)) sessionMap.set(key, { answered: 0, correct: 0, student: sid });
        sessionMap.get(key)!.correct++;
      }
    }

    const studentFirstSession = new Map<string, string>();
    for (const e of allEvents) {
      const sid  = (e.student_id as string | null);
      const sess = (e.session_id as string | null);
      if (!sid || !sess) continue;
      if (!studentFirstSession.has(sid)) studentFirstSession.set(sid, sess);
    }

    let activated = 0;
    const total_students = studentFirstSession.size;

    studentFirstSession.forEach((firstSess, student) => {
      const key  = `${student}::${firstSess}`;
      const data = sessionMap.get(key);
      if (data && data.answered >= 3 && data.correct >= 1) activated++;
    });

    const activation: ActivationData = {
      total_students,
      activated,
      activation_rate: total_students > 0 ? Math.round((activated / total_students) * 100) : 0,
      threshold:       "≥ 3 questions answered + ≥ 1 correct in first session",
    };

    // ── 6. Daily events sparkline (30 days) ───────────────────────────────────
    const dayBuckets: Record<string, number> = {};
    for (const e of allEvents) {
      const day = (e.ts as string).slice(0, 10);
      dayBuckets[day] = (dayBuckets[day] ?? 0) + 1;
    }
    const daily_events = Array.from({ length: 30 }, (_, i) => {
      const d   = new Date(Date.now() - (29 - i) * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      return {
        date:  key,
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
        count: dayBuckets[key] ?? 0,
      };
    });

    // ── 7. Top chapters ───────────────────────────────────────────────────────
    const chapMap = new Map<string, { chapter: string; subject: string; opens: number }>();
    for (const e of allEvents) {
      const evt = e.event_name as string;
      if (evt !== "question_answered" && evt !== "compete_question_answered" && evt !== "insights_question_answered") continue;
      if (!e.chapter) continue;
      const ch  = e.chapter as string;
      const sub = (e.subject as string | null) ?? "";
      const key = `${sub}::${ch}`;
      if (!chapMap.has(key)) chapMap.set(key, { chapter: ch, subject: sub, opens: 0 });
      chapMap.get(key)!.opens++;
    }
    const top_chapters = [...chapMap.values()]
      .sort((a, b) => b.opens - a.opens)
      .slice(0, 20);

    // ── 8. Impact metrics (Daily Practice & Unrestricted Question Viewer) ──
    const dpStartedStudents = new Set<string>();
    const dpCompletedStudents = new Set<string>();
    let dpTotalAnswers = 0;

    const qvStudents = new Set<string>();
    let qvTotalAnswers = 0;
    let qvSolutionsViewed = 0;
    let similarAttemptedCount = 0;

    for (const e of allEvents) {
      const evt = (e.event_name as string) ?? "";
      const feat = (e.feature as string) ?? "";
      const sid = (e.student_id as string) ?? "";

      if (feat === "daily_practice") {
        if (evt === "daily_practice_started" && sid) dpStartedStudents.add(sid);
        if (evt === "daily_practice_completed" && sid) dpCompletedStudents.add(sid);
        if (evt === "question_answered") dpTotalAnswers++;
      }

      if (feat === "question_viewer") {
        if (sid) qvStudents.add(sid);
        if (evt === "question_answered") qvTotalAnswers++;
        if (evt === "solution_viewed") qvSolutionsViewed++;
      }

      if (feat === "similar" && evt === "question_answered") {
        similarAttemptedCount++;
      }
    }

    const dpRepeat = repeat_feature_usage.find(r => r.feature === "daily_practice");

    // ── Weak Topic Question Solving (Insights Targeted Practice) ──────────────
    const wtUserDays = new Map<string, Set<string>>();
    const wtDrillUsers = new Set<string>();
    const wtTopicAgg = new Map<string, { topic: string; chapter: string; count: number; known: number; correct: number }>();
    let wtQuestionsAnswered = 0;
    let wtDrillsStarted = 0;
    let wtCorrectKnown = 0;
    let wtCorrectTrue = 0;
    let wtGenuineAttempts = 0;
    let wtGuessedAttempts = 0;
    let wtDurationSumMs = 0;
    let wtDurationCount = 0;

    for (const e of allEvents) {
      const evt = (e.event_name as string) ?? "";
      const feat = (e.feature as string) ?? "";
      const sid = (e.student_id as string) ?? "";
      const ts = (e.ts as string) ?? "";
      const meta = (e.metadata as Record<string, unknown> | null) ?? {};

      if (evt === "insights_drill_started") {
        wtDrillsStarted++;
        if (sid) wtDrillUsers.add(sid);
      }

      const isWeakTopicAnswer =
        evt === "insights_question_answered" ||
        (feat === "insights" && evt === "question_answered");

      if (!isWeakTopicAnswer) continue;

      wtQuestionsAnswered++;
      if (sid && ts) {
        if (!wtUserDays.has(sid)) wtUserDays.set(sid, new Set());
        wtUserDays.get(sid)!.add(ts.slice(0, 10));
      }

      if (typeof meta.correct === "boolean") {
        wtCorrectKnown++;
        if (meta.correct) wtCorrectTrue++;
      }

      const durMs = typeof e.duration_ms === "number" && e.duration_ms > 0 ? e.duration_ms : null;
      if (durMs !== null) {
        wtDurationSumMs += durMs;
        wtDurationCount++;
      }
      const isGuessed =
        typeof meta.is_guessed === "boolean"
          ? meta.is_guessed
          : durMs !== null
          ? durMs < 6000
          : false;
      if (isGuessed) wtGuessedAttempts++;
      else wtGenuineAttempts++;

      const topicLabel =
        typeof meta.topic === "string" && meta.topic.trim()
          ? meta.topic.trim()
          : ((e.chapter as string | null)?.trim() || "Targeted Weak Topic");
      const chapLabel = (e.chapter as string | null)?.trim() || "General";
      const tKey = `${chapLabel}::${topicLabel}`;
      if (!wtTopicAgg.has(tKey)) {
        wtTopicAgg.set(tKey, { topic: topicLabel, chapter: chapLabel, count: 0, known: 0, correct: 0 });
      }
      const bucket = wtTopicAgg.get(tKey)!;
      bucket.count++;
      if (typeof meta.correct === "boolean") {
        bucket.known++;
        if (meta.correct) bucket.correct++;
      }
    }

    const wtUniqueUsers = wtUserDays.size;
    const wtRepeatUsers = [...wtUserDays.values()].filter((days) => days.size > 1).length;
    const wtRepeatRate = wtUniqueUsers > 0 ? Math.round((wtRepeatUsers / wtUniqueUsers) * 100) : 0;
    const wtAccuracyRate = wtCorrectKnown > 0 ? Math.round((wtCorrectTrue / wtCorrectKnown) * 100) : 0;
    const wtAvgTimeSec = wtDurationCount > 0 ? Math.round(wtDurationSumMs / wtDurationCount / 1000) : 0;
    const wtTopTopics = [...wtTopicAgg.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
      .map((t) => ({
        topic: t.topic,
        chapter: t.chapter,
        count: t.count,
        accuracy_pct: t.known > 0 ? Math.round((t.correct / t.known) * 100) : null,
      }));

    // ── Compete 1v1 Battle System Metrics ──────────────────────────────────────
    const competeClickUsers = new Set<string>();
    let competeClickCount = 0;
    let competeMatchmakingStarted = 0;
    let competeMatchesMade = 0;
    let competeMatchesStarted = 0;
    let competeMatchesCompleted = 0;
    let competeQuestionsAnswered = 0;
    let competeRematchCount = 0;
    const competePlayerDays = new Map<string, Set<string>>();

    for (const e of allEvents) {
      const evt = (e.event_name as string) ?? "";
      const feat = (e.feature as string) ?? "";
      const sid = (e.student_id as string) ?? "";
      const ts = (e.ts as string) ?? "";

      const isCompete = feat === "compete" || evt.startsWith("compete_");
      if (!isCompete) continue;

      if (evt === "compete_button_clicked") {
        competeClickCount++;
        if (sid) competeClickUsers.add(sid);
      }
      if (evt === "compete_matchmaking_started") competeMatchmakingStarted++;
      if (evt === "compete_match_made") competeMatchesMade++;
      if (evt === "compete_match_started") competeMatchesStarted++;
      if (evt === "compete_match_completed") competeMatchesCompleted++;
      if (evt === "compete_question_answered" || (feat === "compete" && evt === "question_answered")) {
        competeQuestionsAnswered++;
      }
      if (evt === "compete_rematch_clicked") competeRematchCount++;

      if (sid && ts) {
        if (!competePlayerDays.has(sid)) competePlayerDays.set(sid, new Set());
        competePlayerDays.get(sid)!.add(ts.slice(0, 10));
      }
    }

    const competeUniquePlayers = competePlayerDays.size;
    const competeRepeatPlayers = [...competePlayerDays.values()].filter(days => days.size > 1).length;
    const competeRepeatRate = competeUniquePlayers > 0
      ? Math.round((competeRepeatPlayers / competeUniquePlayers) * 100)
      : 0;

    // Platform baseline repeat rate across ALL 7 features (filtered by segment)
    const allUserDays = new Map<string, Set<string>>();
    for (const ev of unifiedRes.events) {
      if (segment === "paid" && !paidUserIds.has(ev.uid)) continue;
      if (segment === "free" && paidUserIds.has(ev.uid)) continue;
      if (!allUserDays.has(ev.uid)) allUserDays.set(ev.uid, new Set());
      allUserDays.get(ev.uid)!.add(ev.day);
    }
    for (const te of testRepeatEvents) {
      if (!allUserDays.has(te.student_id)) allUserDays.set(te.student_id, new Set());
      allUserDays.get(te.student_id)!.add(te.ts.slice(0, 10));
    }
    const allUniqueUsers = allUserDays.size;
    const allRepeatUsers = [...allUserDays.values()].filter(days => days.size > 1).length;
    const baselineRepeatRate = allUniqueUsers > 0
      ? Math.round((allRepeatUsers / allUniqueUsers) * 100)
      : 0;
    const retentionLift = competeUniquePlayers > 0 ? competeRepeatRate - baselineRepeatRate : 0;

    const competeCompletionRate = competeMatchesStarted > 0
      ? Math.round((competeMatchesCompleted / competeMatchesStarted) * 100)
      : 0;

    // ── Insights Feature Usage (Performance Insights page + targeted drills) ──
    const insViewers = new Set<string>();
    const insViewerDays = new Map<string, Set<string>>();
    const insCtaUsers = new Set<string>();
    const insDrillUsers = new Set<string>();
    let insPageViews = 0;
    let insViews7d = 0;
    let insCtaClicked = 0;
    let insDrillsStarted = 0;
    let insFiltersUsed = 0;
    let insRefreshes = 0;
    let insQuestionsAnswered = 0;

    const sevenDaysAgoMs = Date.now() - 7 * 86_400_000;

    for (const e of allEvents) {
      const evt = (e.event_name as string) ?? "";
      const feat = (e.feature as string) ?? "";
      if (feat !== "insights" && !evt.startsWith("insights_")) continue;

      const sid = (e.student_id as string) ?? "";
      const ts = (e.ts as string) ?? "";

      if (evt === "insights_page_viewed") {
        insPageViews++;
        if (ts && new Date(ts).getTime() >= sevenDaysAgoMs) insViews7d++;
        if (sid) {
          insViewers.add(sid);
          if (ts) {
            if (!insViewerDays.has(sid)) insViewerDays.set(sid, new Set());
            insViewerDays.get(sid)!.add(ts.slice(0, 10));
          }
        }
      }
      if (evt === "insights_cta_clicked") {
        insCtaClicked++;
        if (sid) insCtaUsers.add(sid);
      }
      if (evt === "insights_drill_started") {
        insDrillsStarted++;
        if (sid) insDrillUsers.add(sid);
      }
      if (evt === "insights_filter_used") insFiltersUsed++;
      if (evt === "insights_refreshed") insRefreshes++;
      if (evt === "insights_question_answered") insQuestionsAnswered++;
    }

    const insUniqueViewers = insViewers.size;
    const insRepeatViewers = [...insViewerDays.values()].filter((days) => days.size > 1).length;
    const insightsImpact = {
      page_views: insPageViews,
      unique_viewers: insUniqueViewers,
      repeat_viewers: insRepeatViewers,
      repeat_rate: insUniqueViewers > 0 ? Math.round((insRepeatViewers / insUniqueViewers) * 100) : 0,
      views_7d: insViews7d,
      cta_clicked: insCtaClicked,
      cta_users: insCtaUsers.size,
      drills_started: insDrillsStarted,
      drill_users: insDrillUsers.size,
      filters_used: insFiltersUsed,
      refreshes: insRefreshes,
      questions_answered: insQuestionsAnswered,
    };

    const impact_metrics: ImpactMetrics = {
      dailyPractice: {
        started_users: dpStartedStudents.size,
        completed_users: dpCompletedStudents.size,
        completion_rate: dpStartedStudents.size > 0 ? Math.round((dpCompletedStudents.size / dpStartedStudents.size) * 100) : 0,
        total_answers: dpTotalAnswers,
      },
      questionViewer: {
        unique_users: qvStudents.size,
        total_answers: qvTotalAnswers,
        solutions_viewed: qvSolutionsViewed,
        similar_attempted: similarAttemptedCount,
      },
      retentionImpact: {
        repeat_daily_practice_users: dpRepeat?.repeatStudents ?? 0,
        daily_practice_repeat_rate: dpRepeat?.repeatRate ?? 0,
      },
      weakTopicSolving: {
        questions_answered: wtQuestionsAnswered,
        unique_users: wtUniqueUsers,
        repeat_users: wtRepeatUsers,
        repeat_rate: wtRepeatRate,
        accuracy_rate: wtAccuracyRate,
        genuine_attempts: wtGenuineAttempts,
        guessed_attempts: wtGuessedAttempts,
        avg_time_sec: wtAvgTimeSec,
        drills_started: wtDrillsStarted,
        drill_users: wtDrillUsers.size,
        top_topics: wtTopTopics,
      },
      compete: {
        clicked_count: competeClickCount,
        clicked_users: competeClickUsers.size,
        matchmaking_started: competeMatchmakingStarted,
        matches_made: competeMatchesMade,
        matches_started: competeMatchesStarted,
        matches_completed: competeMatchesCompleted,
        completion_rate: competeCompletionRate,
        total_questions_answered: competeQuestionsAnswered,
        rematch_count: competeRematchCount,
        unique_players: competeUniquePlayers,
        repeat_players: competeRepeatPlayers,
        repeat_rate: competeRepeatRate,
        retention_lift: retentionLift,
      },
      insights: insightsImpact,
    };

    const buddy_usage = await computeBuddyUsage(sb, {
      userFilter:
        segment === "paid"
          ? (uid) => paidUserIds.has(uid)
          : segment === "free"
          ? (uid) => !paidUserIds.has(uid)
          : undefined,
    });

    return Response.json({
      segment,
      feature_counts,
      repeat_feature_usage,
      solution_stats,
      test_funnel,
      activation,
      impact_metrics,
      daily_events,
      top_chapters,
      buddy_usage,
    } satisfies FeaturesData);

  } catch (err) {
    console.error("[features]", err);
    return Response.json(
      {
        segment: "all",
        feature_counts: [], repeat_feature_usage: [], solution_stats: [], daily_events: [], top_chapters: [],
        test_funnel:    { created: 0, started: 0, completed: 0, abandoned: 0, start_rate: 0, complete_rate: 0, abandon_rate: 0 },
        activation:     { total_students: 0, activated: 0, activation_rate: 0, threshold: "" },
        error: String(err),
      } satisfies FeaturesData,
      { status: 200 },
    );
  }
}
