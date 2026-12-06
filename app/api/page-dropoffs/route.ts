import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import { fetchPaginatedSince } from "@/lib/activity";

export const dynamic = "force-dynamic";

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
    if (clean.startsWith("/practice")) return "Recommendation / Practice (/practice)";
    if (clean === "/tests") return "Tests Hub (/tests)";
    if (clean.startsWith("/tests/") && clean.endsWith("/result")) return "Test Result (/tests/[id]/result)";
    if (clean.startsWith("/tests/")) return "Test Engine (/tests/[id])";
    if (clean.startsWith("/compete")) return "Compete 1v1 (/compete)";
    if (clean.startsWith("/bookmark")) return "Bookmarks (/bookmark)";
    if (clean.startsWith("/leaderboard")) return "Leaderboard (/leaderboard)";
    if (clean.startsWith("/profile")) return "Profile (/profile)";
    return clean;
  }

  // Fallback by feature if legacy event lacks path
  if (feature === "daily_practice") return "Daily Practice (/QuestionViewer?mode=daily)";
  if (feature === "question_viewer" || feature === "similar") return "Question Viewer (/QuestionViewer)";
  if (feature === "practice" || feature === "recommendation") return "Recommendation / Practice (/practice)";
  if (feature === "mock_test" || feature === "custom_test") return "Tests Hub (/tests)";
  if (feature === "compete") return "Compete 1v1 (/compete)";
  if (feature === "bookmark") return "Bookmarks (/bookmark)";
  if (feature === "home") return "Home (/home)";
  return "Landing (/)";
}

