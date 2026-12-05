import { createServerSupabaseClient } from "@/lib/supabase";
import {
  FEATURE_META,
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
  type FeatureKey,
} from "@/lib/activity";
import { getUserProfiles } from "@/lib/getUserProfiles";

const ALLOWED_TABLES = new Set([
  "users",
  "orders",
  "entitlements",
  "plans",
  "user_custom_sales",
  "analytics_events",
  "attempts",
  "user_activity",
  "user_recent_session",
  "user_streaks",
  "user_xp",
  "survey_responses",
  "bookmark_wrong_attempts",
  "test_attempts",
  "test_answers",
  "jee_mains",
  "jee_adv",
  "student_ability_vector",
  "testimonials",
]);

export const AI_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_user_deep_dive",
      description:
        "Look up a specific student by UUID, email, name, or phone number. Returns their full profile, Rookie Pass entitlement, Razorpay orders, custom sales, streaks, XP, survey chapters, feature usage breakdown, chapter accuracy, tests, and recent solved questions.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "User UUID, email address, partial name, or phone number.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_segment_users",
      description:
        "Fetch concrete user records for a high-signal operational segment to inspect who is behind the numbers.",
      parameters: {
        type: "object",
        properties: {
          segment: {
            type: "string",
            enum: [
              "multi_checkout_abandoned",
              "power_free_users",
              "recent_signups_dropped",
              "paid_users",
              "top_streaks_or_coins",
              "custom_sale_active",
            ],
            description: "Which segment of users to inspect.",
          },
          limit: {
            type: "number",
            description: "Max users to return (default 15, max 30).",
          },
        },
        required: ["segment"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analyze_chapters_and_subjects",
      description:
        "Analyze question solving volume, unique users, accuracy rate, and time spent grouped by subject and chapter across features.",
      parameters: {
        type: "object",
        properties: {
          days: {
            type: "number",
            description: "Lookback window in days (default 30, max 90).",
          },
          feature: {
            type: "string",
            description:
              "Optional feature filter: daily_practice | question_viewer | practice | custom_test | mock_test | compete | similar.",
          },
          limit: {
            type: "number",
            description: "Max chapters to return (default 20, max 40).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analyze_time_window",
      description:
        "Inspect daily signups, DAU, solved questions by feature, checkout starts, paid orders, and revenue for a specific date range (YYYY-MM-DD). Useful to explain spikes or drops.",
      parameters: {
        type: "object",
        properties: {
          startDate: {
            type: "string",
            description: "Start date inclusive in YYYY-MM-DD format.",
          },
          endDate: {
            type: "string",
            description: "End date inclusive in YYYY-MM-DD format.",
          },
        },
        required: ["startDate", "endDate"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compute_behavioral_cohort",
      description:
        "Run cross-table behavioral diagnostics to understand WHY users behave a certain way.",
      parameters: {
        type: "object",
        properties: {
          analysisType: {
            type: "string",
            enum: [
              "class_exam_retention_and_conversion",
              "hourly_study_pattern_ist",
              "test_score_distribution",
              "solution_read_vs_conversion",
              "onboarding_dropoff_analysis",
            ],
            description: "Diagnostic analysis to compute from live database rows.",
          },
        },
        required: ["analysisType"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_table_read_only",
      description:
        "Execute a safe read-only query against any whitelisted Supabase public table when you need raw rows or exact counts not covered by other tools.",
      parameters: {
        type: "object",
        properties: {
          table: {
            type: "string",
            description:
              "One of: users, orders, entitlements, plans, user_custom_sales, analytics_events, attempts, user_activity, user_recent_session, user_streaks, user_xp, survey_responses, bookmark_wrong_attempts, test_attempts, test_answers, jee_mains, jee_adv, student_ability_vector, testimonials.",
          },
          select: {
            type: "string",
            description: "Comma-separated column list (avoid huge vector/solution text columns). Defaults to *.",
          },
          filters: {
            type: "array",
            description: "Optional filter predicates.",
            items: {
              type: "object",
              properties: {
                column: { type: "string" },
                op: { type: "string", enum: ["eq", "neq", "gt", "gte", "lt", "lte", "ilike"] },
                value: { type: "string" },
              },
              required: ["column", "op", "value"],
            },
          },
          orderBy: { type: "string" },
          ascending: { type: "boolean" },
          limit: { type: "number", description: "Max rows to return (default 20, max 50)." },
          countOnly: { type: "boolean", description: "If true, returns only exact row count." },
        },
        required: ["table"],
      },
    },
  },
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleGetUserDeepDive(query: string) {
  const sb = createServerSupabaseClient();
  const q = query.trim();
  if (!q) return { error: "Empty query" };

  let targetUserId: string | null = null;
  const candidates: Array<{ id: string; name: string | null; email: string | null; cl: string | null; exam: string | null }> = [];

  if (UUID_RE.test(q)) {
    targetUserId = q;
  } else {
    const { data: pubMatches } = await sb
      .from("users")
      .select("id, name, email, phone, cl, exam")
      .or(`email.ilike.%${q}%,name.ilike.%${q}%,phone.ilike.%${q}%`)
      .limit(10);

    if (pubMatches && pubMatches.length > 0) {
      for (const m of pubMatches) {
        candidates.push({
          id: m.id as string,
          name: m.name as string | null,
          email: m.email as string | null,
          cl: m.cl as string | null,
          exam: m.exam as string | null,
        });
      }
      targetUserId = pubMatches[0].id as string;
    } else {
      const authUsers = await fetchAllAuthUsers(sb);
      const qLower = q.toLowerCase();
      for (const u of authUsers) {
        const meta = (u.user_metadata ?? {}) as Record<string, string>;
        const name = meta.full_name ?? meta.name ?? "";
        if (
          u.email?.toLowerCase().includes(qLower) ||
          name.toLowerCase().includes(qLower) ||
          u.phone?.includes(q)
        ) {
          candidates.push({ id: u.id, name, email: u.email ?? null, cl: null, exam: null });
        }
      }
      if (candidates.length > 0) targetUserId = candidates[0].id;
    }
  }

  if (!targetUserId) {
    return { found: false, message: `No user matched "${query}".` };
  }

  const [authRes, pubRes, snapshot, ordersRes, entRes, streakRes, xpRes, surveyRes, bookmarkCountRes] =
    await Promise.all([
      sb.auth.admin.getUserById(targetUserId),
      sb.from("users").select("*").eq("id", targetUserId).maybeSingle(),
      fetchPlatformActivitySnapshot(sb, {
        userId: targetUserId,
        includeMetaLookup: true,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb
        .from("orders")
        .select("id, plan_id, amount, status, created_at, paid_at")
        .eq("user_id", targetUserId)
        .order("created_at", { ascending: false }),
      sb.from("entitlements").select("plan_id, access_until, granted_at").eq("user_id", targetUserId),
      sb.from("user_streaks").select("current_streak, longest_streak").eq("user_id", targetUserId).maybeSingle(),
      sb.from("user_xp").select("total_xp, updated_at").eq("user_id", targetUserId).maybeSingle(),
      sb.from("survey_responses").select("chapters, subjects, updated_at").eq("user_id", targetUserId).maybeSingle(),
      sb
        .from("bookmark_wrong_attempts")
        .select("id", { count: "exact", head: true })
        .eq("student_id", targetUserId),
    ]);

  const authUser = authRes.data?.user;
  const pub = pubRes.data;
  const solved = snapshot.solvedEvents;
  const featureCounts: Record<string, number> = {};
  const chapMap = new Map<string, { subject: string; total: number; correct: number }>();
  const activeDays = new Set<string>();

  for (const ev of snapshot.activeEvents) {
    if (ev.day) activeDays.add(ev.day);
  }
  for (const ev of solved) {
    featureCounts[ev.feature] = (featureCounts[ev.feature] ?? 0) + 1;
    if (ev.ts) activeDays.add(ev.ts.slice(0, 10));
    const ch = ev.chapter || FEATURE_META[ev.feature]?.label || "Other";
    if (!chapMap.has(ch)) chapMap.set(ch, { subject: ev.subject || "General", total: 0, correct: 0 });
    const row = chapMap.get(ch)!;
    row.total++;
    if (ev.isCorrect) row.correct++;
  }

  const known = solved.filter((s) => s.isCorrect !== null);
  const correct = known.filter((s) => s.isCorrect).length;
  const nowIso = new Date().toISOString();
  const activeEnt = (entRes.data ?? []).find((e) => (e.access_until as string) > nowIso);

  return {
    found: true,
    otherCandidatesCount: Math.max(0, candidates.length - 1),
    otherCandidates: candidates.slice(1, 5),
    profile: {
      userId: targetUserId,
      dashLink: `/users/${targetUserId}`,
      name: pub?.name ?? (authUser?.user_metadata as Record<string, string> | undefined)?.full_name ?? "Unknown",
      email: pub?.email ?? authUser?.email ?? "",
      phone: pub?.phone ?? authUser?.phone ?? "",
      class: pub?.cl ?? "—",
      exam: pub?.exam ?? "—",
      rookieCoins: pub?.rookieCoinsEarned ?? 0,
      createdAt: authUser?.created_at ?? pub?.created_at ?? "",
      lastSignInAt: authUser?.last_sign_in_at ?? "",
      customSale: (authUser?.app_metadata as Record<string, unknown> | undefined)?.custom_sale ?? null,
    },
    passAndOrders: {
      isPaid: Boolean(activeEnt || (ordersRes.data ?? []).some((o) => o.status === "paid")),
      activeEntitlement: activeEnt ?? null,
      orders: (ordersRes.data ?? []).map((o) => ({
        ...o,
        amountINR: ((o.amount as number) ?? 0) / 100,
      })),
    },
    gamification: {
      currentStreak: streakRes.data?.current_streak ?? 0,
      longestStreak: streakRes.data?.longest_streak ?? 0,
      totalXp: xpRes.data?.total_xp ?? 0,
      wrongBookmarksCount: bookmarkCountRes.count ?? 0,
      surveyChaptersCount: (surveyRes.data?.chapters as string[] | undefined)?.length ?? 0,
      surveySubjects: surveyRes.data?.subjects ?? [],
    },
    activitySummary: {
      activeDaysCount: activeDays.size,
      activeDaysSortedDesc: [...activeDays].sort().reverse().slice(0, 15),
      totalSolvedQuestions: solved.length,
      accuracyPct: known.length > 0 ? Math.round((correct / known.length) * 100) : null,
      byFeature: featureCounts,
      topChapters: [...chapMap.entries()]
        .map(([chapter, v]) => ({
          chapter,
          subject: v.subject,
          total: v.total,
          accuracyPct: Math.round((v.correct / v.total) * 100),
        }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 10),
      testsCount: snapshot.testAttempts.length,
      recentTests: snapshot.testAttempts.slice(0, 8).map((t) => ({
        title: t.title,
        status: t.status,
        score: t.score,
        maxScore: t.max_score,
        isPyq: Boolean(t.config?.isPyq),
        createdAt: t.created_at,
      })),
      recentSolved: [...solved]
        .sort((a, b) => (b.ts ?? "").localeCompare(a.ts ?? ""))
        .slice(0, 15)
        .map((s) => ({
          feature: s.feature,
          subject: s.subject,
          chapter: s.chapter,
          isCorrect: s.isCorrect,
          timeSec: s.timeSec,
          ts: s.ts,
        })),
    },
  };
}

async function handleListSegmentUsers(segment: string, limit = 15) {
  const sb = createServerSupabaseClient();
  const cap = Math.min(Math.max(1, limit || 15), 30);
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const [ordersRes, entRes, authUsers, pubRes] = await Promise.all([
    sb.from("orders").select("user_id, amount, status, created_at, paid_at").order("created_at", { ascending: false }).limit(10000),
    sb.from("entitlements").select("user_id, access_until, granted_at").limit(10000),
    fetchAllAuthUsers(sb),
    sb.from("users").select("id, name, email, cl, exam, rookieCoinsEarned, created_at").limit(10000),
  ]);

  const paidIds = new Set<string>();
  (entRes.data ?? []).forEach((e) => {
    if ((e.access_until as string) > nowIso) paidIds.add(e.user_id as string);
  });
  (ordersRes.data ?? []).forEach((o) => {
    if (o.status === "paid") paidIds.add(o.user_id as string);
  });

  const pubMap = new Map((pubRes.data ?? []).map((u) => [u.id as string, u]));

  if (segment === "multi_checkout_abandoned") {
    const map = new Map<string, { count: number; paid: boolean; lastAt: string }>();
    for (const o of ordersRes.data ?? []) {
      const uid = o.user_id as string;
      if (!uid) continue;
      if (!map.has(uid)) map.set(uid, { count: 0, paid: false, lastAt: o.created_at as string });
      const cur = map.get(uid)!;
      cur.count++;
      if (o.status === "paid") cur.paid = true;
      if ((o.created_at as string) > cur.lastAt) cur.lastAt = o.created_at as string;
    }
    const items = [...map.entries()]
      .filter(([uid, v]) => v.count > 1 && !v.paid && !paidIds.has(uid))
      .sort((a, b) => b[1].count - a[1].count || b[1].lastAt.localeCompare(a[1].lastAt))
      .slice(0, cap);

    const profiles = await getUserProfiles(items.map(([uid]) => uid));
    return {
      segment,
      totalMatched: [...map.entries()].filter(([uid, v]) => v.count > 1 && !v.paid && !paidIds.has(uid)).length,
      users: items.map(([uid, v]) => {
        const p = profiles.get(uid);
        const pub = pubMap.get(uid);
        return {
          userId: uid,
          name: p?.name ?? pub?.name ?? uid.slice(0, 8),
          email: p?.email ?? pub?.email ?? "",
          class: pub?.cl ?? "—",
          exam: pub?.exam ?? "—",
          checkoutAttempts: v.count,
          lastCheckoutAt: v.lastAt,
        };
      }),
    };
  }

  if (segment === "paid_users") {
    const paidOrders = (ordersRes.data ?? []).filter((o) => o.status === "paid").slice(0, cap);
    const profiles = await getUserProfiles(paidOrders.map((o) => o.user_id as string));
    return {
      segment,
      users: paidOrders.map((o) => {
        const uid = o.user_id as string;
        const p = profiles.get(uid);
        const pub = pubMap.get(uid);
        return {
          userId: uid,
          name: p?.name ?? pub?.name ?? uid.slice(0, 8),
          email: p?.email ?? pub?.email ?? "",
          class: pub?.cl ?? "—",
          exam: pub?.exam ?? "—",
          amountINR: ((o.amount as number) ?? 0) / 100,
          paidAt: o.paid_at,
        };
      }),
    };
  }

  if (segment === "custom_sale_active") {
    const active = authUsers
      .filter((u) => {
        const cs = (u.app_metadata as Record<string, unknown> | undefined)?.custom_sale as Record<string, unknown> | undefined;
        return cs && cs.is_active !== false && new Date(String(cs.expires_at)).getTime() > nowMs;
      })
      .slice(0, cap);
    return {
      segment,
      users: active.map((u) => {
        const pub = pubMap.get(u.id);
        const cs = (u.app_metadata as Record<string, unknown>).custom_sale as Record<string, unknown>;
        return {
          userId: u.id,
          name: pub?.name ?? u.email?.split("@")[0] ?? u.id.slice(0, 8),
          email: pub?.email ?? u.email ?? "",
          customPriceINR: Math.round(Number(cs.custom_price_paise) / 100),
          expiresAt: cs.expires_at,
          reason: cs.reason,
          isPaidNow: paidIds.has(u.id),
        };
      }),
    };
  }

  if (segment === "top_streaks_or_coins") {
    const { data: streaks } = await sb
      .from("user_streaks")
      .select("user_id, current_streak, longest_streak")
      .order("current_streak", { ascending: false })
      .limit(cap);
    const uids = (streaks ?? []).map((s) => s.user_id as string);
    const profiles = await getUserProfiles(uids);
    return {
      segment,
      users: (streaks ?? []).map((s) => {
        const uid = s.user_id as string;
        const p = profiles.get(uid);
        const pub = pubMap.get(uid);
        return {
          userId: uid,
          name: p?.name ?? pub?.name ?? uid.slice(0, 8),
          email: p?.email ?? pub?.email ?? "",
          class: pub?.cl ?? "—",
          exam: pub?.exam ?? "—",
          currentStreak: s.current_streak,
          longestStreak: s.longest_streak,
          rookieCoins: pub?.rookieCoinsEarned ?? 0,
          isPaid: paidIds.has(uid),
        };
      }),
    };
  }

  // For power_free_users & recent_signups_dropped we need activity snapshot
  const snap = await fetchPlatformActivitySnapshot(sb, {
    includeMetaLookup: false,
    includeSessions: true,
    includeAnalyticsAllActive: true,
  });

  if (segment === "power_free_users") {
    const counts = new Map<string, { solved: number; days: Set<string> }>();
    for (const ev of snap.solvedEvents) {
      if (!ev.userId || paidIds.has(ev.userId)) continue;
      if (!counts.has(ev.userId)) counts.set(ev.userId, { solved: 0, days: new Set() });
      const c = counts.get(ev.userId)!;
      c.solved++;
      if (ev.ts) c.days.add(ev.ts.slice(0, 10));
    }
    const top = [...counts.entries()]
      .sort((a, b) => b[1].solved - a[1].solved)
      .slice(0, cap);
    const profiles = await getUserProfiles(top.map(([uid]) => uid));
    return {
      segment,
      users: top.map(([uid, v]) => {
        const p = profiles.get(uid);
        const pub = pubMap.get(uid);
        return {
          userId: uid,
          name: p?.name ?? pub?.name ?? uid.slice(0, 8),
          email: p?.email ?? pub?.email ?? "",
          class: pub?.cl ?? "—",
          exam: pub?.exam ?? "—",
          totalSolved: v.solved,
          activeDays: v.days.size,
        };
      }),
    };
  }

  // recent_signups_dropped (>24h ago, <= 1 active day)
  const userDays = new Map<string, Set<string>>();
  for (const ev of snap.activeEvents) {
    if (!userDays.has(ev.uid)) userDays.set(ev.uid, new Set());
    userDays.get(ev.uid)!.add(ev.day);
  }
  const dropped = authUsers
    .filter((u) => {
      const age = nowMs - new Date(u.created_at).getTime();
      if (age < 86_400_000) return false;
      const days = userDays.get(u.id);
      return !days || days.size <= 1;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, cap);

  return {
    segment,
    users: dropped.map((u) => {
      const pub = pubMap.get(u.id);
      const days = userDays.get(u.id);
      return {
        userId: u.id,
        name: pub?.name ?? u.email?.split("@")[0] ?? u.id.slice(0, 8),
        email: pub?.email ?? u.email ?? "",
        onboardedInPublicUsers: Boolean(pub),
        class: pub?.cl ?? "—",
        exam: pub?.exam ?? "—",
        signupAt: u.created_at,
        activeDays: days ? days.size : 0,
      };
    }),
  };
}

async function handleAnalyzeChapters(days = 30, feature?: string, limit = 20) {
  const sb = createServerSupabaseClient();
  const safeDays = Math.min(Math.max(1, days || 30), 90);
  const safeLimit = Math.min(Math.max(1, limit || 20), 40);
  const sinceISO = new Date(Date.now() - safeDays * 86_400_000).toISOString();

  const snap = await fetchPlatformActivitySnapshot(sb, {
    sinceISO,
    includeMetaLookup: true,
    includeSessions: false,
    includeAnalyticsAllActive: false,
  });

  const subMap = new Map<string, { total: number; users: Set<string>; known: number; correct: number }>();
  const chapMap = new Map<
    string,
    { chapter: string; subject: string; total: number; users: Set<string>; known: number; correct: number; timeSum: number; timeCount: number }
  >();

  for (const ev of snap.solvedEvents) {
    if (feature && ev.feature !== feature) continue;
    const sub = ev.subject?.trim() || "Unknown";
    if (!subMap.has(sub)) subMap.set(sub, { total: 0, users: new Set(), known: 0, correct: 0 });
    const sbk = subMap.get(sub)!;
    sbk.total++;
    if (ev.userId) sbk.users.add(ev.userId);
    if (ev.isCorrect !== null) {
      sbk.known++;
      if (ev.isCorrect) sbk.correct++;
    }

    const ch = ev.chapter?.trim() || "Uncategorized";
    const key = `${sub}::${ch}`;
    if (!chapMap.has(key)) {
      chapMap.set(key, { chapter: ch, subject: sub, total: 0, users: new Set(), known: 0, correct: 0, timeSum: 0, timeCount: 0 });
    }
    const cb = chapMap.get(key)!;
    cb.total++;
    if (ev.userId) cb.users.add(ev.userId);
    if (ev.isCorrect !== null) {
      cb.known++;
      if (ev.isCorrect) cb.correct++;
    }
    if (ev.timeSec > 0) {
      cb.timeSum += ev.timeSec;
      cb.timeCount++;
    }
  }

  const subjects = [...subMap.entries()]
    .map(([subject, v]) => ({
      subject,
      questionsSolved: v.total,
      uniqueStudents: v.users.size,
      accuracyPct: v.known > 0 ? Math.round((v.correct / v.known) * 100) : null,
    }))
    .sort((a, b) => b.questionsSolved - a.questionsSolved);

  const chapters = [...chapMap.values()]
    .map((v) => ({
      chapter: v.chapter,
      subject: v.subject,
      questionsSolved: v.total,
      uniqueStudents: v.users.size,
      accuracyPct: v.known > 0 ? Math.round((v.correct / v.known) * 100) : null,
      avgTimeSec: v.timeCount > 0 ? Math.round(v.timeSum / v.timeCount) : null,
    }))
    .sort((a, b) => b.questionsSolved - a.questionsSolved)
    .slice(0, safeLimit);

  return { days: safeDays, featureFilter: feature ?? "all", subjects, chapters };
}

async function handleAnalyzeTimeWindow(startDate: string, endDate: string) {
  const sb = createServerSupabaseClient();
  const startISO = `${startDate.slice(0, 10)}T00:00:00.000Z`;
  const endISO = `${endDate.slice(0, 10)}T23:59:59.999Z`;

  const [snap, authUsers, ordersRes] = await Promise.all([
    fetchPlatformActivitySnapshot(sb, {
      sinceISO: startISO,
      includeMetaLookup: false,
      includeSessions: true,
      includeAnalyticsAllActive: true,
    }),
    fetchAllAuthUsers(sb),
    sb
      .from("orders")
      .select("user_id, amount, status, created_at, paid_at")
      .gte("created_at", startISO)
      .lte("created_at", endISO)
      .limit(5000),
  ]);

  const byDay = new Map<
    string,
    {
      date: string;
      signups: number;
      activeUsers: Set<string>;
      questionsSolved: number;
      byFeature: Record<string, number>;
      checkoutsCreated: number;
      paidOrders: number;
      revenueINR: number;
    }
  >();

  const ensureDay = (d: string) => {
    if (!byDay.has(d)) {
      byDay.set(d, {
        date: d,
        signups: 0,
        activeUsers: new Set(),
        questionsSolved: 0,
        byFeature: {},
        checkoutsCreated: 0,
        paidOrders: 0,
        revenueINR: 0,
      });
    }
    return byDay.get(d)!;
  };

  for (const u of authUsers) {
    const d = u.created_at.slice(0, 10);
    if (d >= startDate && d <= endDate) ensureDay(d).signups++;
  }
  for (const ev of snap.activeEvents) {
    if (ev.day >= startDate && ev.day <= endDate) ensureDay(ev.day).activeUsers.add(ev.uid);
  }
  for (const ev of snap.solvedEvents) {
    const d = (ev.ts ?? "").slice(0, 10);
    if (d >= startDate && d <= endDate) {
      const row = ensureDay(d);
      row.questionsSolved++;
      row.byFeature[ev.feature] = (row.byFeature[ev.feature] ?? 0) + 1;
      if (ev.userId) row.activeUsers.add(ev.userId);
    }
  }
  for (const o of ordersRes.data ?? []) {
    const cd = (o.created_at as string).slice(0, 10);
    if (cd >= startDate && cd <= endDate) ensureDay(cd).checkoutsCreated++;
    if (o.status === "paid" && o.paid_at) {
      const pd = (o.paid_at as string).slice(0, 10);
      if (pd >= startDate && pd <= endDate) {
        const row = ensureDay(pd);
        row.paidOrders++;
        row.revenueINR += Math.round(((o.amount as number) ?? 0) / 100);
      }
    }
  }

  const daily = [...byDay.values()]
    .map((r) => ({
      date: r.date,
      signups: r.signups,
      dau: r.activeUsers.size,
      questionsSolved: r.questionsSolved,
      byFeature: r.byFeature,
      checkoutsCreated: r.checkoutsCreated,
      paidOrders: r.paidOrders,
      revenueINR: r.revenueINR,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return { startDate, endDate, daily };
}

async function handleBehavioralCohort(analysisType: string) {
  const sb = createServerSupabaseClient();

  if (analysisType === "class_exam_retention_and_conversion") {
    const [pubRes, snap, entRes, ordersRes] = await Promise.all([
      fetchPaginatedSince<{ id: string; cl: string | null; exam: string | null }>(
        sb,
        "users",
        "id, cl, exam",
        "created_at",
        undefined,
        50000
      ),
      fetchPlatformActivitySnapshot(sb, {
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb.from("entitlements").select("user_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status").limit(10000),
    ]);

    const nowIso = new Date().toISOString();
    const paidIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidIds.add(o.user_id as string);
    });

    const userDays = new Map<string, Set<string>>();
    const userSolved = new Map<string, number>();
    for (const ev of snap.activeEvents) {
      if (!userDays.has(ev.uid)) userDays.set(ev.uid, new Set());
      userDays.get(ev.uid)!.add(ev.day);
    }
    for (const ev of snap.solvedEvents) {
      if (!ev.userId) continue;
      userSolved.set(ev.userId, (userSolved.get(ev.userId) ?? 0) + 1);
    }

    const groupStats = (keyFn: (u: { cl: string | null; exam: string | null }) => string) => {
      const m = new Map<string, { users: number; active: number; repeat: number; paid: number; solvedSum: number }>();
      for (const u of pubRes.data) {
        const k = keyFn(u);
        if (!m.has(k)) m.set(k, { users: 0, active: 0, repeat: 0, paid: 0, solvedSum: 0 });
        const b = m.get(k)!;
        b.users++;
        const d = userDays.get(u.id)?.size ?? 0;
        if (d >= 1) b.active++;
        if (d >= 2) b.repeat++;
        if (paidIds.has(u.id)) b.paid++;
        b.solvedSum += userSolved.get(u.id) ?? 0;
      }
      return [...m.entries()]
        .map(([segment, b]) => ({
          segment,
          onboardedUsers: b.users,
          activeUsers: b.active,
          repeatPctOfActive: b.active > 0 ? Math.round((b.repeat / b.active) * 100) : 0,
          paidUsers: b.paid,
          paidConversionPct: b.users > 0 ? Number(((b.paid / b.users) * 100).toFixed(1)) : 0,
          avgQuestionsPerUser: b.users > 0 ? Number((b.solvedSum / b.users).toFixed(1)) : 0,
        }))
        .sort((a, b) => b.onboardedUsers - a.onboardedUsers);
    };

    return {
      analysisType,
      byClass: groupStats((u) => u.cl?.trim() || "Unspecified"),
      byExam: groupStats((u) => u.exam?.trim() || "Unspecified"),
    };
  }

  if (analysisType === "hourly_study_pattern_ist") {
    const thirtyISO = new Date(Date.now() - 29 * 86_400_000).toISOString();
    const res = await fetchPaginatedSince<{ ts: string; event_name: string }>(
      sb,
      "analytics_events",
      "ts, event_name",
      "ts",
      thirtyISO,
      50000
    );
    const hours = Array.from({ length: 24 }, (_, h) => ({
      hourIST: h,
      label: `${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59 IST`,
      totalEvents: 0,
      questionAnswers: 0,
    }));
    for (const r of res.data) {
      const ms = new Date(r.ts).getTime();
      if (Number.isNaN(ms)) continue;
      const h = new Date(ms + 5.5 * 3600 * 1000).getUTCHours();
      hours[h].totalEvents++;
      if (r.event_name === "question_answered" || r.event_name === "compete_question_answered") {
        hours[h].questionAnswers++;
      }
    }
    return { analysisType, hoursIST: hours };
  }

  if (analysisType === "test_score_distribution") {
    const { data: tests } = await sb
      .from("test_attempts")
      .select("status, score, max_score, correct_count, incorrect_count, unattempted_count, time_taken_seconds, config")
      .limit(5000);
    const rows = tests ?? [];
    const byStatus: Record<string, number> = {};
    const byType = { pyqMock: { total: 0, submitted: 0, avgScorePct: 0, sumPct: 0 }, custom: { total: 0, submitted: 0, avgScorePct: 0, sumPct: 0 } };
    for (const t of rows) {
      const st = (t.status as string) ?? "unknown";
      byStatus[st] = (byStatus[st] ?? 0) + 1;
      const isPyq = Boolean((t.config as Record<string, unknown> | null)?.isPyq);
      const bucket = isPyq ? byType.pyqMock : byType.custom;
      bucket.total++;
      if (st === "submitted" && typeof t.score === "number" && typeof t.max_score === "number" && t.max_score > 0) {
        bucket.submitted++;
        bucket.sumPct += Math.round((t.score / t.max_score) * 100);
      }
    }
    byType.pyqMock.avgScorePct = byType.pyqMock.submitted > 0 ? Math.round(byType.pyqMock.sumPct / byType.pyqMock.submitted) : 0;
    byType.custom.avgScorePct = byType.custom.submitted > 0 ? Math.round(byType.custom.sumPct / byType.custom.submitted) : 0;
    return {
      analysisType,
      totalTests: rows.length,
      byStatus,
      pyqMocks: { total: byType.pyqMock.total, submitted: byType.pyqMock.submitted, avgScorePct: byType.pyqMock.avgScorePct },
      customTests: { total: byType.custom.total, submitted: byType.custom.submitted, avgScorePct: byType.custom.avgScorePct },
    };
  }

  if (analysisType === "solution_read_vs_conversion") {
    const [solRes, entRes, ordersRes] = await Promise.all([
      fetchPaginatedSince<{ student_id: string | null; duration_ms: number | null; feature: string | null }>(
        sb,
        "analytics_events",
        "student_id, duration_ms, feature",
        "ts",
        undefined,
        20000,
        (q) => q.eq("event_name", "solution_read")
      ),
      sb.from("entitlements").select("user_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status").limit(10000),
    ]);
    const nowIso = new Date().toISOString();
    const paidIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidIds.add(o.user_id as string);
    });
    const readsByUser = new Map<string, number>();
    for (const r of solRes.data) {
      if (!r.student_id) continue;
      readsByUser.set(r.student_id, (readsByUser.get(r.student_id) ?? 0) + 1);
    }
    const buckets = [
      { label: "1–2 solutions read", min: 1, max: 2, users: 0, paid: 0 },
      { label: "3–5 solutions read", min: 3, max: 5, users: 0, paid: 0 },
      { label: "6–15 solutions read", min: 6, max: 15, users: 0, paid: 0 },
      { label: "16+ solutions read", min: 16, max: 999999, users: 0, paid: 0 },
    ];
    readsByUser.forEach((cnt, uid) => {
      const b = buckets.find((x) => cnt >= x.min && cnt <= x.max);
      if (b) {
        b.users++;
        if (paidIds.has(uid)) b.paid++;
      }
    });
    return {
      analysisType,
      buckets: buckets.map((b) => ({
        label: b.label,
        users: b.users,
        paidUsers: b.paid,
        conversionPct: b.users > 0 ? Number(((b.paid / b.users) * 100).toFixed(1)) : 0,
      })),
    };
  }

  // onboarding_dropoff_analysis
  const [authUsers, pubRes] = await Promise.all([
    fetchAllAuthUsers(sb),
    sb.from("users").select("id, cl, exam, phone").limit(20000),
  ]);
  const pubMap = new Map((pubRes.data ?? []).map((u) => [u.id as string, u]));
  let totalAuth = authUsers.length;
  let missingPublicRow = 0;
  let missingClass = 0;
  let missingExam = 0;
  let missingPhone = 0;

  for (const au of authUsers) {
    const pu = pubMap.get(au.id);
    if (!pu) {
      missingPublicRow++;
    } else {
      if (!pu.cl) missingClass++;
      if (!pu.exam) missingExam++;
      if (!pu.phone) missingPhone++;
    }
  }
  return {
    analysisType,
    totalAuthAccounts: totalAuth,
    onboardedInPublicUsers: pubMap.size,
    droppedBeforeOnboarding: missingPublicRow,
    onboardingCompletionPct: totalAuth > 0 ? Math.round((pubMap.size / totalAuth) * 100) : 0,
    onboardedButMissingClass: missingClass,
    onboardedButMissingExam: missingExam,
    onboardedButMissingPhone: missingPhone,
  };
}

async function handleQueryTableReadOnly(args: {
  table: string;
  select?: string;
  filters?: Array<{ column: string; op: string; value: string }>;
  orderBy?: string;
  ascending?: boolean;
  limit?: number;
  countOnly?: boolean;
}) {
  const table = args.table?.trim();
  if (!table || !ALLOWED_TABLES.has(table)) {
    return { error: `Table "${table}" is not in the allowed read-only list.` };
  }

  const sb = createServerSupabaseClient();
  const safeLimit = Math.min(Math.max(1, args.limit ?? 20), 50);
  const selectCols = args.select?.trim() || "*";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query: any = args.countOnly
    ? sb.from(table).select(selectCols, { count: "exact", head: true })
    : sb.from(table).select(selectCols, { count: "exact" });

  for (const f of args.filters ?? []) {
    if (!f.column || !f.op) continue;
    if (f.op === "eq") query = query.eq(f.column, f.value);
    else if (f.op === "neq") query = query.neq(f.column, f.value);
    else if (f.op === "gt") query = query.gt(f.column, f.value);
    else if (f.op === "gte") query = query.gte(f.column, f.value);
    else if (f.op === "lt") query = query.lt(f.column, f.value);
    else if (f.op === "lte") query = query.lte(f.column, f.value);
    else if (f.op === "ilike") query = query.ilike(f.column, f.value);
  }

  if (!args.countOnly && args.orderBy) {
    query = query.order(args.orderBy, { ascending: Boolean(args.ascending) });
  }
  if (!args.countOnly) {
    query = query.limit(safeLimit);
  }

  const { data, count, error } = await query;
  if (error) return { error: error.message };

  return {
    table,
    totalMatchingCount: count ?? (Array.isArray(data) ? data.length : 0),
    rowsReturned: Array.isArray(data) ? data.length : 0,
    rows: data ?? [],
  };
}

export async function executeAiTool(
  name: string,
  rawArgs: Record<string, unknown>
): Promise<unknown> {
  try {
    switch (name) {
      case "get_user_deep_dive":
        return await handleGetUserDeepDive(String(rawArgs.query ?? ""));
      case "list_segment_users":
        return await handleListSegmentUsers(
          String(rawArgs.segment ?? "multi_checkout_abandoned"),
          typeof rawArgs.limit === "number" ? rawArgs.limit : 15
        );
      case "analyze_chapters_and_subjects":
        return await handleAnalyzeChapters(
          typeof rawArgs.days === "number" ? rawArgs.days : 30,
          typeof rawArgs.feature === "string" ? rawArgs.feature : undefined,
          typeof rawArgs.limit === "number" ? rawArgs.limit : 20
        );
      case "analyze_time_window":
        return await handleAnalyzeTimeWindow(
          String(rawArgs.startDate ?? ""),
          String(rawArgs.endDate ?? "")
        );
      case "compute_behavioral_cohort":
        return await handleBehavioralCohort(String(rawArgs.analysisType ?? ""));
      case "query_table_read_only":
        return await handleQueryTableReadOnly({
          table: String(rawArgs.table ?? ""),
          select: typeof rawArgs.select === "string" ? rawArgs.select : undefined,
          filters: Array.isArray(rawArgs.filters)
            ? (rawArgs.filters as Array<{ column: string; op: string; value: string }>)
            : undefined,
          orderBy: typeof rawArgs.orderBy === "string" ? rawArgs.orderBy : undefined,
          ascending: typeof rawArgs.ascending === "boolean" ? rawArgs.ascending : undefined,
          limit: typeof rawArgs.limit === "number" ? rawArgs.limit : 20,
          countOnly: typeof rawArgs.countOnly === "boolean" ? rawArgs.countOnly : false,
        });
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
