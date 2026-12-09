import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { ALL_FEATURE_KEYS, FEATURE_META, fetchPlatformActivitySnapshot } from "@/lib/activity";
import { BASE_PASS_PRICE, resolveDashUserTier, toISTDateKey } from "@/lib/tierHelpers";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id) return NextResponse.json({ error: "Missing user ID" }, { status: 400 });

    const sb = createServerSupabaseClient();

    const [
      authRes,
      publicUserRes,
      snapshot,
      ordersRes,
      entitlementsRes,
      streakRes,
    ] = await Promise.all([
      sb.auth.admin.getUserById(id),
      sb.from("users").select("*").eq("id", id).single(),
      fetchPlatformActivitySnapshot(sb, {
        userId: id,
        includeMetaLookup: true,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb.from("orders").select("id, plan_id, amount, status, created_at, paid_at").eq("user_id", id).order("created_at", { ascending: false }),
      sb.from("entitlements").select("plan_id, access_until, granted_at").eq("user_id", id),
      sb.from("user_streaks").select("current_streak, longest_streak").eq("user_id", id).single(),
    ]);

    const authUser = authRes.data?.user;
    const publicUser = publicUserRes.data;
    const orders = ordersRes.data ?? [];
    const entitlements = entitlementsRes.data ?? [];
    const streak = streakRes.data;
    const tests = snapshot.testAttempts;
    const solved = snapshot.solvedEvents;

    // Resolve name, email, avatar
    const meta = (authUser?.user_metadata ?? {}) as Record<string, string>;
    const name = publicUser?.name
      ?? meta.full_name
      ?? meta.name
      ?? meta.display_name
      ?? authUser?.email?.split("@")[0]
      ?? id.slice(0, 8);
    const email = publicUser?.email ?? authUser?.email ?? "";
    const rawPhone = (publicUser?.phone as string | null | undefined)
      ?? meta.phone
      ?? authUser?.phone
      ?? "";
    const phone = typeof rawPhone === "string" ? rawPhone.trim() : "";
    const avatarUrl = publicUser?.avatar_url ?? meta.avatar_url ?? meta.picture ?? "";

    // Active pass calculation
    const nowIso = new Date().toISOString();
    const activePass = entitlements.find((e) => (e.access_until as string) > nowIso);
    const isPaid = Boolean(activePass || orders.some((o) => o.status === "paid"));

    // Attempt stats across ALL 7 features
    const totalAttempts = solved.length;
    const knownCorrect = solved.filter((s) => s.isCorrect !== null);
    const totalCorrect = knownCorrect.filter((s) => s.isCorrect).length;
    const accuracyRate = knownCorrect.length > 0 ? Math.round((totalCorrect / knownCorrect.length) * 100) : 0;
    const timeSamples = solved.map((s) => s.timeSec).filter((t) => t > 0);
    const avgTimeSec = timeSamples.length > 0 ? Math.round(timeSamples.reduce((a, b) => a + b, 0) / timeSamples.length) : 0;

    // Distinct active days across ALL features
    const activeDaysSet = new Set<string>();
    for (const ev of snapshot.activeEvents) {
      if (ev.day) activeDaysSet.add(ev.day);
    }
    for (const ev of solved) {
      if (ev.ts) activeDaysSet.add(ev.ts.slice(0, 10));
    }

    // Latest activity across ALL features
    const latestCandidates: string[] = [];
    for (const ev of snapshot.activeEvents) {
      if (ev.ts) latestCandidates.push(ev.ts);
    }
    for (const ev of solved) {
      if (ev.ts) latestCandidates.push(ev.ts);
    }
    latestCandidates.sort((a, b) => b.localeCompare(a));
    const lastSeen = latestCandidates[0] ?? authUser?.last_sign_in_at ?? authUser?.created_at ?? "";

    // Chapter breakdown across ALL 7 features
    const chapterMap = new Map<string, {
      chapter: string;
      subject: string;
      count: number;
      correct: number;
      lastAttempted: string;
    }>();

    for (const ev of solved) {
      const ch = ev.chapter?.trim() || FEATURE_META[ev.feature]?.label || "Other";
      if (!chapterMap.has(ch)) {
        chapterMap.set(ch, {
          chapter: ch,
          subject: ev.subject?.trim() || "General",
          count: 0,
          correct: 0,
          lastAttempted: ev.ts ?? "",
        });
      }
      const item = chapterMap.get(ch)!;
      if (item.subject === "General" && ev.subject) item.subject = ev.subject;
      item.count++;
      if (ev.isCorrect) item.correct++;
      if (ev.ts && ev.ts > item.lastAttempted) {
        item.lastAttempted = ev.ts;
      }
    }

    const chapters = [...chapterMap.values()].map((c) => ({
      ...c,
      accuracy: c.count > 0 ? Math.round((c.correct / c.count) * 100) : 0,
    })).sort((a, b) => b.count - a.count);

    // Recent attempts sorted newest first across ALL 7 features
    const sortedSolved = [...solved]
      .sort((a, b) => (b.ts ?? "").localeCompare(a.ts ?? ""))
      .slice(0, 50);

    // Custom sale & base pricing (₹299/yr)
    const now = new Date();
    const nowTime = now.getTime();
    const BASE_PRICE = BASE_PASS_PRICE;

    const appMeta = (authUser?.app_metadata ?? {}) as Record<string, unknown>;
    const metaSale = appMeta.custom_sale as Record<string, unknown> | undefined;
    let activeCustomSale: {
      customPrice: number;
      customPricePaise: number;
      expiresAt: string;
      durationHours: number;
      reason: string;
      remainingMs: number;
    } | null = null;
    if (
      metaSale &&
      metaSale.is_active !== false &&
      new Date(String(metaSale.expires_at)) > now &&
      Number(metaSale.custom_price_paise) > 0
    ) {
      const expiresAt = String(metaSale.expires_at);
      activeCustomSale = {
        customPrice: Math.round(Number(metaSale.custom_price_paise) / 100),
        customPricePaise: Number(metaSale.custom_price_paise),
        expiresAt,
        durationHours: Number(metaSale.duration_hours) || 24,
        reason: String(metaSale.reason || "Custom Discount"),
        remainingMs: Math.max(0, new Date(expiresAt).getTime() - nowTime),
      };
    }

    let effectivePrice = BASE_PRICE;
    let saleType: "custom" | "welcome" | "none" = "none";
    if (activeCustomSale) {
      effectivePrice = activeCustomSale.customPrice;
      saleType = "custom";
    }

    // Freemium Tier & Trial State + Revision usage
    const solvedAttemptDaysIST = Array.from(
      new Set(
        solved
          .filter((ev) => Boolean(ev.ts))
          .map((ev) => toISTDateKey(ev.ts!)),
      ),
    ).sort();
    const tierInfo = resolveDashUserTier(isPaid, appMeta, solvedAttemptDaysIST);

    const revisionSolved = solved.filter((ev) => ev.feature === "revision");
    const revKnown = revisionSolved.filter((ev) => ev.isCorrect !== null);
    const revCorrect = revKnown.filter((ev) => ev.isCorrect).length;
    const revLastAt = revisionSolved
      .map((ev) => ev.ts ?? "")
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a))[0] ?? null;
    const revisionSummary = {
      questionsAnswered: revisionSolved.length,
      correctCount: revCorrect,
      accuracyRate: revKnown.length > 0 ? Math.round((revCorrect / revKnown.length) * 100) : null,
      lastRevisedAt: revLastAt,
    };

    // Individual student feature usage percentage breakdown across all 7 features
    const featureAgg = new Map<string, { count: number; correct: number; knownCorrect: number }>();
    for (const fk of ALL_FEATURE_KEYS) {
      featureAgg.set(fk, { count: 0, correct: 0, knownCorrect: 0 });
    }
    for (const ev of solved) {
      const bucket = featureAgg.get(ev.feature) ?? { count: 0, correct: 0, knownCorrect: 0 };
      bucket.count++;
      if (ev.isCorrect !== null) {
        bucket.knownCorrect++;
        if (ev.isCorrect) bucket.correct++;
      }
      featureAgg.set(ev.feature, bucket);
    }

    const featureUsage = ALL_FEATURE_KEYS.map((fk) => {
      const st = featureAgg.get(fk)!;
      const metaInfo = FEATURE_META[fk];
      return {
        feature: fk,
        label: metaInfo.label,
        color: metaInfo.color,
        badge: metaInfo.badge,
        count: st.count,
        pct: totalAttempts > 0 ? Math.round((st.count / totalAttempts) * 100) : 0,
        correct: st.correct,
        accuracy: st.knownCorrect > 0 ? Math.round((st.correct / st.knownCorrect) * 100) : null,
      };
    }).sort((a, b) => b.count - a.count);

    // Test scores & summary
    const enrichedTests = tests.map((t) => {
      const isPyq = Boolean(t.config?.isPyq);
      const score = typeof t.score === "number" ? t.score : null;
      const maxScore = typeof t.max_score === "number" ? t.max_score : null;
      const pct =
        score !== null && maxScore !== null && maxScore > 0
          ? Math.round((score / maxScore) * 100)
          : null;
      return {
        id: t.id,
        title: t.title || (isPyq ? "Mock Test (PYQ)" : "Custom Test"),
        type: isPyq ? ("mock_test" as const) : ("custom_test" as const),
        typeLabel: isPyq ? "Mock Test (PYQ)" : "Custom Test",
        status: t.status ?? "created",
        score,
        maxScore,
        pct,
        correctCount: typeof t.correct_count === "number" ? t.correct_count : null,
        incorrectCount: typeof t.incorrect_count === "number" ? t.incorrect_count : null,
        unattemptedCount: typeof t.unattempted_count === "number" ? t.unattempted_count : null,
        timeTakenSec: typeof t.time_taken_seconds === "number" ? t.time_taken_seconds : null,
        durationSec: typeof t.duration_seconds === "number" ? t.duration_seconds : null,
        createdAt: t.created_at,
        submittedAt: t.submitted_at ?? null,
      };
    });

    const scoredTests = enrichedTests.filter(
      (t) => t.score !== null && t.maxScore !== null && t.maxScore > 0
    );
    const totalTestScore = scoredTests.reduce((s, t) => s + (t.score ?? 0), 0);
    const totalTestMaxScore = scoredTests.reduce((s, t) => s + (t.maxScore ?? 0), 0);
    const avgTestScorePct =
      scoredTests.length > 0
        ? Math.round(
            scoredTests.reduce((s, t) => s + (t.pct ?? 0), 0) / scoredTests.length
          )
        : null;
    const bestTest =
      scoredTests.length > 0
        ? [...scoredTests].sort((a, b) => (b.pct ?? -Infinity) - (a.pct ?? -Infinity))[0]
        : null;

    return NextResponse.json({
      profile: {
        id,
        name,
        email,
        phone,
        avatarUrl,
        class: publicUser?.cl ?? "—",
        exam: publicUser?.exam ?? "—",
        rookieCoins: publicUser?.rookieCoinsEarned ?? 0,
        createdAt: authUser?.created_at ?? publicUser?.created_at ?? "",
        lastSeen,
      },
      pass: {
        isPaid,
        planId: activePass?.plan_id ?? (orders.find((o) => o.status === "paid")?.plan_id ?? "free"),
        accessUntil: activePass?.access_until ?? null,
      },
      tierInfo,
      revisionSummary,
      salePricing: {
        basePrice: BASE_PRICE,
        effectivePrice,
        saleType,
        activeCustomSale,
        welcomeSale: {
          isActive: false,
          expiresAt: null,
          remainingMs: 0,
          remainingHours: 0,
        },
      },
      kpis: {
        totalAttempts,
        totalCorrect,
        accuracyRate,
        avgTimeSec,
        activeDays: activeDaysSet.size,
        currentStreak: streak?.current_streak ?? 0,
        longestStreak: streak?.longest_streak ?? 0,
        totalTests: tests.length,
        submittedTests: scoredTests.length,
        avgTestScorePct,
        totalTestScore,
        totalTestMaxScore,
        bestTestScore: bestTest
          ? {
              title: bestTest.title,
              score: bestTest.score!,
              maxScore: bestTest.maxScore!,
              pct: bestTest.pct!,
            }
          : null,
        totalOrders: orders.length,
      },
      featureUsage,
      recentAttempts: sortedSolved.map((a, idx) => ({
        id: idx + 1,
        questionId: a.questionId ?? "",
        correct: Boolean(a.isCorrect),
        timeTakenSec: a.timeSec,
        createdAt: a.ts ?? "",
        feature: a.feature,
        featureLabel: FEATURE_META[a.feature]?.label ?? a.feature,
      })),
      chapters,
      tests: enrichedTests,
      orders: orders.map((o) => ({
        id: o.id,
        planId: o.plan_id ?? "rookie_pass_yearly",
        amount: ((o.amount as number) ?? 0) / 100,
        status: o.status,
        createdAt: o.created_at,
        paidAt: o.paid_at,
      })),
    });
  } catch (err) {
    console.error("[user-detail]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