export async function GET(req: NextRequest) {
  try {
    const sb = createServerSupabaseClient();
    const { searchParams } = new URL(req.url);
    const segment = (searchParams.get("segment") ?? "all").toLowerCase(); // all | free | paid
    const days = Math.min(90, Math.max(7, Number(searchParams.get("days")) || 30));

    const sinceDate = new Date(Date.now() - (days - 1) * 86400000);
    sinceDate.setHours(0, 0, 0, 0);
    const sinceISO = sinceDate.toISOString();

    const [eventsRes, entRes, ordersRes] = await Promise.all([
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
        sinceISO,
        100000
      ),
      sb.from("entitlements").select("user_id, access_until").limit(10000),
      sb.from("orders").select("user_id, status").limit(10000),
    ]);

    const nowIso = new Date().toISOString();
    const paidUserIds = new Set<string>();
    (entRes.data ?? []).forEach((e) => {
      if ((e.access_until as string) > nowIso) paidUserIds.add(e.user_id as string);
    });
    (ordersRes.data ?? []).forEach((o) => {
      if (o.status === "paid") paidUserIds.add(o.user_id as string);
    });

    const matchesSegment = (uid: string | null) => {
      if (segment === "all") return true;
      if (!uid) return segment === "free";
      if (segment === "paid") return paidUserIds.has(uid);
      return !paidUserIds.has(uid);
    };

    const rawEvents = (eventsRes.data ?? []).filter((e) => matchesSegment(e.student_id));
    // Sort chronologically ascending so we can reconstruct page journeys & exits accurately
    rawEvents.sort((a, b) => a.ts.localeCompare(b.ts));

    interface SessionJourney {
      sessionKey: string;
      studentId: string | null;
      pagesVisited: string[];
      pageSet: Set<string>;
      lastPage: string | null;
      explicitExitPage: string | null;
      hadActiveEngagement: boolean;
      hadPageInteraction: boolean;
      firstTs: string;
      lastTs: string;
    }

    const sessions = new Map<string, SessionJourney>();
    const userSessions = new Map<string, Set<string>>();
    const userActiveDays = new Map<string, Set<string>>();
    const userLastTs = new Map<string, string>();
    const userLastPage = new Map<string, string>();

    const pageVisits = new Map<string, number>();
    const pageUsers = new Map<string, Set<string>>();
    const pageDurations = new Map<string, number[]>();

    const ACTIVE_ENGAGEMENT_EVENTS = new Set([
      "question_answered",
      "question_attempted",
      "question_correct",
      "question_incorrect",
      "compete_question_answered",
      "compete_match_started",
      "test_created",
      "test_started",
      "test_completed",
      "daily_practice_completed",
      "checkout_opened",
    ]);

    for (const ev of rawEvents) {
      const uid = ev.student_id;
      const day = ev.ts.slice(0, 10);
      const sessKey = ev.session_id
        ? ev.session_id
        : uid
        ? `user::${uid}::${day}`
        : null;
      if (!sessKey) continue;

      if (!sessions.has(sessKey)) {
        sessions.set(sessKey, {
          sessionKey: sessKey,
          studentId: uid,
          pagesVisited: [],
          pageSet: new Set(),
          lastPage: null,
          explicitExitPage: null,
          hadActiveEngagement: false,
          hadPageInteraction: false,
          firstTs: ev.ts,
          lastTs: ev.ts,
        });
      }
      const s = sessions.get(sessKey)!;
      if (uid && !s.studentId) s.studentId = uid;
      if (ev.ts > s.lastTs) s.lastTs = ev.ts;

      if (uid) {
        if (!userSessions.has(uid)) userSessions.set(uid, new Set());
        userSessions.get(uid)!.add(sessKey);
        if (!userActiveDays.has(uid)) userActiveDays.set(uid, new Set());
        userActiveDays.get(uid)!.add(day);
        if (!userLastTs.has(uid) || ev.ts > userLastTs.get(uid)!) {
          userLastTs.set(uid, ev.ts);
        }
      }

      const meta = ev.metadata ?? {};
      const isVisit = ev.event_name === "website_visit" || ev.event_name === "page_view";
      const isLeave = ev.event_name === "page_leave";

      if (isVisit || isLeave || ACTIVE_ENGAGEMENT_EVENTS.has(ev.event_name)) {
        const pg = resolvePageGroup(
          typeof meta.path === "string" ? meta.path : null,
          meta,
          ev.feature
        );

        if (isVisit) {
          pageVisits.set(pg, (pageVisits.get(pg) ?? 0) + 1);
          const visitorId = uid ?? sessKey;
          if (!pageUsers.has(pg)) pageUsers.set(pg, new Set());
          pageUsers.get(pg)!.add(visitorId);

          if (s.pagesVisited[s.pagesVisited.length - 1] !== pg) {
            s.pagesVisited.push(pg);
          }
          s.pageSet.add(pg);
          s.lastPage = pg;
          if (uid) userLastPage.set(uid, pg);
        } else if (isLeave) {
          if (typeof ev.duration_ms === "number" && ev.duration_ms > 0 && ev.duration_ms < 3600_000) {
            if (!pageDurations.has(pg)) pageDurations.set(pg, []);
            pageDurations.get(pg)!.push(ev.duration_ms);
          }
          if (meta.interacted === true) {
            s.hadPageInteraction = true;
          }
          if (meta.is_tab_exit === true) {
            s.explicitExitPage = pg;
            s.lastPage = pg;
            if (uid) userLastPage.set(uid, pg);
          }
          if (!s.pageSet.has(pg)) {
            s.pageSet.add(pg);
            s.pagesVisited.push(pg);
            pageVisits.set(pg, (pageVisits.get(pg) ?? 0) + 1);
          }
        } else if (ACTIVE_ENGAGEMENT_EVENTS.has(ev.event_name)) {
          s.hadActiveEngagement = true;
          s.hadPageInteraction = true;
          if (!s.lastPage) {
            s.lastPage = pg;
            s.pageSet.add(pg);
            s.pagesVisited.push(pg);
          }
          if (uid) userLastPage.set(uid, pg);
        }
      }
    }

    // Aggregate per-page Exits & Visited-and-Left (single-page bounce)
    const pageExitCounts = new Map<string, number>();
    const pageBounceCounts = new Map<string, number>();
    let totalExits = 0;
    let totalBounceSessions = 0;

    sessions.forEach((s) => {
      const exitPg = s.explicitExitPage ?? s.lastPage;
      if (!exitPg) return;
      totalExits++;
      pageExitCounts.set(exitPg, (pageExitCounts.get(exitPg) ?? 0) + 1);

      const isVisitedAndLeft =
        s.pageSet.size <= 1 &&
        !s.hadActiveEngagement &&
        !s.hadPageInteraction;

      if (isVisitedAndLeft) {
        totalBounceSessions++;
        pageBounceCounts.set(exitPg, (pageBounceCounts.get(exitPg) ?? 0) + 1);
      }
    });

    // Aggregate per-page "Never Came Back" users (last active > 24h ago & only 1 active day)
    const nowTime = Date.now();
    const ONE_DAY_MS = 24 * 3600 * 1000;
    const pageNeverReturnedCounts = new Map<string, number>();
    const pageNeverReturnedUsers = new Map<string, { uid: string; lastTs: string }[]>();
    let totalNeverCameBackUsers = 0;

    userLastTs.forEach((lastTs, uid) => {
      const daysSet = userActiveDays.get(uid);
      if (!daysSet || daysSet.size > 1) return;
      if (nowTime - new Date(lastTs).getTime() < ONE_DAY_MS) return;

      const lastPg = userLastPage.get(uid);
      if (!lastPg) return;
      totalNeverCameBackUsers++;
      pageNeverReturnedCounts.set(lastPg, (pageNeverReturnedCounts.get(lastPg) ?? 0) + 1);
      if (!pageNeverReturnedUsers.has(lastPg)) pageNeverReturnedUsers.set(lastPg, []);
      pageNeverReturnedUsers.get(lastPg)!.push({ uid, lastTs });
    });

    // Enrich top sample lost users per page
    const sampleLostUids: string[] = [];
    pageNeverReturnedUsers.forEach((arr) => {
      arr.sort((a, b) => b.lastTs.localeCompare(a.lastTs));
      arr.slice(0, 8).forEach((item) => sampleLostUids.push(item.uid));
    });
    const lostProfiles = await getUserProfiles([...new Set(sampleLostUids)].slice(0, 80));

    const allPagesSet = new Set<string>([
      ...pageVisits.keys(),
      ...pageExitCounts.keys(),
      ...pageNeverReturnedCounts.keys(),
    ]);

    const pages = [...allPagesSet]
      .map((pg) => {
        const visits = pageVisits.get(pg) ?? 0;
        const uniqueUsers = pageUsers.get(pg)?.size ?? 0;
        const exitCount = pageExitCounts.get(pg) ?? 0;
        const visitedAndLeftCount = pageBounceCounts.get(pg) ?? 0;
        const neverCameBackCount = pageNeverReturnedCounts.get(pg) ?? 0;
        const durations = pageDurations.get(pg) ?? [];
        const avgDurationSec =
          durations.length > 0
            ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 1000)
            : null;

        const lostSamples = (pageNeverReturnedUsers.get(pg) ?? []).slice(0, 8).map((item) => {
          const p = lostProfiles.get(item.uid);
          return {
            userId: item.uid,
            name: p?.name ?? item.uid.slice(0, 8),
            email: p?.email ?? "",
            avatarUrl: p?.avatarUrl ?? "",
            lastSeen: item.lastTs,
          };
        });

        return {
          pageGroup: pg,
          visits,
          uniqueUsers,
          exitCount,
          exitSharePct: totalExits > 0 ? Math.round((exitCount / totalExits) * 100) : 0,
          visitedAndLeftCount,
          visitedAndLeftPct: visits > 0 ? Math.min(100, Math.round((visitedAndLeftCount / visits) * 100)) : 0,
          neverCameBackCount,
          neverCameBackSharePct:
            totalNeverCameBackUsers > 0
              ? Math.round((neverCameBackCount / totalNeverCameBackUsers) * 100)
              : 0,
          pageChurnRatePct:
            uniqueUsers > 0
              ? Math.min(100, Math.round((neverCameBackCount / uniqueUsers) * 100))
              : 0,
          avgDurationSec,
          sampleLostUsers: lostSamples,
        };
      })
      .sort(
        (a, b) =>
          b.neverCameBackCount - a.neverCameBackCount ||
          b.exitCount - a.exitCount ||
          b.visits - a.visits
      );

    const topExitPage = [...pages].sort((a, b) => b.exitCount - a.exitCount)[0] ?? null;
    const topBouncePage =
      [...pages].filter((p) => p.visits >= 3).sort((a, b) => b.visitedAndLeftPct - a.visitedAndLeftPct)[0] ??
      pages[0] ??
      null;
    const topChurnPage = [...pages].sort((a, b) => b.neverCameBackCount - a.neverCameBackCount)[0] ?? null;

    return NextResponse.json({
      segment,
      days,
      summary: {
        totalSessions: sessions.size,
        totalExits,
        singlePageBounceSessions: totalBounceSessions,
        bounceRatePct: totalExits > 0 ? Math.round((totalBounceSessions / totalExits) * 100) : 0,
        neverCameBackUsers: totalNeverCameBackUsers,
        topExitPage: topExitPage
          ? { pageGroup: topExitPage.pageGroup, exitSharePct: topExitPage.exitSharePct, exitCount: topExitPage.exitCount }
          : null,
        topBouncePage: topBouncePage
          ? { pageGroup: topBouncePage.pageGroup, visitedAndLeftPct: topBouncePage.visitedAndLeftPct, visitedAndLeftCount: topBouncePage.visitedAndLeftCount }
          : null,
        topChurnPage: topChurnPage
          ? { pageGroup: topChurnPage.pageGroup, neverCameBackSharePct: topChurnPage.neverCameBackSharePct, neverCameBackCount: topChurnPage.neverCameBackCount }
          : null,
      },
      pages,
    });
  } catch (err) {
    console.error("[page-dropoffs]", err);
    return NextResponse.json({ error: String(err), pages: [] }, { status: 500 });
  }
}
