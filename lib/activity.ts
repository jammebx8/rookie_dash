import { createServerSupabaseClient } from "@/lib/supabase";

export type FeatureKey =
  | "custom_test"
  | "mock_test"
  | "compete"
  | "daily_practice"
  | "question_viewer"
  | "practice"
  | "similar"
  | "insights";

export const FEATURE_META: Record<FeatureKey, { label: string; color: string; badge: string }> = {
  custom_test: {
    label: "Custom Tests",
    color: "bg-violet-500",
    badge: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/70 dark:text-violet-300 dark:border-violet-800/40",
  },
  mock_test: {
    label: "Mock Tests (PYQ)",
    color: "bg-amber-500",
    badge: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800/40",
  },
  compete: {
    label: "Compete (1v1)",
    color: "bg-rose-500",
    badge: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800/40",
  },
  daily_practice: {
    label: "Daily Practice",
    color: "bg-emerald-500",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800/40",
  },
  question_viewer: {
    label: "Question Viewer",
    color: "bg-indigo-500",
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800/40",
  },
  practice: {
    label: "Adaptive Practice",
    color: "bg-sky-500",
    badge: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800/40",
  },
  similar: {
    label: "Similar Questions",
    color: "bg-teal-500",
    badge: "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/70 dark:text-teal-300 dark:border-teal-800/40",
  },
  insights: {
    label: "Weak Topic Solving",
    color: "bg-fuchsia-500",
    badge: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/70 dark:text-fuchsia-300 dark:border-fuchsia-800/40",
  },
};

export const ALL_FEATURE_KEYS: FeatureKey[] = [
  "daily_practice",
  "question_viewer",
  "custom_test",
  "mock_test",
  "compete",
  "practice",
  "similar",
  "insights",
];

// Events that represent passive page loads, impressions, or mere question opens (NOT engagement).
const PASSIVE_EVENTS = new Set([
  "website_visit",
  "page_view",
  "page_leave",
  "session_started",
  "session_ended",
  "question_opened",
  "similar_shown",
  "recommendation_shown",
  "daily_practice_started",
  "insights_page_viewed",
  "insights_refreshed",
  "rookie_pass_modal_viewed",
  "rookie_pass_modal_dismissed",
  "hard_limit_blocked",
  "checkout_opened",
  "hard_limit_assigned",
  "hard_limit_removed",
  "rookie_ad_viewed",
  "pwa_app_opened",
  "pwa_install_clicked",
  "pwa_installed",
  "pwa_push_subscribed",
  "pwa_push_unsubscribed",
  "pwa_push_denied",
]);

// Explicit allowlist of events demonstrating real student engagement (solving, reading solutions, starting battles/tests/drills).
export const ENGAGED_ANALYTICS_EVENTS = new Set([
  "question_answered",
  "question_attempted",
  "question_correct",
  "question_incorrect",
  "compete_question_answered",
  "insights_question_answered",
  "similar_attempted",
  "recommendation_attempted",
  "solution_viewed",
  "solution_read",
  "equation_hint_used",
  "test_started",
  "test_completed",
  "daily_practice_completed",
  "compete_matchmaking_started",
  "compete_match_made",
  "compete_match_started",
  "compete_match_completed",
  "compete_rematch_clicked",
  "insights_drill_started",
  "insights_cta_clicked",
  "insights_filter_used",
  "rookie_ad_clicked",
]);

export function isActiveFeatureEvent(eventName?: string | null, durationMs?: number | null): boolean {
  if (!eventName || PASSIVE_EVENTS.has(eventName)) return false;
  if (!ENGAGED_ANALYTICS_EVENTS.has(eventName)) return false;
  if (eventName === "solution_read" && typeof durationMs === "number" && durationMs < 3000) {
    return false;
  }
  return true;
}

// Fallback metadata for curated Compete questions when older analytics rows lack subject/chapter.
const CURATED_COMPETE_META: Record<string, { subject: string; chapter: string }> = {
  "cq-1": { subject: "Chemistry", chapter: "Hydrogen & s-Block" },
  "cq_chem_h2o2": { subject: "Chemistry", chapter: "Hydrogen & s-Block" },
  "cq-2": { subject: "Physics", chapter: "Kinematics" },
  "cq_phys_proj": { subject: "Physics", chapter: "Kinematics" },
  "cq-3": { subject: "Maths", chapter: "Matrices and Determinants" },
  "cq_math_det": { subject: "Maths", chapter: "Matrices and Determinants" },
  "cq-4": { subject: "Physics", chapter: "Electrostatics" },
  "cq_phys_capacitance": { subject: "Physics", chapter: "Electrostatics" },
  "cq-5": { subject: "Chemistry", chapter: "Coordination Compounds" },
  "cq_chem_complex": { subject: "Chemistry", chapter: "Coordination Compounds" },
  "cq-6": { subject: "Maths", chapter: "Limits & Derivatives" },
  "cq_math_limit": { subject: "Maths", chapter: "Limits & Derivatives" },
  "cq-7": { subject: "Chemistry", chapter: "Chemical Thermodynamics" },
  "cq_chem_thermo": { subject: "Chemistry", chapter: "Chemical Thermodynamics" },
};

