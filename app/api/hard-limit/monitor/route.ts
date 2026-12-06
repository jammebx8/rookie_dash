import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { getUserProfiles } from "@/lib/getUserProfiles";
import {
  fetchAllAuthUsers,
  fetchPaginatedSince,
  fetchPlatformActivitySnapshot,
} from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();

    const [
      authUsers,
      publicUsersRes,
      snapshot,
      ordersRes,
      entRes,
      funnelEventsRes,
    ] = await Promise.all([
      fetchAllAuthUsers(sb),
      sb.from("users").select("id, phone").limit(10000),
      fetchPlatformActivitySnapshot(sb, {
        includeMetaLookup: false,
        includeSessions: true,
        includeAnalyticsAllActive: true,
      }),
      sb
        .from("orders")
        .select("id, user_id, amount, status, created_at, paid_at")
        .order("created_at", { ascending: false })
        .limit(10000),
      sb
        .from("entitlements")
        .select("user_id, access_until, granted_at")
        .limit(10000),
      fetchPaginatedSince<{
        student_id: string | null;
        event_name: string;
        feature: string | null;
        ts: string;
        metadata: Record<string, unknown> | null;
      }>(
        sb,
        "analytics_events",
        "student_id, event_name, feature, ts, metadata",
        "ts",
        undefined,
        50000,
        (q) =>
          q
            .not("student_id", "is", null)
            .in("event_name", [
              "rookie_pass_modal_viewed",
              "rookie_pass_modal_dismissed",
              "hard_limit_blocked",
              "checkout_opened",
              "website_visit",
              "session_started",
              "page_leave",
            ])
      ),
    ]);

    const orders = ordersRes.data ?? [];
    const entitlements = entRes.data ?? [];
    const funnelEvents = funnelEventsRes.data ?? [];

    const phoneMap = new Map<string, string>();
    for (const u of authUsers) {
      const meta = (u.user_metadata ?? {}) as Record<string, string>;
      const raw = (meta.phone ?? u.phone ?? "").trim();
      if (raw) phoneMap.set(u.id, raw);
    }
    for (const pu of publicUsersRes.data ?? []) {
      const raw = typeof pu.phone === "string" ? pu.phone.trim() : "";
      if (raw) phoneMap.set(pu.id as string, raw);
    }

    const nowTime = Date.now();
    const nowIso = new Date().toISOString();
    const ONE_DAY_MS = 24 * 3600 * 1000;

    // Paid map & earliest paid time
    const paidUserMap = new Map<string, { paidAt: string; amount: number }>();
    for (const o of orders) {
      if (o.status !== "paid" || !o.user_id) continue;
      const uid = o.user_id as string;
      const amt = Math.round(((o.amount as number) ?? 0) / 100);
      const paidAt = (o.paid_at as string) || (o.created_at as string);
      const prev = paidUserMap.get(uid);
      if (!prev) {
        paidUserMap.set(uid, { paidAt, amount: amt });
      } else {
        paidUserMap.set(uid, {
          paidAt: paidAt < prev.paidAt ? paidAt : prev.paidAt,
          amount: prev.amount + amt,
        });
      }
    }
    for (const e of entitlements) {
      const uid = e.user_id as string;
      if ((e.access_until as string) > nowIso && !paidUserMap.has(uid)) {
        paidUserMap.set(uid, {
          paidAt: (e.granted_at as string) || nowIso,
          amount: 0,
        });
      }
    }

    // Index solved events by user
    const solvedByUser = new Map<string, { ts: string; day: string }[]>();
    const userDaySolvedCounts = new Map<string, Map<string, number>>();
    for (const ev of snapshot.solvedEvents) {
      if (!ev.userId || !ev.ts) continue;
      const day = ev.ts.slice(0, 10);
      if (!solvedByUser.has(ev.userId)) solvedByUser.set(ev.userId, []);
      solvedByUser.get(ev.userId)!.push({ ts: ev.ts, day });

      if (!userDaySolvedCounts.has(ev.userId)) userDaySolvedCounts.set(ev.userId, new Map());
      const dm = userDaySolvedCounts.get(ev.userId)!;
      dm.set(day, (dm.get(day) ?? 0) + 1);
    }

    // Index all active events & visits by user
    const activeDaysByUser = new Map<string, Set<string>>();
    const lastSeenByUser = new Map<string, string>();
    const bumpSeen = (uid: string, ts: string) => {
      if (!lastSeenByUser.has(uid) || ts > lastSeenByUser.get(uid)!) {
        lastSeenByUser.set(uid, ts);
      }
    };
    for (const ev of snapshot.activeEvents) {
      if (!ev.uid || !ev.ts) continue;
      if (!activeDaysByUser.has(ev.uid)) activeDaysByUser.set(ev.uid, new Set());
      activeDaysByUser.get(ev.uid)!.add(ev.day);
      bumpSeen(ev.uid, ev.ts);
    }

    // Index funnel events by user
    const funnelByUser = new Map<
      string,
      {
        modalViews: { ts: string; hardLimitActive: boolean }[];
        hardLimitBlocks: { ts: string }[];
        checkoutOpens: { ts: string }[];
        visits: { ts: string; day: string }[];
      }
    >();

    for (const fe of funnelEvents) {
      const uid = fe.student_id;
      if (!uid || !fe.ts) continue;
      if (!funnelByUser.has(uid)) {
        funnelByUser.set(uid, {
          modalViews: [],
          hardLimitBlocks: [],
          checkoutOpens: [],
          visits: [],
        });
      }
      const entry = funnelByUser.get(uid)!;
      const meta = fe.metadata ?? {};
      if (fe.event_name === "rookie_pass_modal_viewed") {
        entry.modalViews.push({
          ts: fe.ts,
          hardLimitActive: Boolean(meta.hard_limit_active),
        });
      } else if (fe.event_name === "hard_limit_blocked") {
        entry.hardLimitBlocks.push({ ts: fe.ts });
      } else if (fe.event_name === "checkout_opened") {
        entry.checkoutOpens.push({ ts: fe.ts });
      } else if (fe.event_name === "website_visit" || fe.event_name === "session_started") {
        entry.visits.push({ ts: fe.ts, day: fe.ts.slice(0, 10) });
        bumpSeen(uid, fe.ts);
      }
    }

    // Orders per user
    const ordersByUser = new Map<string, { createdAt: string; status: string; amount: number; paidAt: string | null }[]>();
    for (const o of orders) {
      const uid = o.user_id as string;
      if (!uid) continue;
      if (!ordersByUser.has(uid)) ordersByUser.set(uid, []);
      ordersByUser.get(uid)!.push({
        createdAt: o.created_at as string,
        status: o.status as string,
        amount: Math.round(((o.amount as number) ?? 0) / 100),
        paidAt: (o.paid_at as string) ?? null,
      });
    }

    // Identify Treatment (Hard-Limited users) & Control (Exceeded >3 Q/day, NOT hard-limited)
    interface HardLimitAuthEntry {
      uid: string;
      enabledAt: string;
      source: string;
      dailyLimit: number;
      createdAt: string;
    }

    const treatmentList: HardLimitAuthEntry[] = [];
    const treatmentUidSet = new Set<string>();

    for (const u of authUsers) {
      const appMeta = (u.app_metadata ?? {}) as Record<string, unknown>;
      const hl = appMeta.hard_limit as
        | { enabled?: boolean; enabled_at?: string; source?: string; daily_limit?: number }
        | undefined;
      if (hl?.enabled) {
        treatmentUidSet.add(u.id);
        treatmentList.push({
          uid: u.id,
          enabledAt: hl.enabled_at || u.updated_at || u.created_at,
          source: hl.source || "admin_dashboard",
          dailyLimit: Number(hl.daily_limit) || 3,
          createdAt: u.created_at,
        });
      }
    }

    // Exceeded-limit Control group: users with >3 questions in a day who are NOT in treatment
    const controlUids: string[] = [];
    userDaySolvedCounts.forEach((daysMap, uid) => {
      if (treatmentUidSet.has(uid)) return;
      let exceeded = false;
      daysMap.forEach((cnt) => {
        if (cnt > 3) exceeded = true;
      });
      if (exceeded) controlUids.push(uid);
    });

    const profileMap = await getUserProfiles(treatmentList.map((t) => t.uid));

    // Compute per-student metrics for Treatment
    let trPaidAfterLimit = 0;
    let trRevenueAfterLimit = 0;
    let trModalViewsTotal = 0;
    let trModalViewUsers = 0;
    let trHardHitsTotal = 0;
    let trHardHitUsers = 0;
    let trCheckoutOpensTotal = 0;
    let trCheckoutOpenUsers = 0;
    let trHitLimitUsers = 0;
    let trReturnedAfterLimit = 0;
    let trLeftAfterLimit = 0;
    let trRetainedUsers = 0;
    let trEvalRetentionUsers = 0;
    const trBeforeAvgs: number[] = [];
    const trAfterAvgs: number[] = [];

    const studentRows = treatmentList.map((item) => {
      const { uid, enabledAt, source } = item;
      const p = profileMap.get(uid);
      const userSolved = solvedByUser.get(uid) ?? [];
      const userFunnel = funnelByUser.get(uid) ?? {
        modalViews: [],
        hardLimitBlocks: [],
        checkoutOpens: [],
        visits: [],
      };
      const userOrders = ordersByUser.get(uid) ?? [];
      const paidInfo = paidUserMap.get(uid);

      // Questions & active days before vs after enabledAt
      const beforeEvents = userSolved.filter((e) => e.ts < enabledAt);
      const afterEvents = userSolved.filter((e) => e.ts >= enabledAt);
      const beforeDays = new Set(beforeEvents.map((e) => e.day));
      const afterDays = new Set(afterEvents.map((e) => e.day));

      const avgBefore =
        beforeDays.size > 0 ? Number((beforeEvents.length / beforeDays.size).toFixed(1)) : 0;
      const avgAfter =
        afterDays.size > 0 ? Number((afterEvents.length / afterDays.size).toFixed(1)) : 0;

      if (beforeDays.size > 0) {
        trBeforeAvgs.push(avgBefore);
        trAfterAvgs.push(avgAfter);
      }

      const engagementDropPct =
        avgBefore > 0
          ? Math.round(((avgBefore - avgAfter) / avgBefore) * 100)
          : null;

      // Modal views & hard limit blocks after enabledAt
      const modalViewsAfter = userFunnel.modalViews.filter((m) => m.ts >= enabledAt);
      const hardBlocksAfter = userFunnel.hardLimitBlocks.filter((b) => b.ts >= enabledAt);

      trModalViewsTotal += modalViewsAfter.length;
      if (modalViewsAfter.length > 0) trModalViewUsers++;

      trHardHitsTotal += hardBlocksAfter.length;
      if (hardBlocksAfter.length > 0) trHardHitUsers++;

      // Checkout opens after enabledAt (deduped orders + explicit checkout_opened events)
      const ordersAfter = userOrders.filter((o) => o.createdAt >= enabledAt);
      const checkoutEventsAfter = userFunnel.checkoutOpens.filter((c) => c.ts >= enabledAt);
      const checkoutOpensCount = Math.max(ordersAfter.length, checkoutEventsAfter.length);

      trCheckoutOpensTotal += checkoutOpensCount;
      if (checkoutOpensCount > 0) trCheckoutOpenUsers++;

      // Payment after limit
      const paidAfterOrder = ordersAfter.find((o) => o.status === "paid");
      const paidAfterLimit = Boolean(
        paidAfterOrder || (paidInfo && paidInfo.paidAt >= enabledAt)
      );
      const revenueFromUser = paidAfterOrder
        ? paidAfterOrder.amount
        : paidAfterLimit && paidInfo
        ? paidInfo.amount
        : 0;

      if (paidAfterLimit) {
        trPaidAfterLimit++;
        trRevenueAfterLimit += revenueFromUser;
      }

      // Did student hit the 3/day hard limit after enabledAt?
      // Earliest timestamp of either hard_limit_blocked or reaching >= 3 Qs on a day >= enabledAt
      const enabledDay = enabledAt.slice(0, 10);
      let hitLimitTs: string | null =
        hardBlocksAfter.length > 0
          ? [...hardBlocksAfter].sort((a, b) => a.ts.localeCompare(b.ts))[0].ts
          : null;

      if (!hitLimitTs) {
        const afterSorted = [...afterEvents].sort((a, b) => a.ts.localeCompare(b.ts));
        const dayCounter = new Map<string, number>();
        for (const ev of afterSorted) {
          if (ev.day < enabledDay) continue;
          const nextCnt = (dayCounter.get(ev.day) ?? 0) + 1;
          dayCounter.set(ev.day, nextCnt);
          if (nextCnt >= item.dailyLimit) {
            hitLimitTs = ev.ts;
            break;
          }
        }
      }

      let returnedAfterLimit: boolean | null = null;
      let statusAfterLimit: "converted" | "returned" | "left" | "monitoring" | "not_hit_yet" =
        "not_hit_yet";

      if (paidAfterLimit) {
        statusAfterLimit = "converted";
      }

      if (hitLimitTs) {
        trHitLimitUsers++;
        const hitDay = hitLimitTs.slice(0, 10);
        const hitTime = new Date(hitLimitTs).getTime();

        // Check if user returned on a strictly later calendar day (visit or active event)
        const allUserDays = new Set<string>([
          ...(activeDaysByUser.get(uid) ?? []),
          ...userFunnel.visits.map((v) => v.day),
        ]);
        const returnedLaterDay = [...allUserDays].some((d) => d > hitDay);
        returnedAfterLimit = returnedLaterDay;

        if (returnedLaterDay) {
          trReturnedAfterLimit++;
          if (!paidAfterLimit) statusAfterLimit = "returned";
        } else if (nowTime - hitTime >= ONE_DAY_MS) {
          trLeftAfterLimit++;
          if (!paidAfterLimit) statusAfterLimit = "left";
        } else {
          if (!paidAfterLimit) statusAfterLimit = "monitoring";
        }
      }

      // Post-assignment retention (returned on 2+ distinct days including/after enabledAt)
      const postAssignDays = new Set<string>();
      for (const d of activeDaysByUser.get(uid) ?? []) {
        if (d >= enabledDay) postAssignDays.add(d);
      }
      for (const v of userFunnel.visits) {
        if (v.day >= enabledDay) postAssignDays.add(v.day);
      }
      if (nowTime - new Date(enabledAt).getTime() >= ONE_DAY_MS || postAssignDays.size > 1) {
        trEvalRetentionUsers++;
        if (postAssignDays.size > 1) trRetainedUsers++;
      }

      return {
        userId: uid,
        name: p?.name ?? uid.slice(0, 8),
        email: p?.email ?? "",
        phone: phoneMap.get(uid) ?? "",
        avatarUrl: p?.avatarUrl ?? "",
        enabledAt,
        source,
        isPaid: Boolean(paidInfo),
        paidAfterLimit,
        revenueAmount: revenueFromUser,
        qsBefore: beforeEvents.length,
        activeDaysBefore: beforeDays.size,
        avgQsPerDayBefore: avgBefore,
        qsAfter: afterEvents.length,
        activeDaysAfter: afterDays.size,
        avgQsPerDayAfter: avgAfter,
        engagementDropPct,
        hardLimitHits: hardBlocksAfter.length,
        modalViews: modalViewsAfter.length,
        checkoutOpens: checkoutOpensCount,
        hitLimitAt: hitLimitTs,
        returnedAfterLimit,
        statusAfterLimit,
        lastSeen: lastSeenByUser.get(uid) ?? enabledAt,
      };
    });

    studentRows.sort((a, b) => b.enabledAt.localeCompare(a.enabledAt));

    // Control group (Exceeded > 3 Q/day NOT put on Hard Limit) baseline metrics
    let ctrlPaid = 0;
    let ctrlRevenue = 0;
    let ctrlCheckoutOpeners = 0;
    let ctrlModalViewUsers = 0;
    let ctrlRetained = 0;
    let ctrlTotalDays = 0;
    let ctrlTotalSolved = 0;

    for (const uid of controlUids) {
      const paidInfo = paidUserMap.get(uid);
      if (paidInfo) {
        ctrlPaid++;
        ctrlRevenue += paidInfo.amount;
      }
      const uOrders = ordersByUser.get(uid) ?? [];
      const uFunnel = funnelByUser.get(uid);
      if (uOrders.length > 0 || (uFunnel?.checkoutOpens.length ?? 0) > 0) {
        ctrlCheckoutOpeners++;
      }
      if ((uFunnel?.modalViews.length ?? 0) > 0) {
        ctrlModalViewUsers++;
      }
      const dCount = activeDaysByUser.get(uid)?.size ?? 0;
      if (dCount > 1) ctrlRetained++;
      const solvedCnt = solvedByUser.get(uid)?.length ?? 0;
      const solvedDaysCnt = userDaySolvedCounts.get(uid)?.size ?? 0;
      ctrlTotalDays += solvedDaysCnt;
      ctrlTotalSolved += solvedCnt;
    }

    const avgBeforeAll =
      trBeforeAvgs.length > 0
        ? Number((trBeforeAvgs.reduce((a, b) => a + b, 0) / trBeforeAvgs.length).toFixed(1))
        : 0;
    const avgAfterAll =
      trAfterAvgs.length > 0
        ? Number((trAfterAvgs.reduce((a, b) => a + b, 0) / trAfterAvgs.length).toFixed(1))
        : 0;
    const overallEngagementDropPct =
      avgBeforeAll > 0 ? Math.round(((avgBeforeAll - avgAfterAll) / avgBeforeAll) * 100) : 0;

    return NextResponse.json({
      treatment: {
        totalUsers: treatmentList.length,
        paidCount: trPaidAfterLimit,
        conversionRatePct:
          treatmentList.length > 0
            ? Math.round((trPaidAfterLimit / treatmentList.length) * 100)
            : 0,
        totalRevenue: trRevenueAfterLimit,
        modalViewsTotal: trModalViewsTotal,
        modalViewUsers: trModalViewUsers,
        hardLimitHitsTotal: trHardHitsTotal,
        hardLimitHitUsers: trHardHitUsers,
        checkoutOpensTotal: trCheckoutOpensTotal,
        checkoutOpenUsers: trCheckoutOpenUsers,
        checkoutOpenRatePct:
          treatmentList.length > 0
            ? Math.round((trCheckoutOpenUsers / treatmentList.length) * 100)
            : 0,
        avgQsPerDayBefore: avgBeforeAll,
        avgQsPerDayAfter: avgAfterAll,
        engagementDropPct: overallEngagementDropPct,
        hitLimitUsers: trHitLimitUsers,
        returnedAfterLimitCount: trReturnedAfterLimit,
        leftAfterLimitCount: trLeftAfterLimit,
        returnAfterLimitPct:
          trHitLimitUsers > 0
            ? Math.round((trReturnedAfterLimit / trHitLimitUsers) * 100)
            : 0,
        leavingRatePct:
          trHitLimitUsers > 0
            ? Math.round((trLeftAfterLimit / trHitLimitUsers) * 100)
            : 0,
        retentionPct:
          trEvalRetentionUsers > 0
            ? Math.round((trRetainedUsers / trEvalRetentionUsers) * 100)
            : 0,
      },
      control: {
        totalUsers: controlUids.length,
        paidCount: ctrlPaid,
        conversionRatePct:
          controlUids.length > 0 ? Math.round((ctrlPaid / controlUids.length) * 100) : 0,
        totalRevenue: ctrlRevenue,
        checkoutOpenUsers: ctrlCheckoutOpeners,
        checkoutOpenRatePct:
          controlUids.length > 0
            ? Math.round((ctrlCheckoutOpeners / controlUids.length) * 100)
            : 0,
        modalViewUsers: ctrlModalViewUsers,
        avgQsPerDay:
          ctrlTotalDays > 0 ? Number((ctrlTotalSolved / ctrlTotalDays).toFixed(1)) : 0,
        retentionPct:
          controlUids.length > 0 ? Math.round((ctrlRetained / controlUids.length) * 100) : 0,
      },
      students: studentRows,
    });
  } catch (err) {
    console.error("[hard-limit/monitor]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
