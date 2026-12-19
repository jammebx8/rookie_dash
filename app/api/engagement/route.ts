/**
 * /api/engagement
 *
 * Definitions:
 *   Active Users = users with genuine engagement in ANY product feature today:
 *     attempts, user_activity, started/submitted tests & test_answers, or
 *     engaged analytics_events (answering questions, reading solutions >= 3s,
 *     starting compete matches, drilling weak topics — NOT passive opens).
 *   DAU = engaged active users today
 *   WAU = unique engaged active users over last 7 days
 *   MAU = unique engaged active users over last 30 days
 *
 * Also computes Non-Solving Visitors analytics (users who visited the site
 * without solving a question): pages visited, actions taken, exit page, and
 * inferred reason they left.
 */
import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import { fetchPaginatedSince, fetchPlatformActivitySnapshot } from "@/lib/activity";

export const dynamic = "force-dynamic";

interface AnalyticsRow {
  student_id: string | null;
  session_id: string | null;
  event_name: string;
  feature: string | null;
  duration_ms: number | null;
  subject: string | null;
  chapter: string | null;
  ts: string;
  metadata: Record<string, unknown> | null;
}

const SOLVE_EVENT_NAMES = new Set([
  "question_answered",
  "question_correct",
  "question_incorrect",
  "compete_question_answered",
  "insights_question_answered",
  "revision_question_answered",
  "similar_attempted",
  "recommendation_attempted",
]);

function resolvePageGroup(
  rawPath: string | null | undefined,
  meta: Record<string, unknown> | null | undefined,
  feature: string | null | undefined
): string {
  if (typeof meta?.page_group === "string" && meta.page_group.trim()) {
    return meta.page_group.trim();
  }
  const pathRaw = (rawPath || (typeof meta?.path === "string" ? meta.path : "") || "").trim();
  const search = typeof meta?.search === "string" ? meta.search : "";
  if (pathRaw) {
    const clean = pathRaw.split("?")[0] || "/";
    if (clean === "/") return "Landing (/)";
    if (clean === "/home") return "Home (/home)";
    if (clean === "/explore") return "Explore (/explore)";
    if (clean === "/chapterpage") return "Chapters (/chapterpage)";
    if (clean.startsWith("/QuestionViewer")) {
      return pathRaw.includes("mode=daily") || search.includes("mode=daily")
        ? "Daily Practice (/QuestionViewer?mode=daily)"
        : "Question Viewer (/QuestionViewer)";
    }
    if (clean.startsWith("/practice")) return "Adaptive Practice (/practice)";
    if (clean === "/tests") return "Tests Hub (/tests)";
    if (clean.startsWith("/tests/") && clean.endsWith("/result")) return "Test Result (/tests/[id]/result)";
    if (clean.startsWith("/tests/")) return "Test Engine (/tests/[id])";
    if (clean.startsWith("/compete")) return "Compete 1v1 (/compete)";
    if (clean.startsWith("/bookmark")) return "Bookmarks (/bookmark)";
    if (clean.startsWith("/insights/practice")) return "Weak Topic Practice (/insights/practice)";
    if (clean.startsWith("/insights")) return "Insights (/insights)";
    if (clean.startsWith("/leaderboard")) return "Leaderboard (/leaderboard)";
    if (clean.startsWith("/profile")) return "Profile (/profile)";
    return clean;
  }

  if (feature === "daily_practice") return "Daily Practice (/QuestionViewer?mode=daily)";
  if (feature === "question_viewer" || feature === "similar") return "Question Viewer (/QuestionViewer)";
  if (feature === "practice" || feature === "recommendation") return "Adaptive Practice (/practice)";
  if (feature === "mock_test" || feature === "custom_test") return "Tests Hub (/tests)";
  if (feature === "compete") return "Compete 1v1 (/compete)";
  if (feature === "insights") return "Insights (/insights)";
  if (feature === "bookmark") return "Bookmarks (/bookmark)";
  if (feature === "home") return "Home (/home)";
  return "Landing (/)";
}