export interface FeatureBreakdownItem {
  feature: FeatureKey;
  label: string;
  count: number;
  uniqueUsers: number;
  pct: number;
  accuracyRate: number | null;
}

export interface ChapterBreakdownItem {
  title: string;
  subject: string;
  count: number;
  byFeature: { feature: FeatureKey; label: string; count: number }[];
}

export interface SolvedQuestionEvent {
  feature: FeatureKey;
  userId: string | null;
  questionId: string | null;
  chapter: string | null;
  subject: string | null;
  isCorrect: boolean | null;
  timeSec: number;
  selectedOption?: string | null;
  ts?: string;
}

function normOption(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/option_?/gi, "").replace(/[^a-dA-D]/g, "").slice(0, 1).toLowerCase();
}

function evaluateTestCorrectness(
  selectedOption: string | null | undefined,
  q: {
    correct_option?: string | null;
    option_a?: string | null;
    option_b?: string | null;
    option_c?: string | null;
    option_d?: string | null;
  } | undefined
): boolean | null {
  if (!selectedOption || !q || !q.correct_option) return null;
  const isNumerical = !q.option_a && !q.option_b && !q.option_c && !q.option_d;
  if (isNumerical) {
    const u = parseFloat(selectedOption);
    const c = parseFloat(q.correct_option);
    if (!Number.isNaN(u) && !Number.isNaN(c)) return u === c;
    return selectedOption.trim() === q.correct_option.trim();
  }
  const uOpt = normOption(selectedOption);
  const cOpt = normOption(q.correct_option);
  if (!uOpt || !cOpt) return null;
  return uOpt === cOpt;
}

/**
 * Fetches all users from auth.users via Admin API pagination.
 */
export async function fetchAllAuthUsers(sb: ReturnType<typeof createServerSupabaseClient>) {
  type AuthUser = Awaited<ReturnType<typeof sb.auth.admin.listUsers>>["data"]["users"][number];
  const all: AuthUser[] = [];
  let page = 1;
  while (true) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      console.error("[fetchAllAuthUsers] listUsers error:", error.message);
      break;
    }
    const batch = data?.users ?? [];
    all.push(...batch);
    if (batch.length < 1000) break;
    page++;
  }
  return all;
}

/**
 * Fetches paginated rows from a Supabase table ordered descending by a timestamp column.
 */
