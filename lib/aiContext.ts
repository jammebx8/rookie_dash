import { createServerSupabaseClient } from "@/lib/supabase";
import {
  ALL_FEATURE_KEYS,
  FEATURE_META,
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
  isActiveFeatureEvent,
  type FeatureKey,
} from "@/lib/activity";

export const PLATFORM_AND_SCHEMA_CONTEXT = `
# ROOKIE.AI PLATFORM & SCHEMA (CURRENT VERSION)
- **Product**: JEE Main/Adv, NEET, MHT CET, BITSAT prep web app (Class 11/12/Dropper, India, mobile-first, late-night IST, Hinglish AI solutions w/ 6 AI buddies, 10k+ PYQs 2013-2026).
- **Monetization, Trial & Tier Allowances**:
  - Tiers:
    - \`paid\`: Active row in \`entitlements\` (\`access_until > now\`). Full unlimited access to all features + JEE Advanced.
    - \`trial\`: **5 active IST calendar days** (\`MAX_TRIAL_ACTIVE_DAYS=5\`, tracked in \`user_trial_state\` / \`auth.users.app_metadata.rookie_tier\`). A trial day ONLY counts when the student actually attempts >=1 question on that IST calendar day (passive browsing does not consume trial days). Full access while trial days remain.
    - \`free\` (post-trial after 5 active days finish, or downgraded):
      - **Unlocked in Free**: Question Viewer (JEE Main only, **unlimited** AI step-by-step solutions across all 6 AI buddies — hard daily cap is off), Daily Practice (\`/QuestionViewer?mode=daily\`), Adaptive Practice (\`/practice\`), Bookmarks (\`/bookmark\`, stored locally in browser \`localStorage\`).
      - **Locked in Free (requires Rookie Pass)**: Compete 1v1 (\`/compete\`), Your Weakness & Weak Topic Question Solving (\`/insights\`, \`/insights/practice\`), Similar Questions (\`QuestionViewer\` bottom strip), Custom Tests (\`/api/tests/create\`), Mock Tests / PYQ Shifts (\`/api/tests/create-pyq\` — 0 free tests), and JEE Advanced PYQs (\`/explore\`, \`/chapterpage\`).
  - Pricing (\`rookie_pass_yearly\`): **₹299/yr** via Razorpay (\`/api/pricing\`, \`lib/sale.ts\`, \`rookie_backend/payment.py\`). Supports promo/sale discounts via \`user_custom_sales\` & \`auth.users.app_metadata.custom_sale\`; manual grants via \`/grant-pass\` -> \`entitlements\`.
  - Phone Gate (\`GlobalPhoneGate\`): After a student solves **> 3 questions** without a valid 10-digit phone in \`public.users.phone\`, an undismissable mandatory phone number modal blocks app usage until submitted.
  - Checkout funnel: Razorpay open inserts \`orders(status='created')\`; webhook \`grant_access()\` marks \`status='paid'\`, sets \`paid_at\`, upserts \`entitlements.access_until\`. >1 unpaid \`orders\` row = multi-checkout abandoner.
- **8 Features**:
  1. \`daily_practice\`: 5-Q daily set (\`daily_practice_started\`, \`daily_practice_completed\`, \`question_answered\`).
  2. \`question_viewer\`: PYQs by chapter (\`user_activity\`, \`user_recent_session\`, \`attempts\`, \`analytics_events\`: \`question_answered\`, \`solution_viewed\`, \`solution_read\` with \`duration_ms >= 3000\`). Note: \`question_opened\` alone is passive and does NOT count as active engagement.
  3. \`similar\`: pgvector cosine similar Qs (\`match_jee_mains\`, \`analytics_events.feature='similar'\`).
  4. \`practice\`: Adaptive feed (\`student_ability_vector\` 384-dim, \`survey_responses\`, writes \`attempts\`, \`user_xp\`, \`users.rookieCoinsEarned\`, \`analytics_events.feature='practice'|'recommendation'\`).
  5. \`custom_test\`: Timed custom tests (\`test_attempts\` with \`!config.isPyq\`, \`test_answers\`; \`test_created|started|completed|abandoned\`).
  6. \`mock_test\`: Full PYQ shift mock tests (\`test_attempts\` with \`config.isPyq===true\`, \`test_answers\`).
  7. \`compete\`: 1v1 live battle (\`compete_button_clicked|matchmaking_started|match_made|match_started|match_completed|question_answered|rematch_clicked\`). Locked for \`free\` post-trial.
  8. \`insights\`: **Weak Topic Question Solving** (\`/insights\` & \`/insights/practice\`, replacing deprecated Smart Revision / Forgetting Curve). Uses pgvector \`syllabus_topic_embeddings\` (384-dim cosine similarity) to map mistakes to exact JEE syllabus topics and serve targeted weak-topic drills (\`insights_drill_started\`, \`insights_question_answered\`). Locked for \`free\` post-trial.
- **Tables**: \`auth.users\` (missing row in \`public.users\` = dropped before onboarding; \`app_metadata.rookie_tier\` & \`topic_mastery_snapshot\`), \`public.users\` (\`id,name,email,phone,cl,exam,rookieCoinsEarned,created_at\`), \`plans\`, \`orders\` (\`amount\` in paise,\`status,paid_at\`), \`entitlements\` (\`access_until\`), \`user_trial_state\`, \`user_custom_sales\`, \`analytics_events\` (\`student_id,session_id,event_name,ts,question_id,test_id,feature,subject,chapter,duration_ms,metadata\`), \`attempts\`, \`user_activity\`, \`user_recent_session\`, \`test_attempts\`, \`test_answers\`, \`user_streaks\`, \`user_xp\`, \`pwa_push_subscriptions\`, \`survey_responses\`, \`bookmark_wrong_attempts\`, \`syllabus_topic_embeddings\` (\`id,subject,chapter,topic_name,description,embedding\`), \`jee_mains\`, \`jee_adv\`, \`student_ability_vector\`, \`testimonials\`.
- **Metric Rules**:
  - **Engaged-Only Active Users**: DAU/WAU/MAU count ONLY genuine engagement (question answers, \`solution_read >= 3s\`, hints, test starts/submissions, compete matches, insights drills) — passive loads (\`website_visit\`, \`page_view\`, \`page_leave\`, \`session_started\`, \`question_opened\`, \`similar_shown\`, \`recommendation_shown\`, \`insights_page_viewed\`) are excluded.
  - **Non-Solving Visitors**: Visitors with \`website_visit\`/\`page_view\`/\`session_started\` who solved 0 questions are tracked via \`page_leave\` + \`analytics_events\` path trails to capture pages visited, exit page, and inferred leave reason.
  - **Dropoffs**: <24h signups excluded from dropoff metrics; Trial Active Day increments only on >= 1 submitted question on that IST calendar day.
`.trim();