function actionLabelForEvent(ev: AnalyticsRow): string | null {
  switch (ev.event_name) {
    case "question_opened":
      return "Opened Question";
    case "solution_viewed":
    case "solution_read":
      return "Viewed Solution";
    case "rookie_pass_modal_viewed":
      return "Saw Rookie Pass Paywall";
    case "rookie_pass_modal_dismissed":
      return "Dismissed Pass Paywall";
    case "hard_limit_blocked":
      return "Hit Hard Limit Gate";
    case "checkout_opened":
      return "Opened Razorpay Checkout";
    case "compete_button_clicked":
    case "compete_matchmaking_started":
      return "Clicked Compete / Matchmaking";
    case "insights_page_viewed":
    case "insights_cta_clicked":
      return "Viewed Insights";
    case "insights_drill_started":
      return "Started Weak Topic Drill";
    case "daily_practice_started":
      return "Opened Daily Practice";
    case "test_created":
    case "test_started":
      return "Created / Started Test";
    case "rookie_ad_viewed":
    case "rookie_ad_clicked":
      return "Saw / Clicked Promo";
    default:
      return null;
  }
}

export interface NonSolverUserJourney {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string;
  pagesVisited: string[];
  exitPage: string;
  actions: string[];
  durationSec: number;
  leaveReason: string;
  lastSeen: string;
}

export interface NonSolverPeriodBreakdown {
  uniqueVisitors: number;
  nonSolversCount: number;
  solversCount: number;
  nonSolverPct: number;
  identifiedNonSolvers: number;
  anonymousNonSolvers: number;
  avgDurationSec: number;
  topPagesVisited: { page: string; count: number; pct: number }[];
  topExitPages: { page: string; count: number; pct: number }[];
  topActions: { action: string; count: number }[];
  topLeaveReasons: { reason: string; count: number; pct: number }[];
  users: NonSolverUserJourney[];
}