export async function fetchPaginatedSince<T = Record<string, unknown>>(
  sb: ReturnType<typeof createServerSupabaseClient>,
  table: string,
  select: string,
  tsCol: string,
  sinceISO?: string,
  maxRows = 50000,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyFilter?: (query: any) => any
): Promise<{ data: T[]; error?: string }> {
  const PAGE_SIZE = 1000;
  const all: T[] = [];
  let from = 0;

  while (from < maxRows) {
    let query = sb
      .from(table)
      .select(select)
      .order(tsCol, { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (sinceISO) {
      query = query.gte(tsCol, sinceISO);
    }
    if (applyFilter) {
      query = applyFilter(query);
    }

    const { data, error } = await query;
    if (error) {
      return { data: all, error: error.message };
    }
    if (!data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return { data: all };
}

/**
 * Looks up question metadata (subject, chapter, correct_option, options) across jee_mains & jee_adv.
 */
async function fetchQuestionMetaMap(
  sb: ReturnType<typeof createServerSupabaseClient>,
  questionIds: string[]
) {
  const metaMap = new Map<
    string,
    {
      subject: string | null;
      chapter: string | null;
      correct_option: string | null;
      option_a: string | null;
      option_b: string | null;
      option_c: string | null;
      option_d: string | null;
    }
  >();

  const uniqueIds = [...new Set(questionIds.filter((id) => id && !CURATED_COMPETE_META[id]))];
  if (uniqueIds.length === 0) return metaMap;

  const CHUNK = 200;
  const cols = "question_id, subject, chapter, correct_option, option_a, option_b, option_c, option_d";

  type QuestionMetaRow = {
    question_id: string;
    subject: string | null;
    chapter: string | null;
    correct_option: string | null;
    option_a: string | null;
    option_b: string | null;
    option_c: string | null;
    option_d: string | null;
  };

  for (let i = 0; i < uniqueIds.length; i += CHUNK) {
    const slice = uniqueIds.slice(i, i + CHUNK);
    const [mainsRes, advRes] = await Promise.all([
      sb.from("jee_mains").select(cols).in("question_id", slice),
      sb.from("jee_adv").select(cols).in("question_id", slice),
    ]);

    for (const row of (mainsRes.data ?? []) as unknown as QuestionMetaRow[]) {
      if (row.question_id) metaMap.set(row.question_id, row);
    }
    for (const row of (advRes.data ?? []) as unknown as QuestionMetaRow[]) {
      if (row.question_id && !metaMap.has(row.question_id)) {
        metaMap.set(row.question_id, row);
      }
    }
  }

  return metaMap;
}

export interface UnifiedActivityEvent {
  uid: string;
  ts: string;
  day: string;
}

export interface PlatformTestAttempt {
  id: string;
  user_id: string | null;
  title: string | null;
  status?: string | null;
  score?: number | null;
  max_score?: number | null;
  correct_count?: number | null;
  incorrect_count?: number | null;
  unattempted_count?: number | null;
  time_taken_seconds?: number | null;
  duration_seconds?: number | null;
  config: Record<string, unknown> | null;
  created_at: string;
  started_at: string | null;
  submitted_at: string | null;
}

export interface PlatformRecentSession {
  user_id: string | null;
  chapter_title: string | null;
  subject_name: string | null;
  updated_at: string;
}

export interface PlatformSnapshotOptions {
  sinceISO?: string;
  userId?: string;
  includeMetaLookup?: boolean;
  includeSessions?: boolean;
  includeAnalyticsAllActive?: boolean;
}

export interface PlatformActivitySnapshot {
  activeEvents: UnifiedActivityEvent[];
  solvedEvents: SolvedQuestionEvent[];
  testAttempts: PlatformTestAttempt[];
  recentSessions: PlatformRecentSession[];
  activeStudentIds: Set<string>;
  counts: {
    attempts: number;
    activityRows: number;
    testAnswers: number;
    analytics: number;
  };
  errors: Record<string, string>;
}

/**
 * Single-pass paginated snapshot across all 7 Rookie.AI features:
 * - Custom Tests (test_attempts + test_answers where config.isPyq is falsy)
 * - Mock Tests (test_attempts + test_answers where config.isPyq === true)
 * - Compete 1v1 (analytics_events compete_question_answered / feature='compete')
 * - Daily Practice (analytics_events / reconciled with attempts + user_activity)
 * - Question Viewer (analytics_events / reconciled with attempts + user_activity + user_recent_session)
 * - Adaptive Practice (analytics_events / reconciled with attempts)
 * - Similar Questions (analytics_events feature='similar')
 */
export async function fetchPlatformActivitySnapshot(
  sb: ReturnType<typeof createServerSupabaseClient>,
  options: PlatformSnapshotOptions = {}
): Promise<PlatformActivitySnapshot> {
  const {
    sinceISO,
    userId,
    includeMetaLookup = false,
    includeSessions = true,
    includeAnalyticsAllActive = true,
  } = options;

  const maxRows = sinceISO || userId ? 50000 : 100000;
  const errors: Record<string, string> = {};

  // When scoped to a single user, fetch their test_attempts first so we can query only their test_answers.
  let scopedAttemptIds: string[] | null = null;
  let preFetchedTestAttempts: PlatformTestAttempt[] | null = null;

  if (userId) {
    const taRes = await fetchPaginatedSince<PlatformTestAttempt>(
      sb,
      "test_attempts",
      "id, user_id, title, status, score, max_score, correct_count, incorrect_count, unattempted_count, time_taken_seconds, duration_seconds, config, created_at, started_at, submitted_at",
      "created_at",
      undefined,
      10000,
      (q) => q.eq("user_id", userId)
    );
    if (taRes.error) errors.testAttempts = taRes.error;
    preFetchedTestAttempts = taRes.data;
    scopedAttemptIds = taRes.data.map((t) => t.id).filter(Boolean);
  }

  const [
    activityRes,
    attemptsRes,
    sessionsRes,
    testAttemptsRes,
    testAnswersRes,
    analyticsRes,
  ] = await Promise.all([
    fetchPaginatedSince<{
      user_id: string | null;
      question_id: string | null;
      chapter_title: string | null;
      subject_name: string | null;
      image_key: string | null;
      time_spent_seconds: number | null;
      is_correct: boolean | null;
      answered_at: string;
    }>(
      sb,
      "user_activity",
      "user_id, question_id, chapter_title, subject_name, image_key, time_spent_seconds, is_correct, answered_at",
      "answered_at",
      sinceISO,
      maxRows,
      userId ? (q) => q.eq("user_id", userId) : undefined
    ),

    fetchPaginatedSince<{
      id: number;
      student_id: string | null;
      question_id: string | null;
      correct: boolean | null;
      time_taken_sec: number | null;
      created_at: string;
    }>(
      sb,
      "attempts",
      "id, student_id, question_id, correct, time_taken_sec, created_at",
      "created_at",
      sinceISO,
      maxRows,
      userId ? (q) => q.eq("student_id", userId) : undefined
    ),

    includeSessions
      ? fetchPaginatedSince<PlatformRecentSession>(
          sb,
          "user_recent_session",
          "user_id, chapter_title, subject_name, updated_at",
          "updated_at",
          sinceISO,
          50000,
          userId ? (q) => q.eq("user_id", userId) : undefined
        )
      : Promise.resolve({ data: [] as PlatformRecentSession[], error: undefined as string | undefined }),

    preFetchedTestAttempts !== null
      ? Promise.resolve({ data: preFetchedTestAttempts, error: undefined as string | undefined })
      : sinceISO
      ? fetchPaginatedSince<PlatformTestAttempt>(
          sb,
          "test_attempts",
          "id, user_id, title, status, score, max_score, config, created_at, started_at, submitted_at",
          "created_at",
          undefined,
          50000,
          (q) =>
            q.or(
              `created_at.gte.${sinceISO},started_at.gte.${sinceISO},submitted_at.gte.${sinceISO}`
            )
        )
      : fetchPaginatedSince<PlatformTestAttempt>(
          sb,
          "test_attempts",
          "id, user_id, title, status, score, max_score, config, created_at, started_at, submitted_at",
          "created_at",
          undefined,
          50000
        ),

    scopedAttemptIds !== null && scopedAttemptIds.length === 0
      ? Promise.resolve({
          data: [] as Array<{
            attempt_id: string;
            question_id: string;
            selected_option: string | null;
            q_status: string;
            time_spent_seconds: number | null;
            updated_at: string;
          }>,
          error: undefined as string | undefined,
        })
      : fetchPaginatedSince<{
          attempt_id: string;
          question_id: string;
          selected_option: string | null;
          q_status: string;
          time_spent_seconds: number | null;
          updated_at: string;
        }>(
          sb,
          "test_answers",
          "attempt_id, question_id, selected_option, q_status, time_spent_seconds, updated_at",
          "updated_at",
          sinceISO,
          maxRows,
          (q) => {
            let next = q.in("q_status", ["answered", "marked_answered"]);
            if (scopedAttemptIds !== null) {
              next = next.in("attempt_id", scopedAttemptIds);
            }
            return next;
          }
        ),

    fetchPaginatedSince<{
      student_id: string | null;
      event_name: string;
      feature: string | null;
      question_id: string | null;
      subject: string | null;
      chapter: string | null;
      duration_ms: number | null;
      ts: string;
      metadata: Record<string, unknown> | null;
    }>(
      sb,
      "analytics_events",
      "student_id, event_name, feature, question_id, subject, chapter, duration_ms, ts, metadata",
      "ts",
      sinceISO,
      maxRows,
      (q) => {
        let next = userId
          ? q.eq("student_id", userId)
          : q.not("student_id", "is", null);
        if (includeAnalyticsAllActive) {
          next = next.in("event_name", [...ENGAGED_ANALYTICS_EVENTS]);
        } else {
          next = next.in("event_name", [
            "question_answered",
            "compete_question_answered",
            "insights_question_answered",
          ]);
        }
        return next;
      }
    ),
  ]);

  if (activityRes.error) errors.activity = activityRes.error;
  if (attemptsRes.error) errors.attempts = attemptsRes.error;
  if (sessionsRes.error) errors.sessions = sessionsRes.error;
  if (testAttemptsRes.error) errors.testAttempts = testAttemptsRes.error;
  if (testAnswersRes.error) errors.testAnswers = testAnswersRes.error;
  if (analyticsRes.error) errors.analytics = analyticsRes.error;

  const activityRows = activityRes.data;
  const attemptsRows = attemptsRes.data;
  const recentSessions = sessionsRes.data;
  const testAttempts = [...testAttemptsRes.data];
  const testAnswersRaw = testAnswersRes.data.filter(
    (a) => a.q_status === "answered" || a.q_status === "marked_answered"
  );
  const analyticsRows = analyticsRes.data;

  // Index test_attempts & look up any missing parent attempts (when sinceISO filtered test_attempts)
  const testAttemptMap = new Map<
    string,
    { user_id: string; isPyq: boolean; title: string | null }
  >();
  for (const row of testAttempts) {
    if (!row.user_id) continue;
    const cfg = row.config ?? {};
    testAttemptMap.set(row.id, {
      user_id: row.user_id,
      isPyq: Boolean(cfg.isPyq),
      title: row.title ?? null,
    });
  }

  const missingAttemptIds = [
    ...new Set(
      testAnswersRaw
        .map((a) => a.attempt_id)
        .filter((id) => id && !testAttemptMap.has(id))
    ),
  ];

  if (missingAttemptIds.length > 0) {
    const CHUNK = 200;
    const chunkPromises: Promise<void>[] = [];
    for (let i = 0; i < missingAttemptIds.length; i += CHUNK) {
      const slice = missingAttemptIds.slice(i, i + CHUNK);
      chunkPromises.push(
        (async () => {
          const { data: taRows, error: taErr } = await sb
            .from("test_attempts")
            .select(
              "id, user_id, title, status, score, max_score, config, created_at, started_at, submitted_at"
            )
            .in("id", slice);
          if (taErr) errors.testAttemptsLookup = taErr.message;
          for (const row of (taRows ?? []) as unknown as PlatformTestAttempt[]) {
            if (!row.user_id) continue;
            testAttempts.push(row);
            const cfg = row.config ?? {};
            testAttemptMap.set(row.id, {
              user_id: row.user_id,
              isPyq: Boolean(cfg.isPyq),
              title: row.title ?? null,
            });
          }
        })()
      );
    }
    await Promise.all(chunkPromises);
  }

  // ── Build activeEvents across all features ─────────────────────────────────
  const activeEvents: UnifiedActivityEvent[] = [];

  for (const r of activityRows) {
    if (r.user_id && r.answered_at) {
      activeEvents.push({
        uid: r.user_id,
        ts: r.answered_at,
        day: r.answered_at.slice(0, 10),
      });
    }
  }

  for (const r of attemptsRows) {
    if (r.student_id && r.created_at) {
      activeEvents.push({
        uid: r.student_id,
        ts: r.created_at,
        day: r.created_at.slice(0, 10),
      });
    }
  }

 

  for (const t of testAttempts) {
    if (!t.user_id) continue;
    // Only started or submitted tests represent real test engagement
    const timestamps = [t.started_at, t.submitted_at].filter(
      (x): x is string => Boolean(x)
    );
    for (const ts of timestamps) {
      if (!sinceISO || ts >= sinceISO) {
        activeEvents.push({ uid: t.user_id, ts, day: ts.slice(0, 10) });
      }
    }
  }

  for (const ta of testAnswersRaw) {
    const parent = testAttemptMap.get(ta.attempt_id);
    if (parent?.user_id && ta.updated_at) {
      activeEvents.push({
        uid: parent.user_id,
        ts: ta.updated_at,
        day: ta.updated_at.slice(0, 10),
      });
    }
  }

  for (const ae of analyticsRows) {
    if (!ae.student_id || !ae.ts) continue;
    if (!isActiveFeatureEvent(ae.event_name, ae.duration_ms)) continue;
    activeEvents.push({
      uid: ae.student_id,
      ts: ae.ts,
      day: ae.ts.slice(0, 10),
    });
  }

  // ── Build deduplicated solvedEvents across all 8 features ──────────────────
  const solvedEvents: SolvedQuestionEvent[] = [];

  // 1. Custom Tests & Mock Tests (authoritative deduplicated rows from test_answers)
  for (const ta of testAnswersRaw) {
    if (ta.selected_option === null || String(ta.selected_option).trim() === "") {
      continue;
    }
    const parent = testAttemptMap.get(ta.attempt_id);
    const feature: FeatureKey = parent?.isPyq ? "mock_test" : "custom_test";
    solvedEvents.push({
      feature,
      userId: parent?.user_id ?? null,
      questionId: ta.question_id,
      chapter: null,
      subject: null,
      isCorrect: null,
      timeSec:
        typeof ta.time_spent_seconds === "number" && ta.time_spent_seconds > 0
          ? ta.time_spent_seconds
          : 0,
      selectedOption: ta.selected_option,
      ts: ta.updated_at,
    });
  }

  // 2. Compete (only logged in analytics_events)
  for (const ae of analyticsRows) {
    const isCompete =
      ae.event_name === "compete_question_answered" ||
      (ae.feature === "compete" && ae.event_name === "question_answered");
    if (!isCompete) continue;

    const meta = ae.metadata ?? {};
    const isCorrect = typeof meta.correct === "boolean" ? meta.correct : null;
    const timeSec =
      typeof ae.duration_ms === "number" && ae.duration_ms > 0
        ? Math.round(ae.duration_ms / 1000)
        : 0;

    solvedEvents.push({
      feature: "compete",
      userId: ae.student_id,
      questionId: ae.question_id,
      chapter: ae.chapter,
      subject: ae.subject,
      isCorrect,
      timeSec,
      ts: ae.ts,
    });
  }

  // 3. Similar Questions (only logged in analytics_events)
  for (const ae of analyticsRows) {
    if (ae.feature === "similar" && ae.event_name === "question_answered") {
      const meta = ae.metadata ?? {};
      const isCorrect = typeof meta.correct === "boolean" ? meta.correct : null;
      solvedEvents.push({
        feature: "similar",
        userId: ae.student_id,
        questionId: ae.question_id,
        chapter: ae.chapter,
        subject: ae.subject,
        isCorrect,
        timeSec: 0,
        ts: ae.ts,
      });
    }
  }

  // 4. Daily Practice, Question Viewer, Adaptive Practice, Weak Topic Solving (Insights):
  // Reconcile analytics_events ('question_answered' / 'insights_question_answered') with attempts + user_activity
  const practiceAeBucket = new Map<string, SolvedQuestionEvent[]>();
  const aePracticeEvents: SolvedQuestionEvent[] = [];

  for (const ae of analyticsRows) {
    const isInsightsAnswer =
      ae.event_name === "insights_question_answered" ||
      (ae.event_name === "question_answered" && ae.feature === "insights");
    if (!isInsightsAnswer && ae.event_name !== "question_answered") continue;
    if (
      !isInsightsAnswer &&
      ae.feature !== "daily_practice" &&
      ae.feature !== "question_viewer" &&
      ae.feature !== "practice" &&
      ae.feature !== "recommendation"
    ) {
      continue;
    }

    const feature: FeatureKey = isInsightsAnswer
      ? "insights"
      : ae.feature === "recommendation"
      ? "practice"
      : (ae.feature as FeatureKey);
    const meta = ae.metadata ?? {};
    const isCorrect = typeof meta.correct === "boolean" ? meta.correct : null;
    const timeSec =
      typeof ae.duration_ms === "number" && ae.duration_ms > 0
        ? Math.round(ae.duration_ms / 1000)
        : 0;

    const ev: SolvedQuestionEvent = {
      feature,
      userId: ae.student_id,
      questionId: ae.question_id,
      chapter: ae.chapter,
      subject: ae.subject,
      isCorrect,
      timeSec,
      ts: ae.ts,
    };
    aePracticeEvents.push(ev);

    if (ae.student_id && ae.question_id) {
      const key = `${ae.student_id}::${ae.question_id}`;
      if (!practiceAeBucket.has(key)) practiceAeBucket.set(key, []);
      practiceAeBucket.get(key)!.push(ev);
    }
  }

  const activityByKey = new Map<
    string,
    {
      chapter_title: string | null;
      subject_name: string | null;
      image_key: string | null;
      is_correct: boolean | null;
      time_spent_seconds: number | null;
    }
  >();
  for (const r of activityRows) {
    if (r.user_id && r.question_id) {
      activityByKey.set(`${r.user_id}::${r.question_id}`, r);
    }
  }

  const matchedAttemptKeys = new Set<string>();
  const extraAttempts: SolvedQuestionEvent[] = [];

  for (const a of attemptsRows) {
    const key =
      a.student_id && a.question_id ? `${a.student_id}::${a.question_id}` : "";
    if (key) matchedAttemptKeys.add(key);

    const bucket = key ? practiceAeBucket.get(key) : undefined;
    if (bucket && bucket.length > 0) {
      const ev = bucket.shift()!;
      if (ev.isCorrect === null && typeof a.correct === "boolean") {
        ev.isCorrect = a.correct;
      }
      if (
        ev.timeSec === 0 &&
        typeof a.time_taken_sec === "number" &&
        a.time_taken_sec > 0
      ) {
        ev.timeSec = a.time_taken_sec;
      }
      const ua = activityByKey.get(key);
      if (ua) {
        if (!ev.chapter && ua.chapter_title) ev.chapter = ua.chapter_title;
        if (!ev.subject && ua.subject_name) ev.subject = ua.subject_name;
      }
    } else {
      const ua = key ? activityByKey.get(key) : undefined;
      const fallbackFeature: FeatureKey =
        ua?.image_key === "insights" || ua?.chapter_title === "Insights Practice"
          ? "insights"
          : ua
          ? "question_viewer"
          : "practice";
      extraAttempts.push({
        feature: fallbackFeature,
        userId: a.student_id,
        questionId: a.question_id,
        chapter: ua?.chapter_title ?? null,
        subject: ua?.subject_name ?? null,
        isCorrect: typeof a.correct === "boolean" ? a.correct : null,
        timeSec:
          typeof a.time_taken_sec === "number" && a.time_taken_sec > 0
            ? a.time_taken_sec
            : 0,
        ts: a.created_at,
      });
    }
  }

  solvedEvents.push(...aePracticeEvents, ...extraAttempts);

  for (const r of activityRows) {
    if (!r.user_id || !r.question_id) continue;
    const key = `${r.user_id}::${r.question_id}`;
    const alreadyInAe = practiceAeBucket.has(key);
    const alreadyInAttempts = matchedAttemptKeys.has(key);
    if (!alreadyInAe && !alreadyInAttempts) {
      const rowFeature: FeatureKey =
        r.image_key === "insights" || r.chapter_title === "Insights Practice"
          ? "insights"
          : "question_viewer";
      solvedEvents.push({
        feature: rowFeature,
        userId: r.user_id,
        questionId: r.question_id,
        chapter: r.chapter_title,
        subject: r.subject_name,
        isCorrect: typeof r.is_correct === "boolean" ? r.is_correct : null,
        timeSec:
          typeof r.time_spent_seconds === "number" && r.time_spent_seconds > 0
            ? r.time_spent_seconds
            : 0,
        ts: r.answered_at,
      });
    }
  }

  // 5. Optional enrichment from jee_mains & jee_adv (+ curated Compete fallback)
  for (const ev of solvedEvents) {
    if (!ev.questionId) continue;
    if (CURATED_COMPETE_META[ev.questionId]) {
      const curated = CURATED_COMPETE_META[ev.questionId];
      if (!ev.chapter) ev.chapter = curated.chapter;
      if (!ev.subject) ev.subject = curated.subject;
    }
  }

  if (includeMetaLookup) {
    const qidsToLookup: string[] = [];
    for (const ev of solvedEvents) {
      if (!ev.questionId || CURATED_COMPETE_META[ev.questionId]) continue;
      if (
        !ev.chapter ||
        !ev.subject ||
        ev.feature === "custom_test" ||
        ev.feature === "mock_test"
      ) {
        qidsToLookup.push(ev.questionId);
      }
    }

    const qMetaMap = await fetchQuestionMetaMap(sb, qidsToLookup);

    for (const ev of solvedEvents) {
      if (ev.questionId && qMetaMap.has(ev.questionId)) {
        const qm = qMetaMap.get(ev.questionId)!;
        if (!ev.chapter && qm.chapter) ev.chapter = qm.chapter;
        if (!ev.subject && qm.subject) ev.subject = qm.subject;
      }

      if (ev.feature === "custom_test" || ev.feature === "mock_test") {
        if (ev.selectedOption && ev.questionId) {
          ev.isCorrect = evaluateTestCorrectness(
            ev.selectedOption,
            qMetaMap.get(ev.questionId)
          );
        }
      }
    }
  }

  const activeStudentIds = new Set<string>();
  for (const ev of activeEvents) {
    if (ev.uid) activeStudentIds.add(ev.uid);
  }
  for (const ev of solvedEvents) {
    if (ev.userId) activeStudentIds.add(ev.userId);
  }

  return {
    activeEvents,
    solvedEvents,
    testAttempts,
    recentSessions,
    activeStudentIds,
    counts: {
      attempts: attemptsRows.length,
      activityRows: activityRows.length,
      testAnswers: testAnswersRaw.length,
      analytics: analyticsRows.length,
    },
    errors,
  };
}

/**
 * Fetches all active user events since `sinceISO` across every platform feature.
 */
export async function fetchUnifiedActiveEvents(
  sb: ReturnType<typeof createServerSupabaseClient>,
  sinceISO?: string
): Promise<{ events: UnifiedActivityEvent[]; errors: Record<string, string> }> {
  const snap = await fetchPlatformActivitySnapshot(sb, {
    sinceISO,
    includeMetaLookup: false,
    includeSessions: true,
    includeAnalyticsAllActive: true,
  });
  return { events: snap.activeEvents, errors: snap.errors };
}

/**
 * Fetches deduplicated solved question events across all 7 platform features.
 */
export async function fetchSolvedQuestionEvents(
  sb: ReturnType<typeof createServerSupabaseClient>,
  options: Omit<PlatformSnapshotOptions, "includeAnalyticsAllActive"> = {}
) {
  return fetchPlatformActivitySnapshot(sb, {
    ...options,
    includeAnalyticsAllActive: false,
  });
}

/**
 * Computes today's solved questions across all platform features.
 */
export async function computeTodaySolvedData(
  sb: ReturnType<typeof createServerSupabaseClient>,
  todayISO: string
) {
  const snap = await fetchPlatformActivitySnapshot(sb, {
    sinceISO: todayISO,
    includeMetaLookup: true,
    includeSessions: false,
    includeAnalyticsAllActive: true,
  });
  const solved = snap.solvedEvents;

  // Compute Feature Breakdown (all features, sorted highest first)
  const featureStats = new Map<
    FeatureKey,
    {
      count: number;
      users: Set<string>;
      correctKnown: number;
      correctTrue: number;
    }
  >();

  for (const key of ALL_FEATURE_KEYS) {
    featureStats.set(key, {
      count: 0,
      users: new Set(),
      correctKnown: 0,
      correctTrue: 0,
    });
  }

  for (const ev of solved) {
    const bucket = featureStats.get(ev.feature);
    if (!bucket) continue;
    bucket.count++;
    if (ev.userId) bucket.users.add(ev.userId);
    if (ev.isCorrect !== null) {
      bucket.correctKnown++;
      if (ev.isCorrect) bucket.correctTrue++;
    }
  }

  const totalQuestionsToday = solved.length;

  const featureBreakdown: FeatureBreakdownItem[] = ALL_FEATURE_KEYS.map(
    (key) => {
      const st = featureStats.get(key)!;
      return {
        feature: key,
        label: FEATURE_META[key].label,
        count: st.count,
        uniqueUsers: st.users.size,
        pct:
          totalQuestionsToday > 0
            ? Math.round((st.count / totalQuestionsToday) * 100)
            : 0,
        accuracyRate:
          st.correctKnown > 0
            ? Math.round((st.correctTrue / st.correctKnown) * 100)
            : null,
      };
    }
  ).sort((a, b) => b.count - a.count);

  // Compute Chapter Breakdown across ALL features
  const chapterAgg = new Map<
    string,
    {
      title: string;
      subject: string;
      count: number;
      featureCounts: Map<FeatureKey, number>;
    }
  >();

  for (const ev of solved) {
    const title = ev.chapter?.trim() || "Other / Uncategorized";
    const subject = ev.subject?.trim() || "General";
    if (!chapterAgg.has(title)) {
      chapterAgg.set(title, {
        title,
        subject,
        count: 0,
        featureCounts: new Map(),
      });
    }
    const ch = chapterAgg.get(title)!;
    if (ch.subject === "General" && subject !== "General") {
      ch.subject = subject;
    }
    ch.count++;
    ch.featureCounts.set(ev.feature, (ch.featureCounts.get(ev.feature) ?? 0) + 1);
  }

  const topChapters: ChapterBreakdownItem[] = [...chapterAgg.values()]
    .map((ch) => ({
      title: ch.title,
      subject: ch.subject,
      count: ch.count,
      byFeature: [...ch.featureCounts.entries()]
        .map(([feature, count]) => ({
          feature,
          label: FEATURE_META[feature].label,
          count,
        }))
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.count - a.count);

  // Overall accuracy & avg time today across all features
  const timeSamples = solved.map((s) => s.timeSec).filter((t) => t > 0);
  const avgTimeSec =
    timeSamples.length > 0
      ? Math.round(
          timeSamples.reduce((sum, t) => sum + t, 0) / timeSamples.length
        )
      : 0;

  const knownCorrectness = solved.filter((s) => s.isCorrect !== null);
  const accuracyRate =
    knownCorrectness.length > 0
      ? Math.round(
          (knownCorrectness.filter((s) => s.isCorrect).length /
            knownCorrectness.length) *
            100
        )
      : 0;

  return {
    totalQuestionsToday,
    featureBreakdown,
    topChapters,
    avgTimeSec,
    accuracyRate,
    activeStudentIdsToday: snap.activeStudentIds,
    counts: {
      attemptsToday: snap.counts.attempts,
      activityRowsToday: snap.counts.activityRows,
      testAnswersToday: snap.counts.testAnswers,
      analyticsToday: snap.counts.analytics,
    },
    errors: snap.errors,
  };
}
