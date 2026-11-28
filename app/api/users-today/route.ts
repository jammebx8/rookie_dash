import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import { FEATURE_META, fetchPlatformActivitySnapshot } from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayISO = todayStart.toISOString();

    const snapshot = await fetchPlatformActivitySnapshot(sb, {
      sinceISO: todayISO,
      includeMetaLookup: true,
      includeSessions: true,
      includeAnalyticsAllActive: true,
    });

    const sessionMap = new Map(
      snapshot.recentSessions
        .filter((r) => r.user_id)
        .map((r) => [r.user_id as string, r])
    );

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
          chapter:       chapter !== "—" ? chapter : (session?.chapter_title ?? "—"),
          subject:       subject !== "—" ? subject : (session?.subject_name ?? "—"),
        });
      }
      const agg = userMap.get(uid)!;
      if (ts && ts < agg.firstSeenAt) agg.firstSeenAt = ts;
      if (ts && ts > agg.lastSeenAt) {
        agg.lastSeenAt = ts;
        if (chapter !== "—") agg.chapter = chapter;
        if (subject !== "—") agg.subject = subject;
      }
      return agg;
    };

    for (const ev of snapshot.activeEvents) {
      ensureUser(ev.uid, ev.ts);
    }

    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId) continue;
      const featLabel = FEATURE_META[ev.feature]?.label ?? ev.feature;
      const agg = ensureUser(
        ev.userId,
        ev.ts ?? todayISO,
        ev.chapter ?? featLabel,
        ev.subject ?? featLabel
      );
      agg.questionCount += 1;
      agg.totalTimeSec += ev.timeSec;
    }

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
      ...(Object.keys(snapshot.errors).length > 0 ? { errors: snapshot.errors } : {}),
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
