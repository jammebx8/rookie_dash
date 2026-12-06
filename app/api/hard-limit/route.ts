import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      userId,
      userIds,
      enable = true,
      dailyLimit = 3,
      source = "admin_dashboard",
      adminPassword,
    } = body as {
      userId?: string;
      userIds?: string[];
      enable?: boolean;
      dailyLimit?: number;
      source?: string;
      adminPassword?: string;
    };

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password" }, { status: 401 });
    }

    const targets = Array.isArray(userIds) && userIds.length > 0
      ? [...new Set(userIds.filter(Boolean))]
      : userId
      ? [userId]
      : [];

    if (targets.length === 0) {
      return NextResponse.json({ error: "userId or userIds is required" }, { status: 400 });
    }

    const sb = createServerSupabaseClient();
    const nowIso = new Date().toISOString();
    const limitNum = Math.max(1, Number(dailyLimit) || 3);

    const results: { userId: string; ok: boolean; error?: string }[] = [];
    const analyticsRows: Array<Record<string, unknown>> = [];

    for (const uid of targets) {
      try {
        const { data: userData, error: fetchErr } = await sb.auth.admin.getUserById(uid);
        if (fetchErr || !userData.user) {
          results.push({ userId: uid, ok: false, error: fetchErr?.message || "User not found" });
          continue;
        }

        const existingMeta = (userData.user.app_metadata as Record<string, unknown>) || {};
        const prevHl = (existingMeta.hard_limit as Record<string, unknown> | undefined) || {};

        const nextHl = enable
          ? {
              enabled: true,
              daily_limit: limitNum,
              enabled_at: prevHl.enabled === true && prevHl.enabled_at ? prevHl.enabled_at : nowIso,
              disabled_at: null,
              source,
            }
          : {
              ...prevHl,
              enabled: false,
              disabled_at: nowIso,
              source,
            };

        const { error: updateErr } = await sb.auth.admin.updateUserById(uid, {
          app_metadata: {
            ...existingMeta,
            hard_limit: nextHl,
          },
        });

        if (updateErr) {
          results.push({ userId: uid, ok: false, error: updateErr.message });
          continue;
        }

        results.push({ userId: uid, ok: true });
        analyticsRows.push({
          student_id: uid,
          event_name: enable ? "hard_limit_assigned" : "hard_limit_removed",
          feature: "admin_experiment",
          metadata: {
            source,
            daily_limit: limitNum,
            enabled: Boolean(enable),
          },
        });
      } catch (err) {
        results.push({ userId: uid, ok: false, error: String(err) });
      }
    }

    if (analyticsRows.length > 0) {
      try {
        await sb.from("analytics_events").insert(analyticsRows);
      } catch (e) {
        console.warn("[hard-limit] analytics log warning:", e);
      }
    }

    const successCount = results.filter((r) => r.ok).length;
    if (successCount === 0) {
      return NextResponse.json(
        { error: results[0]?.error || "Failed to update hard limit", results },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      enabled: Boolean(enable),
      dailyLimit: limitNum,
      updatedCount: successCount,
      results,
    });
  } catch (err) {
    console.error("[hard-limit POST]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const proxyReq = new NextRequest(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify({ ...body, enable: false }),
    });
    return POST(proxyReq);
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