export interface PlatformIntelligenceSnapshot {
  generatedAt: string;
  cacheHit: boolean;
  summary: {
    accounts: {
      totalAuthAccounts: number;
      totalOnboardedStudents: number;
      onboardingCompletionPct: number;
      newSignupsToday: number;
      newSignupsLast7d: number;
      newSignupsLast30d: number;
      signupTimeseries14d: { date: string; count: number }[];
    };
    demographics: {
      byClass: { label: string; count: number; pct: number }[];
      byExam: { label: string; count: number; pct: number }[];
      usersWithPhone: number;
      avgRookieCoins: number;
      maxRookieCoins: number;
    };
    engagement: {
      dau: number;
      wau: number;
      mau: number;
      stickinessPct: number;
      dauYesterday: number;
      dayOverDayRetentionPct: number;
      dauTimeseries14d: { date: string; dau: number }[];
      websiteVisitsToday: number;
      websiteVisits7d: number;
      websiteVisits30d: number;
      uniqueVisitorsToday: number;
      uniqueVisitors7d: number;
      uniqueVisitors30d: number;
      visitorToActiveTodayPct: number;
      mobilePct: number;
      desktopPct: number;
      mobileUsers30d: number;
      desktopUsers30d: number;
      peakStudyHoursIST: { hourIST: number; label: string; events: number }[];
      nonSolvingVisitors7d: {
        uniqueVisitors: number;
        nonSolversCount: number;
        nonSolverPct: number;
        topExitPages: { page: string; count: number }[];
        topLeaveReasons: { reason: string; count: number }[];
      };
    };
    activityTodayAnd30d: {
      questionsSolvedToday: number;
      avgTimeSecToday: number;
      accuracyTodayPct: number;
      questionsSolved30d: number;
      avgTimeSec30d: number;
      accuracy30dPct: number;
      featureBreakdownToday: {
        feature: string;
        label: string;
        count: number;
        uniqueUsers: number;
        pct: number;
        accuracyPct: number | null;
      }[];
      featureBreakdown30d: {
        feature: string;
        label: string;
        count: number;
        uniqueUsers: number;
        pct: number;
        accuracyPct: number | null;
      }[];
      topChapters30d: {
        chapter: string;
        subject: string;
        count: number;
        accuracyPct: number | null;
      }[];
      hardestChapters30d: {
        chapter: string;
        subject: string;
        count: number;
        accuracyPct: number;
      }[];
    };
    retentionAndDropoffs: {
      totalProductUsersAllTime: number;
      repeatUsersCount: number;
      repeatUsageRatePct: number;
      usageFrequencyDistribution: { label: string; count: number; pct: number }[];
      rollingD1toD7Pct: (number | null)[];
      monthlyRetentionPct: number;
      lastMonthActive: number;
      thisMonthActive: number;
      monthlyRetained: number;
      neverReturnedAfterUsing: {
        evaluatedUsers: number;
        droppedCount: number;
        droppedPct: number;
        topDropoffFirstChapters: { label: string; count: number }[];
      };
      neverReturnedAfterSignup: {
        evaluatedSignups: number;
        under24hExcluded: number;
        droppedCount: number;
        droppedPct: number;
        zeroActivityCount: number;
        zeroActivityPct: number;
        day1OnlyCount: number;
        day1OnlyPct: number;
      };
      paidVsFreeRepeatRatePct: {
        paidTotal: number;
        paidRepeatPct: number;
        freeTotal: number;
        freeRepeatPct: number;
      };
    };
    featureFunnels30d: {
      activation: {
        totalFirstSessionUsers: number;
        activatedUsers: number;
        activationRatePct: number;
        threshold: string;
      };
      repeatByFeature: {
        feature: string;
        totalStudents: number;
        repeatStudents: number;
        repeatRatePct: number;
        avgEventsPerUser: number;
      }[];
      testFunnelAllTime: {
        created: number;
        started: number;
        completed: number;
        abandoned: number;
        startRatePct: number;
        completeRatePct: number;
        abandonRatePct: number;
      };
      solutionRead: {
        feature: string;
        count: number;
        avgSec: number;
        p50Sec: number;
        p90Sec: number;
        pctOver10s: number;
      }[];
      dailyPractice: {
        startedUsers: number;
        completedUsers: number;
        completionRatePct: number;
        totalAnswers: number;
      };
      compete: {
        clickedUsers: number;
        matchmakingStarted: number;
        matchesMade: number;
        matchesStarted: number;
        matchesCompleted: number;
        completionRatePct: number;
        rematchCount: number;
        uniquePlayers: number;
        repeatPlayers: number;
        repeatRatePct: number;
      };
      equationHints: {
        totalUses: number;
        uniqueUsers: number;
        repeatRatePct: number;
      };
      weakTopicSolving: {
        drillsStarted: number;
        questionsAnswered: number;
        uniqueUsers: number;
        accuracyPct: number | null;
      };
    };
    monetizationAndFriction: {
      totalRevenueINR: number;
      mrrINR: number;
      prevMrrINR: number;
      mrrGrowthPct: number | null;
      arrINR: number;
      revenueTodayINR: number;
      checkoutStartsTotal: number;
      paidOrdersTotal: number;
      checkoutConversionPct: number;
      checkoutToday: number;
      paidToday: number;
      uniquePayingUsers: number;
      activePasses: number;
      churnedPaidUsers: number;
      churnRatePct: number;
      avgLtvINR: number;
      multiCheckoutOpeners: {
        totalUniqueCheckoutUsers: number;
        multiOpenersCount: number;
        multiConvertedCount: number;
        multiAbandonedCount: number;
      };
      freeToPaidConversion: {
        avgDaysToConvert: number;
        medianDaysToConvert: number;
        avgQuestionsBeforePaying: number;
        avgTestsBeforePaying: number;
        speedBuckets: { label: string; count: number; pct: number }[];
        topTriggerFeatures: { trigger: string; count: number }[];
      };
      limitExceededUsers: {
        totalSolversAllTime: number;
        exceeded3QDayUsers: number;
        exceededPct: number;
        paidAmongExceeded: number;
        freeAmongExceeded: number;
        buckets: { q4to5: number; q6to10: number; q11to20: number; q21plus: number };
      };
      customSalesActiveCount: number;
    };
    gamificationAndBank: {
      streaksRecorded: number;
      activeStreaksGt0: number;
      avgCurrentStreak: number;
      maxLongestStreak: number;
      xpUsersCount: number;
      avgXp: number;
      maxXp: number;
      surveyResponsesCount: number;
      wrongBookmarksCount: number;
      abilityVectorsCount: number;
      jeeMainsCount: number;
      jeeAdvCount: number;
    };
  };
  queryErrors: Record<string, string>;
}

const SNAPSHOT_TTL_MS = 90_000;
let cachedSnapshot: { data: PlatformIntelligenceSnapshot; expiresAt: number } | null = null;