function buildNonSolverPeriodBreakdown(
  rows: AnalyticsRow[],
  solverIds: Set<string>,
  solverSessions: Set<string>,
  totalUniqueVisitors: number,
  profileMap: Map<string, { name: string; email: string; avatarUrl: string }>
): NonSolverPeriodBreakdown {
  interface VisitorAgg {
    key: string;
    studentId: string | null;
    pagesVisited: string[];
    pageSet: Set<string>;
    lastPage: string | null;
    explicitExitPage: string | null;
    actions: Set<string>;
    eventNames: Set<string>;
    durationMs: number;
    hasLeaveDuration: boolean;
    interacted: boolean;
    firstTs: string;
    lastTs: string;
  }

  const byVisitor = new Map<string, VisitorAgg>();

  // Sort chronologically so pagesVisited & exitPage reflect true sequence
  const sorted = [...rows].sort((a, b) => a.ts.localeCompare(b.ts));

  for (const ev of sorted) {
    const key = ev.student_id || ev.session_id;
    if (!key) continue;

    // Exclude anyone who solved a question in this period
    if (ev.student_id && solverIds.has(ev.student_id)) continue;
    if (ev.session_id && solverSessions.has(ev.session_id)) continue;

    const meta = ev.metadata ?? {};
    const isVisit = ev.event_name === "website_visit" || ev.event_name === "page_view" || ev.event_name === "session_started";
    const isLeave = ev.event_name === "page_leave";
    const act = actionLabelForEvent(ev);

    if (!byVisitor.has(key)) {
      byVisitor.set(key, {
        key,
        studentId: ev.student_id,
        pagesVisited: [],
        pageSet: new Set(),
        lastPage: null,
        explicitExitPage: null,
        actions: new Set(),
        eventNames: new Set(),
        durationMs: 0,
        hasLeaveDuration: false,
        interacted: false,
        firstTs: ev.ts,
        lastTs: ev.ts,
      });
    }

    const v = byVisitor.get(key)!;
    if (ev.student_id && !v.studentId) v.studentId = ev.student_id;
    if (ev.ts > v.lastTs) v.lastTs = ev.ts;
    v.eventNames.add(ev.event_name);
    if (act) v.actions.add(act);

    const pg = resolvePageGroup(
      typeof meta.path === "string" ? meta.path : null,
      meta,
      ev.feature
    );

    if (isVisit) {
      if (v.pagesVisited[v.pagesVisited.length - 1] !== pg) {
        v.pagesVisited.push(pg);
      }
      v.pageSet.add(pg);
      v.lastPage = pg;
    } else if (isLeave) {
      if (typeof ev.duration_ms === "number" && ev.duration_ms >= 0 && ev.duration_ms < 3600_000) {
        v.durationMs += ev.duration_ms;
        v.hasLeaveDuration = true;
      }
      if (meta.interacted === true) v.interacted = true;
      if (meta.is_tab_exit === true) {
        v.explicitExitPage = pg;
        v.lastPage = pg;
      }
      if (!v.pageSet.has(pg)) {
        v.pageSet.add(pg);
        v.pagesVisited.push(pg);
      }
    } else if (act) {
      v.interacted = true;
      if (!v.pageSet.has(pg)) {
        v.pageSet.add(pg);
        v.pagesVisited.push(pg);
      }
      if (!v.lastPage) v.lastPage = pg;
    }
  }

  // Only include visitors who actually had a visit event in this period
  const nonSolvers = [...byVisitor.values()].filter(
    (v) =>
      v.eventNames.has("website_visit") ||
      v.eventNames.has("page_view") ||
      v.eventNames.has("session_started")
  );

  const pageCounts = new Map<string, number>();
  const exitCounts = new Map<string, number>();
  const actionCounts = new Map<string, number>();
  const reasonCounts = new Map<string, number>();

  let identifiedNonSolvers = 0;
  let anonymousNonSolvers = 0;
  let durationSumSec = 0;
  const userJourneys: NonSolverUserJourney[] = [];

  for (const v of nonSolvers) {
    if (v.studentId) identifiedNonSolvers++;
    else anonymousNonSolvers++;

    const exitPage = v.explicitExitPage || v.lastPage || v.pagesVisited[v.pagesVisited.length - 1] || "Landing (/)";
    const spanSec = Math.max(0, Math.round((new Date(v.lastTs).getTime() - new Date(v.firstTs).getTime()) / 1000));
    const durationSec = v.hasLeaveDuration ? Math.round(v.durationMs / 1000) : spanSec;
    durationSumSec += durationSec;

    for (const pg of v.pageSet) {
      pageCounts.set(pg, (pageCounts.get(pg) ?? 0) + 1);
    }
    exitCounts.set(exitPage, (exitCounts.get(exitPage) ?? 0) + 1);

    if (v.actions.size === 0) {
      const noActLabel = v.interacted ? "Clicked / Scrolled (No Feature Action)" : "Zero Interaction (Passive)";
      actionCounts.set(noActLabel, (actionCounts.get(noActLabel) ?? 0) + 1);
    } else {
      for (const a of v.actions) {
        actionCounts.set(a, (actionCounts.get(a) ?? 0) + 1);
      }
    }

    // Deterministic leave-reason diagnosis
    let leaveReason = "Silent Browse & Tab Closed";
    if (v.eventNames.has("checkout_opened")) {
      leaveReason = "Opened Razorpay Checkout & Abandoned";
    } else if (
      v.eventNames.has("rookie_pass_modal_viewed") ||
      v.eventNames.has("rookie_pass_modal_dismissed") ||
      v.eventNames.has("hard_limit_blocked")
    ) {
      leaveReason = "Hit Paywall / Rookie Pass Gate";
    } else if (v.eventNames.has("test_created") || v.eventNames.has("test_started") || v.pageSet.has("Tests Hub (/tests)") || v.pageSet.has("Test Engine (/tests/[id])")) {
      leaveReason = "Visited / Started Tests Without Solving";
    } else if (v.eventNames.has("compete_button_clicked") || v.eventNames.has("compete_matchmaking_started") || v.pageSet.has("Compete 1v1 (/compete)")) {
      leaveReason = "Entered Compete / Left Before Battle";
    } else if (
      v.eventNames.has("question_opened") ||
      v.eventNames.has("daily_practice_started") ||
      v.pageSet.has("Question Viewer (/QuestionViewer)") ||
      v.pageSet.has("Daily Practice (/QuestionViewer?mode=daily)") ||
      v.pageSet.has("Adaptive Practice (/practice)") ||
      v.pageSet.has("Weak Topic Practice (/insights/practice)")
    ) {
      leaveReason = "Opened Question / Practice Without Submitting";
    } else if (v.pageSet.has("Insights (/insights)") || v.eventNames.has("insights_page_viewed")) {
      leaveReason = "Checked Insights Without Drilling";
    } else if (v.pageSet.has("Explore (/explore)") || v.pageSet.has("Chapters (/chapterpage)")) {
      leaveReason = "Browsed Subjects / Chapters & Left";
    } else if (v.pagesVisited.length <= 1 && !v.interacted && durationSec < 10) {
      leaveReason = "Instant Bounce (<10s, No Clicks)";
    } else if (v.pageSet.has("Landing (/)") && v.pageSet.size === 1) {
      leaveReason = "Left on Landing / Before Sign-in";
    } else if (v.pageSet.has("Home (/home)")) {
      leaveReason = "Visited Home & Left Without Practicing";
    }

    reasonCounts.set(leaveReason, (reasonCounts.get(leaveReason) ?? 0) + 1);

    if (v.studentId) {
      const prof = profileMap.get(v.studentId);
      userJourneys.push({
        userId: v.studentId,
        name: prof?.name ?? v.studentId.slice(0, 8),
        email: prof?.email ?? "",
        avatarUrl: prof?.avatarUrl ?? "",
        pagesVisited: v.pagesVisited.length > 0 ? v.pagesVisited : [exitPage],
        exitPage,
        actions: v.actions.size > 0 ? [...v.actions] : [v.interacted ? "Page Interaction Only" : "Passive View"],
        durationSec,
        leaveReason,
        lastSeen: v.lastTs,
      });
    }
  }

  userJourneys.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));

  const nonSolversCount = nonSolvers.length;
  const denom = Math.max(1, nonSolversCount);
  const solversCount = Math.max(0, totalUniqueVisitors - nonSolversCount);

  return {
    uniqueVisitors: totalUniqueVisitors,
    nonSolversCount,
    solversCount,
    nonSolverPct: totalUniqueVisitors > 0 ? Math.min(100, Math.round((nonSolversCount / totalUniqueVisitors) * 100)) : 0,
    identifiedNonSolvers,
    anonymousNonSolvers,
    avgDurationSec: nonSolversCount > 0 ? Math.round(durationSumSec / nonSolversCount) : 0,
    topPagesVisited: [...pageCounts.entries()]
      .map(([page, count]) => ({ page, count, pct: Math.round((count / denom) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    topExitPages: [...exitCounts.entries()]
      .map(([page, count]) => ({ page, count, pct: Math.round((count / denom) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    topActions: [...actionCounts.entries()]
      .map(([action, count]) => ({ action, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    topLeaveReasons: [...reasonCounts.entries()]
      .map(([reason, count]) => ({ reason, count, pct: Math.round((count / denom) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    users: userJourneys.slice(0, 60),
  };
}

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const sevenDaysAgo = new Date(Date.now() - 6 * 86400000);
    sevenDaysAgo.setHours(0, 0, 0, 0);
    const sevenDaysISO = sevenDaysAgo.toISOString();

    const thirtyDaysAgo = new Date(Date.now() - 29 * 86400000);
    thirtyDaysAgo.setHours(0, 0, 0, 0);
    const thirtyDaysISO = thirtyDaysAgo.toISOString();

    const [snapshot, analyticsRes] = await Promise.all([
      fetchPlatformActivitySnapshot(sb, {
        sinceISO: thirtyDaysISO,
        includeMetaLookup: false,
        includeSessions: false,
        includeAnalyticsAllActive: true,
      }),
      fetchPaginatedSince<AnalyticsRow>(
        sb,
        "analytics_events",
        "student_id, session_id, event_name, feature, duration_ms, subject, chapter, ts, metadata",
        "ts",
        thirtyDaysISO,
        100000
      ),
    ]);

    const errors: Record<string, string> = { ...snapshot.errors };
    if (analyticsRes.error) errors.analytics = analyticsRes.error;

    const todayStr = todayStart.toISOString().slice(0, 10);
    const sevenDaysStr = sevenDaysISO.slice(0, 10);
    const thirtyDaysStr = thirtyDaysISO.slice(0, 10);

    const dauSet = new Set<string>();
    const wauSet = new Set<string>();
    const mauSet = new Set<string>();

    snapshot.activeEvents.forEach(({ uid, day }) => {
      if (day >= thirtyDaysStr) mauSet.add(uid);
      if (day >= sevenDaysStr) wauSet.add(uid);
      if (day === todayStr) dauSet.add(uid);
    });

    const dau = dauSet.size;
    const wau = wauSet.size;
    const mau = mauSet.size;
    const stickiness = mau > 0 ? Math.round((dau / mau) * 100) : 0;

    // ── Solvers per window (users who actually solved >= 1 question) ──────────
    const solversToday = new Set<string>();
    const solvers7d = new Set<string>();
    const solvers30d = new Set<string>();
    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId || !ev.ts) continue;
      const day = ev.ts.slice(0, 10);
      if (day >= thirtyDaysStr) solvers30d.add(ev.userId);
      if (day >= sevenDaysStr) solvers7d.add(ev.userId);
      if (day === todayStr) solversToday.add(ev.userId);
    }

    const solverSessionsToday = new Set<string>();
    const solverSessions7d = new Set<string>();
    const solverSessions30d = new Set<string>();

    // ── Website Visits & Device Breakdown from analytics_events ───────────────
    const analyticsRows = analyticsRes.data ?? [];

    let websiteVisitsToday = 0;
    let websiteVisits7d = 0;
    let websiteVisits30d = 0;

    const uniqueVisitorSessionsToday = new Set<string>();
    const uniqueVisitorSessions7d = new Set<string>();
    const uniqueVisitorSessions30d = new Set<string>();

    let mobileEvents = 0;
    let desktopEvents = 0;
    const mobileSessions = new Set<string>();
    const desktopSessions = new Set<string>();

    let mobileToday = 0;
    let desktopToday = 0;

    const visitorStudentIdsToday = new Set<string>();
    const visitorStudentIds7d = new Set<string>();
    const visitorStudentIds30d = new Set<string>();

    const rowsToday: AnalyticsRow[] = [];
    const rows7d: AnalyticsRow[] = [];

    for (const row of analyticsRows) {
      const ts = row.ts || "";
      const day = ts.slice(0, 10);
      const isToday = day === todayStr;
      const is7d = day >= sevenDaysStr;
      const is30d = day >= thirtyDaysStr;

      if (isToday) rowsToday.push(row);
      if (is7d) rows7d.push(row);

      if (SOLVE_EVENT_NAMES.has(row.event_name)) {
        if (row.student_id) {
          if (is30d) solvers30d.add(row.student_id);
          if (is7d) solvers7d.add(row.student_id);
          if (isToday) solversToday.add(row.student_id);
        }
        if (row.session_id) {
          if (is30d) solverSessions30d.add(row.session_id);
          if (is7d) solverSessions7d.add(row.session_id);
          if (isToday) solverSessionsToday.add(row.session_id);
        }
      }

      const meta = (row.metadata as Record<string, unknown>) || {};
      const dev = meta.device === "mobile" ? "mobile" : "desktop";
      const identifier = row.student_id || row.session_id || ts;

      const isVisitEvent =
        row.event_name === "session_started" ||
        row.event_name === "website_visit" ||
        row.event_name === "page_view";

      if (isVisitEvent) {
        if (isToday) {
          websiteVisitsToday++;
          uniqueVisitorSessionsToday.add(identifier);
          if (row.student_id) visitorStudentIdsToday.add(row.student_id);
        }
        if (is7d) {
          websiteVisits7d++;
          uniqueVisitorSessions7d.add(identifier);
          if (row.student_id) visitorStudentIds7d.add(row.student_id);
        }
        if (is30d) {
          websiteVisits30d++;
          uniqueVisitorSessions30d.add(identifier);
          if (row.student_id) visitorStudentIds30d.add(row.student_id);
        }
      }

      if (dev === "mobile") {
        mobileEvents++;
        mobileSessions.add(identifier);
        if (isToday) mobileToday++;
      } else {
        desktopEvents++;
        desktopSessions.add(identifier);
        if (isToday) desktopToday++;
      }
    }

    const totalTrackedSessions = mobileSessions.size + desktopSessions.size;
    const mobilePct = totalTrackedSessions > 0 ? Math.round((mobileSessions.size / totalTrackedSessions) * 100) : 55;
    const desktopPct = totalTrackedSessions > 0 ? 100 - mobilePct : 45;

    const deviceStats = {
      mobileUsers: mobileSessions.size,
      desktopUsers: desktopSessions.size,
      mobileVisits: mobileEvents,
      desktopVisits: desktopEvents,
      mobilePct,
      desktopPct,
      mobileToday,
      desktopToday,
    };

    const uniqueVisToday = uniqueVisitorSessionsToday.size;
    const conversionToActivePct =
      uniqueVisToday > 0 ? Math.min(100, Math.round((solversToday.size / uniqueVisToday) * 100)) : 0;

    // Fetch profiles for all unique known visitors (covers both visitor lists & non-solver breakdown)
    const allVisitorIds = [
      ...new Set([...visitorStudentIdsToday, ...visitorStudentIds7d, ...visitorStudentIds30d]),
    ].slice(0, 600);

    const visitorProfiles = await getUserProfiles(allVisitorIds);

    const toUserList = (ids: Set<string>) =>
      [...ids]
        .slice(0, 100)
        .map((uid) => {
          const p = visitorProfiles.get(uid);
          return {
            userId: uid,
            name: p?.name ?? uid.slice(0, 8),
            email: p?.email ?? "",
            avatarUrl: p?.avatarUrl ?? "",
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    const nonSolvingVisitors = {
      today: buildNonSolverPeriodBreakdown(
        rowsToday,
        solversToday,
        solverSessionsToday,
        uniqueVisToday,
        visitorProfiles
      ),
      d7: buildNonSolverPeriodBreakdown(
        rows7d,
        solvers7d,
        solverSessions7d,
        uniqueVisitorSessions7d.size,
        visitorProfiles
      ),
      d30: buildNonSolverPeriodBreakdown(
        analyticsRows,
        solvers30d,
        solverSessions30d,
        uniqueVisitorSessions30d.size,
        visitorProfiles
      ),
    };

    const websiteTraffic = {
      visitsToday: websiteVisitsToday,
      visits7d: websiteVisits7d,
      visits30d: websiteVisits30d,
      uniqueVisitorsToday: uniqueVisToday,
      uniqueVisitors7d: uniqueVisitorSessions7d.size,
      uniqueVisitors30d: uniqueVisitorSessions30d.size,
      solversTodayCount: solversToday.size,
      conversionToActivePct,
      visitorsListToday: toUserList(visitorStudentIdsToday),
      visitorsList7d: toUserList(visitorStudentIds7d),
      visitorsList30d: toUserList(visitorStudentIds30d),
      nonSolvingVisitors,
    };

    // ── Per-day DAU timeseries (30 days) ──────────────────────────────────────
    const dayMap: Record<string, Set<string>> = {};
    snapshot.activeEvents.forEach(({ uid, day }) => {
      if (!dayMap[day]) dayMap[day] = new Set();
      dayMap[day].add(uid);
    });

    const dauTimeseries = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.now() - (29 - i) * 86400000);
      const key = d.toISOString().slice(0, 10);
      return {
        date: key,
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
        dau: dayMap[key]?.size ?? 0,
      };
    });

    return Response.json({
      dau,
      wau,
      mau,
      stickiness,
      dauTimeseries,
      deviceStats,
      websiteTraffic,
      ...(Object.keys(errors).length > 0 ? { errors } : {}),
    });
  } catch (err) {
    console.error("[engagement]", err);
    return Response.json(
      {
        dau: 0,
        wau: 0,
        mau: 0,
        stickiness: 0,
        dauTimeseries: [],
        deviceStats: {
          mobileUsers: 0,
          desktopUsers: 0,
          mobileVisits: 0,
          desktopVisits: 0,
          mobilePct: 50,
          desktopPct: 50,
          mobileToday: 0,
          desktopToday: 0,
        },
        websiteTraffic: {
          visitsToday: 0,
          visits7d: 0,
          visits30d: 0,
          uniqueVisitorsToday: 0,
          uniqueVisitors7d: 0,
          uniqueVisitors30d: 0,
          solversTodayCount: 0,
          conversionToActivePct: 0,
          visitorsListToday: [],
          visitorsList7d: [],
          visitorsList30d: [],
        },
        error: String(err),
      },
      { status: 200 }
    );
  }
}