function topCounts(map: Map<string, number>, limit = 10) {
  return [...map.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export async function getPlatformIntelligenceSnapshot(
  forceRefresh = false
): Promise<PlatformIntelligenceSnapshot> {
  if (!forceRefresh && cachedSnapshot && Date.now() < cachedSnapshot.expiresAt) {
    return { ...cachedSnapshot.data, cacheHit: true };
  }

  const sb = createServerSupabaseClient();
  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const ONE_DAY_MS = 86_400_000;

  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayISO = todayStart.toISOString();
  const todayStr = todayISO.slice(0, 10);
  const yesterdayStr = new Date(nowMs - ONE_DAY_MS).toISOString().slice(0, 10);
  const sevenDaysStr = new Date(nowMs - 6 * ONE_DAY_MS).toISOString().slice(0, 10);
  const thirtyDaysStart = new Date(nowMs - 29 * ONE_DAY_MS);
  thirtyDaysStart.setHours(0, 0, 0, 0);
  const thirtyDaysISO = thirtyDaysStart.toISOString();
  const thirtyDaysStr = thirtyDaysISO.slice(0, 10);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 1);

  const errors: Record<string, string> = {};

  // Parallel fetch of core platform tables
  const [
    authUsers,
    publicUsersRes,
    allSnapshot,
    analytics30dRes,
    ordersRes,
    entitlementsRes,
    streaksRes,
    xpRes,
    surveyCountRes,
    wrongBookmarkCountRes,
    abilityVecCountRes,
    jeeMainsCountRes,
    jeeAdvCountRes,
    customSalesCountRes,
  ] = await Promise.all([
    fetchAllAuthUsers(sb),
    fetchPaginatedSince<{
      id: string;
      cl: string | null;
      exam: string | null;
      phone: string | null;
      rookieCoinsEarned: number | null;
      created_at: string;
    }>(sb, "users", "id, cl, exam, phone, rookieCoinsEarned, created_at", "created_at", undefined, 50000),
    fetchPlatformActivitySnapshot(sb, {
      includeMetaLookup: false,
      includeSessions: true,
      includeAnalyticsAllActive: true,
    }),
    fetchPaginatedSince<{
      student_id: string | null;
      session_id: string | null;
      event_name: string;
      feature: string | null;
      subject: string | null;
      chapter: string | null;
      duration_ms: number | null;
      ts: string;
      test_id: string | null;
      metadata: Record<string, unknown> | null;
    }>(
      sb,
      "analytics_events",
      "student_id, session_id, event_name, feature, subject, chapter, duration_ms, ts, test_id, metadata",
      "ts",
      thirtyDaysISO,
      50000
    ),
    sb.from("orders").select("id, user_id, plan_id, amount, status, created_at, paid_at").order("created_at", { ascending: false }).limit(10000),
    sb.from("entitlements").select("user_id, plan_id, access_until, granted_at").limit(10000),
    sb.from("user_streaks").select("user_id, current_streak, longest_streak").limit(20000),
    sb.from("user_xp").select("user_id, total_xp").limit(20000),
    sb.from("survey_responses").select("id", { count: "exact", head: true }),
    sb.from("bookmark_wrong_attempts").select("id", { count: "exact", head: true }),
    sb.from("student_ability_vector").select("user_id", { count: "exact", head: true }),
    sb.from("jee_mains").select("question_id", { count: "exact", head: true }),
    sb.from("jee_adv").select("question_id", { count: "exact", head: true }),
    sb.from("user_custom_sales").select("id", { count: "exact", head: true }).eq("is_active", true).gt("expires_at", nowIso),
  ]);

  Object.assign(errors, allSnapshot.errors);
  if (publicUsersRes.error) errors.publicUsers = publicUsersRes.error;
  if (analytics30dRes.error) errors.analytics30d = analytics30dRes.error;
  if (ordersRes.error) errors.orders = ordersRes.error.message;
  if (entitlementsRes.error) errors.entitlements = entitlementsRes.error.message;
  if (streaksRes.error) errors.streaks = streaksRes.error.message;

  const publicUsers = publicUsersRes.data ?? [];
  const orders = ordersRes.data ?? [];
  const entitlements = entitlementsRes.data ?? [];
  const analytics30d = analytics30dRes.data ?? [];
  const streakRows = streaksRes.data ?? [];
  const xpRows = xpRes.data ?? [];

  // ── Paid User Set ──────────────────────────────────────────────────────────
  const paidUserIds = new Set<string>();
  entitlements.forEach((e) => {
    if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
  });
  orders.forEach((o) => {
    if (o.status === "paid") paidUserIds.add(o.user_id as string);
  });

  // ── Accounts & Signups ─────────────────────────────────────────────────────
  const signupDayCounts: Record<string, number> = {};
  let newSignupsLast30d = 0;
  let newSignupsLast7d = 0;
  const authSignupMap = new Map<string, string>();
  let activeCustomSalesInAuth = 0;

  for (const u of authUsers) {
    authSignupMap.set(u.id, u.created_at);
    const day = u.created_at.slice(0, 10);
    if (day >= thirtyDaysStr) {
      signupDayCounts[day] = (signupDayCounts[day] ?? 0) + 1;
      newSignupsLast30d++;
    }
    if (day >= sevenDaysStr) newSignupsLast7d++;

    const cs = (u.app_metadata as Record<string, unknown> | undefined)?.custom_sale as Record<string, unknown> | undefined;
    if (cs && cs.is_active !== false && new Date(String(cs.expires_at)).getTime() > nowMs) {
      activeCustomSalesInAuth++;
    }
  }

  const signupTimeseries14d = Array.from({ length: 14 }, (_, i) => {
    const key = new Date(nowMs - (13 - i) * ONE_DAY_MS).toISOString().slice(0, 10);
    return { date: key, count: signupDayCounts[key] ?? 0 };
  });

  const totalAuthAccounts = authUsers.length;
  const totalOnboardedStudents = publicUsers.length;
  const onboardingCompletionPct =
    totalAuthAccounts > 0 ? Math.round((totalOnboardedStudents / totalAuthAccounts) * 100) : 0;

  // ── Demographics ───────────────────────────────────────────────────────────
  const classMap = new Map<string, number>();
  const examMap = new Map<string, number>();
  let usersWithPhone = 0;
  let totalCoins = 0;
  let maxCoins = 0;

  for (const u of publicUsers) {
    const cl = u.cl?.trim() || "Unspecified";
    const ex = u.exam?.trim() || "Unspecified";
    classMap.set(cl, (classMap.get(cl) ?? 0) + 1);
    examMap.set(ex, (examMap.get(ex) ?? 0) + 1);
    if (u.phone && u.phone.trim()) usersWithPhone++;
    const c = u.rookieCoinsEarned ?? 0;
    totalCoins += c;
    if (c > maxCoins) maxCoins = c;
  }

  const denomDemo = Math.max(1, totalOnboardedStudents);
  const byClass = topCounts(classMap, 8).map((x) => ({
    ...x,
    pct: Math.round((x.count / denomDemo) * 100),
  }));
  const byExam = topCounts(examMap, 8).map((x) => ({
    ...x,
    pct: Math.round((x.count / denomDemo) * 100),
  }));

  // ── Engagement (DAU/WAU/MAU + Traffic + Devices + Study Hours) ─────────────
  const dayActiveSets: Record<string, Set<string>> = {};
  const userDaysAllTime = new Map<string, Set<string>>();
  const userMonthsAllTime = new Map<string, Set<string>>();
  const userFirstActivity = new Map<string, string>();

  const recordActive = (uid: string, ts: string) => {
    if (!uid || !ts) return;
    const day = ts.slice(0, 10);
    const month = ts.slice(0, 7);
    if (!dayActiveSets[day]) dayActiveSets[day] = new Set();
    dayActiveSets[day].add(uid);

    if (!userDaysAllTime.has(uid)) userDaysAllTime.set(uid, new Set());
    userDaysAllTime.get(uid)!.add(day);

    if (!userMonthsAllTime.has(uid)) userMonthsAllTime.set(uid, new Set());
    userMonthsAllTime.get(uid)!.add(month);

    if (!userFirstActivity.has(uid) || ts < userFirstActivity.get(uid)!) {
      userFirstActivity.set(uid, ts);
    }
  };

  for (const ev of allSnapshot.activeEvents) {
    recordActive(ev.uid, ev.ts);
  }
  for (const ev of allSnapshot.solvedEvents) {
    if (ev.userId && ev.ts) recordActive(ev.userId, ev.ts);
  }

  const dauSet = dayActiveSets[todayStr] ?? new Set<string>();
  const yesterdaySet = dayActiveSets[yesterdayStr] ?? new Set<string>();
  const wauSet = new Set<string>();
  const mauSet = new Set<string>();

  for (const [day, set] of Object.entries(dayActiveSets)) {
    if (day >= sevenDaysStr) set.forEach((uid) => wauSet.add(uid));
    if (day >= thirtyDaysStr) set.forEach((uid) => mauSet.add(uid));
  }

  const dau = dauSet.size;
  const wau = wauSet.size;
  const mau = mauSet.size;
  const stickinessPct = mau > 0 ? Math.round((dau / mau) * 100) : 0;
  const retainedFromYesterday = [...yesterdaySet].filter((uid) => dauSet.has(uid)).length;
  const dayOverDayRetentionPct =
    yesterdaySet.size > 0 ? Math.round((retainedFromYesterday / yesterdaySet.size) * 100) : 0;

  const dauTimeseries14d = Array.from({ length: 14 }, (_, i) => {
    const key = new Date(nowMs - (13 - i) * ONE_DAY_MS).toISOString().slice(0, 10);
    return { date: key, dau: dayActiveSets[key]?.size ?? 0 };
  });

  // Website traffic & devices + IST hourly study distribution
  let websiteVisitsToday = 0;
  let websiteVisits7d = 0;
  let websiteVisits30d = 0;
  const visToday = new Set<string>();
  const vis7d = new Set<string>();
  const vis30d = new Set<string>();
  const solverIds7d = new Set<string>();
  const solverSessions7d = new Set<string>();
  const mobileSessions = new Set<string>();
  const desktopSessions = new Set<string>();
  const istHourCounts = new Array<number>(24).fill(0);

  for (const ev of allSnapshot.solvedEvents) {
    if (ev.ts && ev.ts.slice(0, 10) >= sevenDaysStr && ev.userId) solverIds7d.add(ev.userId);
  }

  for (const row of analytics30d) {
    const ts = row.ts || "";
    const day = ts.slice(0, 10);
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    const dev = meta.device === "mobile" ? "mobile" : "desktop";
    const id = row.student_id || row.session_id || ts;

    if (dev === "mobile") mobileSessions.add(id);
    else desktopSessions.add(id);

    if (day >= sevenDaysStr) {
      if (
        row.event_name === "question_answered" ||
        row.event_name === "question_correct" ||
        row.event_name === "question_incorrect" ||
        row.event_name === "compete_question_answered" ||
        row.event_name === "insights_question_answered" ||
        row.event_name === "similar_attempted" ||
        row.event_name === "recommendation_attempted"
      ) {
        if (row.student_id) solverIds7d.add(row.student_id);
        if (row.session_id) solverSessions7d.add(row.session_id);
      }
    }

    const isVisit =
      row.event_name === "session_started" ||
      row.event_name === "website_visit" ||
      row.event_name === "page_view";

    if (isVisit) {
      websiteVisits30d++;
      vis30d.add(id);
      if (day >= sevenDaysStr) {
        websiteVisits7d++;
        vis7d.add(id);
      }
      if (day === todayStr) {
        websiteVisitsToday++;
        visToday.add(id);
      }
    }

    if (ts) {
      const utcMs = new Date(ts).getTime();
      if (!Number.isNaN(utcMs)) {
        const istHour = new Date(utcMs + 5.5 * 3600 * 1000).getUTCHours();
        istHourCounts[istHour]++;
      }
    }
  }

  const totalDevSessions = mobileSessions.size + desktopSessions.size;
  const mobilePct = totalDevSessions > 0 ? Math.round((mobileSessions.size / totalDevSessions) * 100) : 0;
  const desktopPct = totalDevSessions > 0 ? 100 - mobilePct : 0;

  const peakStudyHoursIST = istHourCounts
    .map((events, hourIST) => ({
      hourIST,
      label: `${String(hourIST).padStart(2, "0")}:00 IST`,
      events,
    }))
    .sort((a, b) => b.events - a.events)
    .slice(0, 6);

  // Non-solving visitors (7d)
  const nonSolver7dMap = new Map<string, { lastPage: string; explicitExit: string | null; events: Set<string>; pages: Set<string>; interacted: boolean }>();
  for (const row of analytics30d) {
    const day = (row.ts || "").slice(0, 10);
    if (day < sevenDaysStr) continue;
    const key = row.student_id || row.session_id;
    if (!key) continue;
    if (row.student_id && solverIds7d.has(row.student_id)) continue;
    if (row.session_id && solverSessions7d.has(row.session_id)) continue;
    const meta = (row.metadata as Record<string, unknown> | null) ?? {};
    const pg =
      (typeof meta.page_group === "string" && meta.page_group) ||
      (typeof meta.path === "string" && meta.path.split("?")[0]) ||
      row.feature ||
      "/";
    if (!nonSolver7dMap.has(key)) {
      nonSolver7dMap.set(key, { lastPage: pg, explicitExit: null, events: new Set(), pages: new Set(), interacted: false });
    }
    const cur = nonSolver7dMap.get(key)!;
    cur.events.add(row.event_name);
    cur.pages.add(pg);
    if (row.event_name === "page_leave") {
      if (meta.interacted === true) cur.interacted = true;
      if (meta.is_tab_exit === true) cur.explicitExit = pg;
      cur.lastPage = pg;
    } else if (row.event_name === "website_visit" || row.event_name === "page_view" || row.event_name === "session_started") {
      cur.lastPage = pg;
    } else {
      cur.interacted = true;
    }
  }
  const ns7dList = [...nonSolver7dMap.values()].filter(
    (v) => v.events.has("website_visit") || v.events.has("page_view") || v.events.has("session_started")
  );
  const ns7dExitCounts = new Map<string, number>();
  const ns7dReasonCounts = new Map<string, number>();
  for (const v of ns7dList) {
    const exit = v.explicitExit || v.lastPage || "/";
    ns7dExitCounts.set(exit, (ns7dExitCounts.get(exit) ?? 0) + 1);
    let reason = "Silent Browse & Left";
    if (v.events.has("checkout_opened")) reason = "Opened Checkout & Abandoned";
    else if (v.events.has("rookie_pass_modal_viewed") || v.events.has("hard_limit_blocked")) reason = "Hit Paywall / Gate";
    else if (v.events.has("question_opened") || v.events.has("daily_practice_started")) reason = "Opened Question Without Solving";
    else if (v.events.has("test_created") || v.events.has("test_started")) reason = "Visited/Started Test Without Solving";
    else if (!v.interacted && v.pages.size <= 1) reason = "Instant Single-Page Bounce";
    ns7dReasonCounts.set(reason, (ns7dReasonCounts.get(reason) ?? 0) + 1);
  }
  const nonSolvingVisitors7d = {
    uniqueVisitors: vis7d.size,
    nonSolversCount: ns7dList.length,
    nonSolverPct: vis7d.size > 0 ? Math.min(100, Math.round((ns7dList.length / vis7d.size) * 100)) : 0,
    topExitPages: [...ns7dExitCounts.entries()].map(([page, count]) => ({ page, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    topLeaveReasons: [...ns7dReasonCounts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, 5),
  };

  // ── Solved Questions Breakdown (Today & 30d) ───────────────────────────────
  const summarizeSolved = (events: typeof allSnapshot.solvedEvents) => {
    const featStats = new Map<
      FeatureKey,
      { count: number; users: Set<string>; known: number; correct: number }
    >();
    for (const k of ALL_FEATURE_KEYS) {
      featStats.set(k, { count: 0, users: new Set(), known: 0, correct: 0 });
    }

    const chapStats = new Map<
      string,
      { chapter: string; subject: string; count: number; known: number; correct: number }
    >();

    let timeSum = 0;
    let timeCount = 0;
    let knownTotal = 0;
    let correctTotal = 0;

    for (const ev of events) {
      const fb = featStats.get(ev.feature);
      if (fb) {
        fb.count++;
        if (ev.userId) fb.users.add(ev.userId);
        if (ev.isCorrect !== null) {
          fb.known++;
          if (ev.isCorrect) fb.correct++;
        }
      }
      if (ev.timeSec > 0) {
        timeSum += ev.timeSec;
        timeCount++;
      }
      if (ev.isCorrect !== null) {
        knownTotal++;
        if (ev.isCorrect) correctTotal++;
      }
      if (ev.chapter) {
        const ch = ev.chapter.trim();
        const sub = ev.subject?.trim() || "General";
        if (!chapStats.has(ch)) {
          chapStats.set(ch, { chapter: ch, subject: sub, count: 0, known: 0, correct: 0 });
        }
        const cb = chapStats.get(ch)!;
        if (cb.subject === "General" && sub !== "General") cb.subject = sub;
        cb.count++;
        if (ev.isCorrect !== null) {
          cb.known++;
          if (ev.isCorrect) cb.correct++;
        }
      }
    }

    const total = events.length;
    const breakdown = ALL_FEATURE_KEYS.map((k) => {
      const s = featStats.get(k)!;
      return {
        feature: k,
        label: FEATURE_META[k].label,
        count: s.count,
        uniqueUsers: s.users.size,
        pct: total > 0 ? Math.round((s.count / total) * 100) : 0,
        accuracyPct: s.known > 0 ? Math.round((s.correct / s.known) * 100) : null,
      };
    }).sort((a, b) => b.count - a.count);

    const chapters = [...chapStats.values()];
    const topChapters = [...chapters]
      .sort((a, b) => b.count - a.count)
      .slice(0, 15)
      .map((c) => ({
        chapter: c.chapter,
        subject: c.subject,
        count: c.count,
        accuracyPct: c.known > 0 ? Math.round((c.correct / c.known) * 100) : null,
      }));

    const hardestChapters = chapters
      .filter((c) => c.known >= 10)
      .map((c) => ({
        chapter: c.chapter,
        subject: c.subject,
        count: c.count,
        accuracyPct: Math.round((c.correct / c.known) * 100),
      }))
      .sort((a, b) => a.accuracyPct - b.accuracyPct)
      .slice(0, 10);

    return {
      total,
      avgTimeSec: timeCount > 0 ? Math.round(timeSum / timeCount) : 0,
      accuracyPct: knownTotal > 0 ? Math.round((correctTotal / knownTotal) * 100) : 0,
      breakdown,
      topChapters,
      hardestChapters,
    };
  };

  const solvedToday = allSnapshot.solvedEvents.filter((e) => (e.ts ?? "") >= todayISO);
  const solved30d = allSnapshot.solvedEvents.filter((e) => (e.ts ?? "") >= thirtyDaysISO);
  const todayStats = summarizeSolved(solvedToday);
  const thirtyDayStats = summarizeSolved(solved30d);

  // ── Retention & Drop-off Intelligence ──────────────────────────────────────
  const userFirstChapter = new Map<string, { ts: string; label: string }>();
  for (const ev of allSnapshot.solvedEvents) {
    if (!ev.userId || !ev.ts) continue;
    const desc = ev.chapter
      ? `${FEATURE_META[ev.feature]?.label ?? ev.feature} · ${ev.chapter}`
      : FEATURE_META[ev.feature]?.label ?? ev.feature;
    const cur = userFirstChapter.get(ev.userId);
    if (!cur || ev.ts < cur.ts) userFirstChapter.set(ev.userId, { ts: ev.ts, label: desc });
  }

  let neverRetProduct = 0;
  const dropoffChapCounts = new Map<string, number>();
  const freq = { d1: 0, d2_3: 0, d4_7: 0, d8_14: 0, d15p: 0 };
  let paidTotalAct = 0;
  let paidRepeat = 0;
  let freeTotalAct = 0;
  let freeRepeat = 0;

  userDaysAllTime.forEach((days, uid) => {
    const n = days.size;
    if (n === 1) {
      freq.d1++;
      const fa = userFirstActivity.get(uid);
      if (fa && nowMs - new Date(fa).getTime() >= ONE_DAY_MS) {
        neverRetProduct++;
        const chLabel = userFirstChapter.get(uid)?.label ?? "Unknown / Passive";
        dropoffChapCounts.set(chLabel, (dropoffChapCounts.get(chLabel) ?? 0) + 1);
      }
    } else if (n <= 3) freq.d2_3++;
    else if (n <= 7) freq.d4_7++;
    else if (n <= 14) freq.d8_14++;
    else freq.d15p++;

    if (paidUserIds.has(uid)) {
      paidTotalAct++;
      if (n >= 2) paidRepeat++;
    } else {
      freeTotalAct++;
      if (n >= 2) freeRepeat++;
    }
  });

  const totalProdUsers = userDaysAllTime.size;
  const repeatUsersCount = totalProdUsers - freq.d1;

  // Rolling D1..D7 cohorts over last 30 days
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const firstSeenDay = new Map<string, string>();
  userDaysAllTime.forEach((days, uid) => {
    firstSeenDay.set(uid, [...days].sort()[0]);
  });
  const cohortMap = new Map<string, Set<string>>();
  firstSeenDay.forEach((d, uid) => {
    if (!cohortMap.has(d)) cohortMap.set(d, new Set());
    cohortMap.get(d)!.add(uid);
  });

  const rollingDnSums = new Array<number>(7).fill(0);
  const rollingDnCounts = new Array<number>(7).fill(0);
  for (let c = 29; c >= 0; c--) {
    const cDate = new Date(todayUtc.getTime() - c * ONE_DAY_MS);
    const cKey = cDate.toISOString().slice(0, 10);
    const cohort = cohortMap.get(cKey);
    if (!cohort || cohort.size === 0) continue;
    for (let n = 1; n <= 7; n++) {
      const target = new Date(cDate.getTime() + n * ONE_DAY_MS);
      if (target > todayUtc) continue;
      const tKey = target.toISOString().slice(0, 10);
      const ret = [...cohort].filter((uid) => userDaysAllTime.get(uid)?.has(tKey)).length;
      rollingDnSums[n - 1] += Math.round((ret / cohort.size) * 100);
      rollingDnCounts[n - 1]++;
    }
  }
  const rollingD1toD7Pct = rollingDnSums.map((s, idx) =>
    rollingDnCounts[idx] > 0 ? Math.round(s / rollingDnCounts[idx]) : null
  );

  // Monthly retention
  const thisMonthKey = todayUtc.toISOString().slice(0, 7);
  const lastMonthKey = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
  const lastMoSet = new Set<string>();
  const thisMoSet = new Set<string>();
  userMonthsAllTime.forEach((m, uid) => {
    if (m.has(lastMonthKey)) lastMoSet.add(uid);
    if (m.has(thisMonthKey)) thisMoSet.add(uid);
  });
  const monthlyRetained = [...lastMoSet].filter((uid) => thisMoSet.has(uid)).length;
  const monthlyRetentionPct =
    lastMoSet.size > 0 ? Math.round((monthlyRetained / lastMoSet.size) * 100) : 0;

  // Never returned after signup (24h rule)
  let under24hExcluded = 0;
  let zeroActivityAfterSignup = 0;
  let day1OnlyAfterSignup = 0;
  for (const u of authUsers) {
    if (nowMs - new Date(u.created_at).getTime() < ONE_DAY_MS) {
      under24hExcluded++;
      continue;
    }
    const days = userDaysAllTime.get(u.id);
    if (!days || days.size === 0) zeroActivityAfterSignup++;
    else if (days.size === 1) day1OnlyAfterSignup++;
  }
  const evaluatedSignups = Math.max(1, totalAuthAccounts - under24hExcluded);
  const droppedAfterSignup = zeroActivityAfterSignup + day1OnlyAfterSignup;

  // ── Feature Funnels (30d analytics + tests) ────────────────────────────────
  const featUserDays = new Map<string, Map<string, Set<string>>>();
  const featEventCounts = new Map<string, number>();
  const solDurations = new Map<string, number[]>();
  const testEvtSets: Record<string, Set<string>> = {
    test_created: new Set(),
    test_started: new Set(),
    test_completed: new Set(),
    test_abandoned: new Set(),
  };
  const sessionAct = new Map<string, { answered: number; correct: number; sid: string }>();
  const firstSession = new Map<string, string>();
  const dpStarted = new Set<string>();
  const dpCompleted = new Set<string>();
  let dpAnswers = 0;
  let insightsDrillsStarted = 0;
  const hintUserDays = new Map<string, Set<string>>();
  let hintUses = 0;
  const competeClickUsers = new Set<string>();
  let competeMatchmaking = 0;
  let competeMade = 0;
  let competeStarted = 0;
  let competeCompleted = 0;
  let competeRematch = 0;
  const competePlayerDays = new Map<string, Set<string>>();

  for (const e of analytics30d) {
    const feat = e.feature ?? "";
    const evt = e.event_name ?? "";
    const sid = e.student_id ?? "";
    const sess = e.session_id ?? "";
    const ts = e.ts ?? "";
    const meta = e.metadata ?? {};

    if (feat && feat !== "revision" && sid && ts && isActiveFeatureEvent(evt, e.duration_ms)) {
      if (!featUserDays.has(feat)) featUserDays.set(feat, new Map());
      const um = featUserDays.get(feat)!;
      if (!um.has(sid)) um.set(sid, new Set());
      um.get(sid)!.add(ts.slice(0, 10));
      featEventCounts.set(feat, (featEventCounts.get(feat) ?? 0) + 1);
    }

    if (evt === "insights_drill_started") insightsDrillsStarted++;

    if (evt === "solution_read" && typeof e.duration_ms === "number") {
      const f = feat || "unknown";
      if (!solDurations.has(f)) solDurations.set(f, []);
      solDurations.get(f)!.push(e.duration_ms);
    }

    if (testEvtSets[evt]) {
      testEvtSets[evt].add(e.test_id || sid || ts);
    }

    if (sid && sess) {
      if (!firstSession.has(sid)) firstSession.set(sid, sess);
      const sk = `${sid}::${sess}`;
      if (evt === "question_answered" || evt === "compete_question_answered" || evt === "insights_question_answered") {
        if (!sessionAct.has(sk)) sessionAct.set(sk, { answered: 0, correct: 0, sid });
        sessionAct.get(sk)!.answered++;
        if (meta.correct === true) sessionAct.get(sk)!.correct++;
      } else if (evt === "question_correct") {
        if (!sessionAct.has(sk)) sessionAct.set(sk, { answered: 0, correct: 0, sid });
        sessionAct.get(sk)!.correct++;
      }
    }

    if (feat === "daily_practice") {
      if (evt === "daily_practice_started" && sid) dpStarted.add(sid);
      if (evt === "daily_practice_completed" && sid) dpCompleted.add(sid);
      if (evt === "question_answered") dpAnswers++;
    }

    if (evt === "equation_hint_used") {
      hintUses++;
      if (sid && ts) {
        if (!hintUserDays.has(sid)) hintUserDays.set(sid, new Set());
        hintUserDays.get(sid)!.add(ts.slice(0, 10));
      }
    }

    if (feat === "compete" || evt.startsWith("compete_")) {
      if (evt === "compete_button_clicked" && sid) competeClickUsers.add(sid);
      if (evt === "compete_matchmaking_started") competeMatchmaking++;
      if (evt === "compete_match_made") competeMade++;
      if (evt === "compete_match_started") competeStarted++;
      if (evt === "compete_match_completed") competeCompleted++;
      if (evt === "compete_rematch_clicked") competeRematch++;
      if (sid && ts) {
        if (!competePlayerDays.has(sid)) competePlayerDays.set(sid, new Set());
        competePlayerDays.get(sid)!.add(ts.slice(0, 10));
      }
    }
  }

  let activatedUsers = 0;
  firstSession.forEach((sess, sid) => {
    const s = sessionAct.get(`${sid}::${sess}`);
    if (s && s.answered >= 3 && s.correct >= 1) activatedUsers++;
  });

  const repeatByFeature = [...featUserDays.entries()]
    .map(([feature, uMap]) => {
      const totalStudents = uMap.size;
      const repeatStudents = [...uMap.values()].filter((d) => d.size > 1).length;
      const evs = featEventCounts.get(feature) ?? 0;
      return {
        feature,
        totalStudents,
        repeatStudents,
        repeatRatePct: totalStudents > 0 ? Math.round((repeatStudents / totalStudents) * 100) : 0,
        avgEventsPerUser: totalStudents > 0 ? Number((evs / totalStudents).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.totalStudents - a.totalStudents);

  const solutionRead = [...solDurations.entries()].map(([feature, arr]) => {
    arr.sort((a, b) => a - b);
    const avg = arr.reduce((s, n) => s + n, 0) / arr.length;
    const p50 = arr[Math.floor(arr.length * 0.5)] ?? 0;
    const p90 = arr[Math.floor(arr.length * 0.9)] ?? 0;
    const over10 = arr.filter((d) => d >= 10_000).length;
    return {
      feature,
      count: arr.length,
      avgSec: Number((avg / 1000).toFixed(1)),
      p50Sec: Number((p50 / 1000).toFixed(1)),
      p90Sec: Number((p90 / 1000).toFixed(1)),
      pctOver10s: Math.round((over10 / arr.length) * 100),
    };
  });

  // ── Monetization, Checkouts & Daily Limit Exceeded ─────────────────────────
  const paidOrders = orders.filter((o) => o.status === "paid");
  const totalRevenueINR = Math.round(paidOrders.reduce((s, o) => s + ((o.amount as number) ?? 0), 0) / 100);
  const mrrINR = Math.round(
    paidOrders
      .filter((o) => o.paid_at && new Date(o.paid_at as string) >= monthStart)
      .reduce((s, o) => s + ((o.amount as number) ?? 0), 0) / 100
  );
  const prevMrrINR = Math.round(
    paidOrders
      .filter((o) => {
        if (!o.paid_at) return false;
        const d = new Date(o.paid_at as string);
        return d >= prevMonthStart && d < prevMonthEnd;
      })
      .reduce((s, o) => s + ((o.amount as number) ?? 0), 0) / 100
  );
  const mrrGrowthPct = prevMrrINR > 0 ? Math.round(((mrrINR - prevMrrINR) / prevMrrINR) * 100) : null;
  const revenueTodayINR = Math.round(
    paidOrders
      .filter((o) => o.paid_at && (o.paid_at as string) >= todayISO)
      .reduce((s, o) => s + ((o.amount as number) ?? 0), 0) / 100
  );
  const checkoutToday = orders.filter((o) => (o.created_at as string) >= todayISO).length;
  const paidToday = paidOrders.filter((o) => o.paid_at && (o.paid_at as string) >= todayISO).length;

  const payingSet = new Set(paidOrders.map((o) => o.user_id as string));
  const activePassSet = new Set(
    entitlements.filter((e) => (e.access_until as string) > nowIso).map((e) => e.user_id as string)
  );
  const churnedPaidUsers = [...payingSet].filter((id) => !activePassSet.has(id)).length;

  const checkoutByUser = new Map<string, { count: number; paid: boolean }>();
  for (const o of orders) {
    const uid = o.user_id as string;
    if (!uid) continue;
    if (!checkoutByUser.has(uid)) checkoutByUser.set(uid, { count: 0, paid: false });
    const entry = checkoutByUser.get(uid)!;
    entry.count++;
    if (o.status === "paid") entry.paid = true;
  }
  const multiOpeners = [...checkoutByUser.entries()].filter(([, v]) => v.count > 1);
  const multiConverted = multiOpeners.filter(([uid, v]) => v.paid || paidUserIds.has(uid)).length;

  // Free-to-paid conversion deep-dive
  const firstPaidOrder = new Map<string, (typeof paidOrders)[0]>();
  for (const o of paidOrders) {
    const uid = o.user_id as string;
    const pAt = o.paid_at as string;
    if (!uid || !pAt) continue;
    if (!firstPaidOrder.has(uid) || pAt < (firstPaidOrder.get(uid)!.paid_at as string)) {
      firstPaidOrder.set(uid, o);
    }
  }
  const solvedByUser = new Map<string, typeof allSnapshot.solvedEvents>();
  for (const ev of allSnapshot.solvedEvents) {
    if (!ev.userId) continue;
    if (!solvedByUser.has(ev.userId)) solvedByUser.set(ev.userId, []);
    solvedByUser.get(ev.userId)!.push(ev);
  }
  const daysToConvList: number[] = [];
  const qBeforeList: number[] = [];
  const tBeforeList: number[] = [];
  const triggerCounts = new Map<string, number>();
  const convBuckets = { under24h: 0, d1to3: 0, d4to7: 0, d8to14: 0, d15p: 0 };

  firstPaidOrder.forEach((o, uid) => {
    const paidAt = o.paid_at as string;
    const signupAt = authSignupMap.get(uid) || (o.created_at as string);
    const days = Math.max(0, (new Date(paidAt).getTime() - new Date(signupAt).getTime()) / ONE_DAY_MS);
    daysToConvList.push(Number(days.toFixed(1)));
    if (days < 1) convBuckets.under24h++;
    else if (days <= 3) convBuckets.d1to3++;
    else if (days <= 7) convBuckets.d4to7++;
    else if (days <= 14) convBuckets.d8to14++;
    else convBuckets.d15p++;

    const sBefore = (solvedByUser.get(uid) ?? []).filter((ev) => !ev.ts || ev.ts < paidAt);
    qBeforeList.push(sBefore.length);
    const tBefore = allSnapshot.testAttempts.filter((t) => t.user_id === uid && t.created_at < paidAt);
    tBeforeList.push(tBefore.length);

    let lastDesc = sBefore.length > 0 ? "Question Solving" : tBefore.length > 0 ? "Test" : "Direct Upgrade";
    let lastTs = "";
    for (const ev of sBefore) {
      if (ev.ts && ev.ts > lastTs) {
        lastTs = ev.ts;
        lastDesc = FEATURE_META[ev.feature]?.label ?? ev.feature;
      }
    }
    triggerCounts.set(lastDesc, (triggerCounts.get(lastDesc) ?? 0) + 1);
  });

  daysToConvList.sort((a, b) => a - b);
  const convCount = Math.max(1, firstPaidOrder.size);

  // Daily limit exceeded (>3 Qs/day)
  const userDayQ = new Map<string, Map<string, number>>();
  for (const ev of allSnapshot.solvedEvents) {
    if (!ev.userId || !ev.ts) continue;
    const d = ev.ts.slice(0, 10);
    if (!userDayQ.has(ev.userId)) userDayQ.set(ev.userId, new Map());
    const dm = userDayQ.get(ev.userId)!;
    dm.set(d, (dm.get(d) ?? 0) + 1);
  }
  let exceededCount = 0;
  let paidExceeded = 0;
  let freeExceeded = 0;
  const limBuckets = { q4to5: 0, q6to10: 0, q11to20: 0, q21plus: 0 };
  userDayQ.forEach((dm, uid) => {
    let maxQ = 0;
    dm.forEach((cnt) => {
      if (cnt > maxQ) maxQ = cnt;
    });
    if (maxQ > 3) {
      exceededCount++;
      if (paidUserIds.has(uid)) paidExceeded++;
      else freeExceeded++;
      if (maxQ <= 5) limBuckets.q4to5++;
      else if (maxQ <= 10) limBuckets.q6to10++;
      else if (maxQ <= 20) limBuckets.q11to20++;
      else limBuckets.q21plus++;
    }
  });

  // Gamification & bank
  const activeStreaksGt0 = streakRows.filter((r) => (r.current_streak ?? 0) > 0).length;
  const avgCurrentStreak =
    streakRows.length > 0
      ? Number(
          (streakRows.reduce((s, r) => s + ((r.current_streak as number) ?? 0), 0) / streakRows.length).toFixed(1)
        )
      : 0;
  const maxLongestStreak =
    streakRows.length > 0 ? Math.max(...streakRows.map((r) => (r.longest_streak as number) ?? 0)) : 0;

  const avgXp =
    xpRows.length > 0
      ? Math.round(xpRows.reduce((s, r) => s + ((r.total_xp as number) ?? 0), 0) / xpRows.length)
      : 0;
  const maxXp = xpRows.length > 0 ? Math.max(...xpRows.map((r) => (r.total_xp as number) ?? 0)) : 0;

  const tCreated = testEvtSets.test_created.size;
  const tStarted = testEvtSets.test_started.size;
  const tCompleted = testEvtSets.test_completed.size;
  const tAbandoned = testEvtSets.test_abandoned.size;

  const hintRepeat = [...hintUserDays.values()].filter((d) => d.size > 1).length;
  const competeRepeat = [...competePlayerDays.values()].filter((d) => d.size > 1).length;

  const snapshot: PlatformIntelligenceSnapshot = {
    generatedAt: nowIso,
    cacheHit: false,
    summary: {
      accounts: {
        totalAuthAccounts,
        totalOnboardedStudents,
        onboardingCompletionPct,
        newSignupsToday: signupDayCounts[todayStr] ?? 0,
        newSignupsLast7d,
        newSignupsLast30d,
        signupTimeseries14d,
      },
      demographics: {
        byClass,
        byExam,
        usersWithPhone,
        avgRookieCoins: totalOnboardedStudents > 0 ? Math.round(totalCoins / totalOnboardedStudents) : 0,
        maxRookieCoins: maxCoins,
      },
      engagement: {
        dau,
        wau,
        mau,
        stickinessPct,
        dauYesterday: yesterdaySet.size,
        dayOverDayRetentionPct,
        dauTimeseries14d,
        websiteVisitsToday,
        websiteVisits7d,
        websiteVisits30d,
        uniqueVisitorsToday: visToday.size,
        uniqueVisitors7d: vis7d.size,
        uniqueVisitors30d: vis30d.size,
        visitorToActiveTodayPct: visToday.size > 0 ? Math.min(100, Math.round((dau / visToday.size) * 100)) : 0,
        mobilePct,
        desktopPct,
        mobileUsers30d: mobileSessions.size,
        desktopUsers30d: desktopSessions.size,
        peakStudyHoursIST,
        nonSolvingVisitors7d,
      },
      activityTodayAnd30d: {
        questionsSolvedToday: todayStats.total,
        avgTimeSecToday: todayStats.avgTimeSec,
        accuracyTodayPct: todayStats.accuracyPct,
        questionsSolved30d: thirtyDayStats.total,
        avgTimeSec30d: thirtyDayStats.avgTimeSec,
        accuracy30dPct: thirtyDayStats.accuracyPct,
        featureBreakdownToday: todayStats.breakdown,
        featureBreakdown30d: thirtyDayStats.breakdown,
        topChapters30d: thirtyDayStats.topChapters,
        hardestChapters30d: thirtyDayStats.hardestChapters,
      },
      retentionAndDropoffs: {
        totalProductUsersAllTime: totalProdUsers,
        repeatUsersCount,
        repeatUsageRatePct: totalProdUsers > 0 ? Math.round((repeatUsersCount / totalProdUsers) * 100) : 0,
        usageFrequencyDistribution: [
          { label: "1 day only", count: freq.d1, pct: totalProdUsers > 0 ? Math.round((freq.d1 / totalProdUsers) * 100) : 0 },
          { label: "2–3 days", count: freq.d2_3, pct: totalProdUsers > 0 ? Math.round((freq.d2_3 / totalProdUsers) * 100) : 0 },
          { label: "4–7 days", count: freq.d4_7, pct: totalProdUsers > 0 ? Math.round((freq.d4_7 / totalProdUsers) * 100) : 0 },
          { label: "8–14 days", count: freq.d8_14, pct: totalProdUsers > 0 ? Math.round((freq.d8_14 / totalProdUsers) * 100) : 0 },
          { label: "15+ days", count: freq.d15p, pct: totalProdUsers > 0 ? Math.round((freq.d15p / totalProdUsers) * 100) : 0 },
        ],
        rollingD1toD7Pct,
        monthlyRetentionPct,
        lastMonthActive: lastMoSet.size,
        thisMonthActive: thisMoSet.size,
        monthlyRetained,
        neverReturnedAfterUsing: {
          evaluatedUsers: totalProdUsers,
          droppedCount: neverRetProduct,
          droppedPct: totalProdUsers > 0 ? Math.round((neverRetProduct / totalProdUsers) * 100) : 0,
          topDropoffFirstChapters: topCounts(dropoffChapCounts, 8),
        },
        neverReturnedAfterSignup: {
          evaluatedSignups,
          under24hExcluded,
          droppedCount: droppedAfterSignup,
          droppedPct: Math.round((droppedAfterSignup / evaluatedSignups) * 100),
          zeroActivityCount: zeroActivityAfterSignup,
          zeroActivityPct: Math.round((zeroActivityAfterSignup / evaluatedSignups) * 100),
          day1OnlyCount: day1OnlyAfterSignup,
          day1OnlyPct: Math.round((day1OnlyAfterSignup / evaluatedSignups) * 100),
        },
        paidVsFreeRepeatRatePct: {
          paidTotal: paidTotalAct,
          paidRepeatPct: paidTotalAct > 0 ? Math.round((paidRepeat / paidTotalAct) * 100) : 0,
          freeTotal: freeTotalAct,
          freeRepeatPct: freeTotalAct > 0 ? Math.round((freeRepeat / freeTotalAct) * 100) : 0,
        },
      },
      featureFunnels30d: {
        activation: {
          totalFirstSessionUsers: firstSession.size,
          activatedUsers,
          activationRatePct: firstSession.size > 0 ? Math.round((activatedUsers / firstSession.size) * 100) : 0,
          threshold: ">= 3 questions answered + >= 1 correct in first session",
        },
        repeatByFeature,
        testFunnelAllTime: {
          created: tCreated,
          started: tStarted,
          completed: tCompleted,
          abandoned: tAbandoned,
          startRatePct: tCreated > 0 ? Math.round((tStarted / tCreated) * 100) : 0,
          completeRatePct: tStarted > 0 ? Math.round((tCompleted / tStarted) * 100) : 0,
          abandonRatePct: tStarted > 0 ? Math.round((tAbandoned / tStarted) * 100) : 0,
        },
        solutionRead,
        dailyPractice: {
          startedUsers: dpStarted.size,
          completedUsers: dpCompleted.size,
          completionRatePct: dpStarted.size > 0 ? Math.round((dpCompleted.size / dpStarted.size) * 100) : 0,
          totalAnswers: dpAnswers,
        },
        compete: {
          clickedUsers: competeClickUsers.size,
          matchmakingStarted: competeMatchmaking,
          matchesMade: competeMade,
          matchesStarted: competeStarted,
          matchesCompleted: competeCompleted,
          completionRatePct: competeStarted > 0 ? Math.round((competeCompleted / competeStarted) * 100) : 0,
          rematchCount: competeRematch,
          uniquePlayers: competePlayerDays.size,
          repeatPlayers: competeRepeat,
          repeatRatePct: competePlayerDays.size > 0 ? Math.round((competeRepeat / competePlayerDays.size) * 100) : 0,
        },
        equationHints: {
          totalUses: hintUses,
          uniqueUsers: hintUserDays.size,
          repeatRatePct: hintUserDays.size > 0 ? Math.round((hintRepeat / hintUserDays.size) * 100) : 0,
        },
        weakTopicSolving: (() => {
          const ins = thirtyDayStats.breakdown.find((b) => b.feature === "insights");
          return {
            drillsStarted: insightsDrillsStarted,
            questionsAnswered: ins?.count ?? 0,
            uniqueUsers: ins?.uniqueUsers ?? 0,
            accuracyPct: ins?.accuracyPct ?? null,
          };
        })(),
      },
      monetizationAndFriction: {
        totalRevenueINR,
        mrrINR,
        prevMrrINR,
        mrrGrowthPct,
        arrINR: mrrINR * 12,
        revenueTodayINR,
        checkoutStartsTotal: orders.length,
        paidOrdersTotal: paidOrders.length,
        checkoutConversionPct: orders.length > 0 ? Math.round((paidOrders.length / orders.length) * 100) : 0,
        checkoutToday,
        paidToday,
        uniquePayingUsers: payingSet.size,
        activePasses: activePassSet.size,
        churnedPaidUsers,
        churnRatePct: payingSet.size > 0 ? Math.round((churnedPaidUsers / payingSet.size) * 100) : 0,
        avgLtvINR: payingSet.size > 0 ? Math.round(totalRevenueINR / payingSet.size) : 0,
        multiCheckoutOpeners: {
          totalUniqueCheckoutUsers: checkoutByUser.size,
          multiOpenersCount: multiOpeners.length,
          multiConvertedCount: multiConverted,
          multiAbandonedCount: multiOpeners.length - multiConverted,
        },
        freeToPaidConversion: {
          avgDaysToConvert:
            daysToConvList.length > 0
              ? Number((daysToConvList.reduce((a, b) => a + b, 0) / daysToConvList.length).toFixed(1))
              : 0,
          medianDaysToConvert: daysToConvList[Math.floor(daysToConvList.length / 2)] ?? 0,
          avgQuestionsBeforePaying:
            qBeforeList.length > 0 ? Math.round(qBeforeList.reduce((a, b) => a + b, 0) / qBeforeList.length) : 0,
          avgTestsBeforePaying:
            tBeforeList.length > 0
              ? Number((tBeforeList.reduce((a, b) => a + b, 0) / tBeforeList.length).toFixed(1))
              : 0,
          speedBuckets: [
            { label: "< 24 hrs", count: convBuckets.under24h, pct: Math.round((convBuckets.under24h / convCount) * 100) },
            { label: "1–3 days", count: convBuckets.d1to3, pct: Math.round((convBuckets.d1to3 / convCount) * 100) },
            { label: "4–7 days", count: convBuckets.d4to7, pct: Math.round((convBuckets.d4to7 / convCount) * 100) },
            { label: "8–14 days", count: convBuckets.d8to14, pct: Math.round((convBuckets.d8to14 / convCount) * 100) },
            { label: "15+ days", count: convBuckets.d15p, pct: Math.round((convBuckets.d15p / convCount) * 100) },
          ],
          topTriggerFeatures: topCounts(triggerCounts, 6).map((t) => ({ trigger: t.label, count: t.count })),
        },
        limitExceededUsers: {
          totalSolversAllTime: userDayQ.size,
          exceeded3QDayUsers: exceededCount,
          exceededPct: userDayQ.size > 0 ? Math.round((exceededCount / userDayQ.size) * 100) : 0,
          paidAmongExceeded: paidExceeded,
          freeAmongExceeded: freeExceeded,
          buckets: limBuckets,
        },
        customSalesActiveCount: Math.max(customSalesCountRes.count ?? 0, activeCustomSalesInAuth),
      },
      gamificationAndBank: {
        streaksRecorded: streakRows.length,
        activeStreaksGt0,
        avgCurrentStreak,
        maxLongestStreak,
        xpUsersCount: xpRows.length,
        avgXp,
        maxXp,
        surveyResponsesCount: surveyCountRes.count ?? 0,
        wrongBookmarksCount: wrongBookmarkCountRes.count ?? 0,
        abilityVectorsCount: abilityVecCountRes.count ?? 0,
        jeeMainsCount: jeeMainsCountRes.count ?? 0,
        jeeAdvCount: jeeAdvCountRes.count ?? 0,
      },
    },
    queryErrors: errors,
  };

  cachedSnapshot = {
    data: snapshot,
    expiresAt: Date.now() + SNAPSHOT_TTL_MS,
  };

  return snapshot;
}

export function formatSnapshotForPrompt(
  summary: PlatformIntelligenceSnapshot["summary"],
  mode: "compact" | "minimal" = "compact"
): string {
  const s = summary;
  const compact = {
    accounts: {
      auth: s.accounts.totalAuthAccounts,
      onboarded: s.accounts.totalOnboardedStudents,
      onboardPct: s.accounts.onboardingCompletionPct,
      today: s.accounts.newSignupsToday,
      last7d: s.accounts.newSignupsLast7d,
      last30d: s.accounts.newSignupsLast30d,
      ...(mode === "compact"
        ? {
            daily14d: s.accounts.signupTimeseries14d
              .map((d) => `${d.date.slice(5)}:${d.count}`)
              .join(","),
          }
        : {}),
    },
    demographics: {
      byClass: s.demographics.byClass.slice(0, 5).map((x) => `${x.label}:${x.count}(${x.pct}%)`),
      byExam: s.demographics.byExam.slice(0, 5).map((x) => `${x.label}:${x.count}(${x.pct}%)`),
      phoneUsers: s.demographics.usersWithPhone,
      avgCoins: s.demographics.avgRookieCoins,
    },
    engagement: {
      dau: s.engagement.dau,
      dauYest: s.engagement.dauYesterday,
      wau: s.engagement.wau,
      mau: s.engagement.mau,
      stickinessPct: s.engagement.stickinessPct,
      dodRetentionPct: s.engagement.dayOverDayRetentionPct,
      visitsToday: s.engagement.websiteVisitsToday,
      visits7d: s.engagement.websiteVisits7d,
      visits30d: s.engagement.websiteVisits30d,
      uniqVisToday: s.engagement.uniqueVisitorsToday,
      uniqVis30d: s.engagement.uniqueVisitors30d,
      visToActivePct: s.engagement.visitorToActiveTodayPct,
      mobilePct: s.engagement.mobilePct,
      desktopPct: s.engagement.desktopPct,
      ...(mode === "compact"
        ? {
            dau14d: s.engagement.dauTimeseries14d
              .map((d) => `${d.date.slice(5)}:${d.dau}`)
              .join(","),
            peakHoursIST: s.engagement.peakStudyHoursIST
              .slice(0, 4)
              .map((h) => `${h.label}:${h.events}`)
              .join(","),
            nonSolvers7d: s.engagement.nonSolvingVisitors7d,
          }
        : {}),
    },
    activity: {
      solvedToday: s.activityTodayAnd30d.questionsSolvedToday,
      accTodayPct: s.activityTodayAnd30d.accuracyTodayPct,
      avgSecToday: s.activityTodayAnd30d.avgTimeSecToday,
      solved30d: s.activityTodayAnd30d.questionsSolved30d,
      acc30dPct: s.activityTodayAnd30d.accuracy30dPct,
      avgSec30d: s.activityTodayAnd30d.avgTimeSec30d,
      byFeature30d: s.activityTodayAnd30d.featureBreakdown30d.map((f) => ({
        f: f.feature,
        n: f.count,
        u: f.uniqueUsers,
        pct: f.pct,
        acc: f.accuracyPct,
      })),
      ...(mode === "compact"
        ? {
            byFeatureToday: s.activityTodayAnd30d.featureBreakdownToday
              .filter((f) => f.count > 0)
              .map((f) => `${f.feature}:${f.count}(u=${f.uniqueUsers})`),
            topChapters30d: s.activityTodayAnd30d.topChapters30d
              .slice(0, 6)
              .map((c) => `${c.chapter}[${c.subject}]:${c.count}(acc=${c.accuracyPct ?? "-"}%)`),
            hardestChapters30d: s.activityTodayAnd30d.hardestChapters30d
              .slice(0, 5)
              .map((c) => `${c.chapter}:${c.accuracyPct}%(n=${c.count})`),
          }
        : {}),
    },
    retention: {
      prodUsers: s.retentionAndDropoffs.totalProductUsersAllTime,
      repeatUsers: s.retentionAndDropoffs.repeatUsersCount,
      repeatPct: s.retentionAndDropoffs.repeatUsageRatePct,
      rollingD1toD7Pct: s.retentionAndDropoffs.rollingD1toD7Pct,
      monthlyRetPct: s.retentionAndDropoffs.monthlyRetentionPct,
      neverRetAfterUse: {
        eval: s.retentionAndDropoffs.neverReturnedAfterUsing.evaluatedUsers,
        dropped: s.retentionAndDropoffs.neverReturnedAfterUsing.droppedCount,
        pct: s.retentionAndDropoffs.neverReturnedAfterUsing.droppedPct,
        ...(mode === "compact"
          ? {
              topFirst: s.retentionAndDropoffs.neverReturnedAfterUsing.topDropoffFirstChapters
                .slice(0, 4)
                .map((x) => `${x.label}:${x.count}`),
            }
          : {}),
      },
      neverRetAfterSignup: s.retentionAndDropoffs.neverReturnedAfterSignup,
      paidVsFreeRepeat: s.retentionAndDropoffs.paidVsFreeRepeatRatePct,
    },
    funnels30d: {
      activation: {
        firstSessUsers: s.featureFunnels30d.activation.totalFirstSessionUsers,
        activated: s.featureFunnels30d.activation.activatedUsers,
        ratePct: s.featureFunnels30d.activation.activationRatePct,
      },
      repeatByFeature: s.featureFunnels30d.repeatByFeature.map((r) => ({
        f: r.feature,
        u: r.totalStudents,
        rep: r.repeatStudents,
        pct: r.repeatRatePct,
      })),
      testFunnel: s.featureFunnels30d.testFunnelAllTime,
      dailyPractice: s.featureFunnels30d.dailyPractice,
      compete: s.featureFunnels30d.compete,
      ...(mode === "compact"
        ? {
            solutionRead: s.featureFunnels30d.solutionRead,
            equationHints: s.featureFunnels30d.equationHints,
            weakTopicSolving: s.featureFunnels30d.weakTopicSolving,
          }
        : {}),
    },
    monetization: {
      revINR: s.monetizationAndFriction.totalRevenueINR,
      mrrINR: s.monetizationAndFriction.mrrINR,
      prevMrrINR: s.monetizationAndFriction.prevMrrINR,
      mrrGrowthPct: s.monetizationAndFriction.mrrGrowthPct,
      revTodayINR: s.monetizationAndFriction.revenueTodayINR,
      checkouts: s.monetizationAndFriction.checkoutStartsTotal,
      paidOrders: s.monetizationAndFriction.paidOrdersTotal,
      checkoutConvPct: s.monetizationAndFriction.checkoutConversionPct,
      checkoutToday: s.monetizationAndFriction.checkoutToday,
      paidToday: s.monetizationAndFriction.paidToday,
      payingUsers: s.monetizationAndFriction.uniquePayingUsers,
      activePasses: s.monetizationAndFriction.activePasses,
      churnedPaid: s.monetizationAndFriction.churnedPaidUsers,
      avgLtvINR: s.monetizationAndFriction.avgLtvINR,
      multiCheckout: s.monetizationAndFriction.multiCheckoutOpeners,
      conv: {
        avgDays: s.monetizationAndFriction.freeToPaidConversion.avgDaysToConvert,
        medDays: s.monetizationAndFriction.freeToPaidConversion.medianDaysToConvert,
        avgQs: s.monetizationAndFriction.freeToPaidConversion.avgQuestionsBeforePaying,
        avgTests: s.monetizationAndFriction.freeToPaidConversion.avgTestsBeforePaying,
        ...(mode === "compact"
          ? {
              triggers: s.monetizationAndFriction.freeToPaidConversion.topTriggerFeatures
                .slice(0, 4)
                .map((t) => `${t.trigger}:${t.count}`),
            }
          : {}),
      },
      limitExceeded: s.monetizationAndFriction.limitExceededUsers,
      activeCustomSales: s.monetizationAndFriction.customSalesActiveCount,
    },
    gamification: mode === "compact" ? s.gamificationAndBank : {
      activeStreaks: s.gamificationAndBank.activeStreaksGt0,
      jeeMains: s.gamificationAndBank.jeeMainsCount,
      jeeAdv: s.gamificationAndBank.jeeAdvCount,
    },
  };

  return JSON.stringify(compact);
}
