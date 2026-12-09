import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { MAX_TRIAL_ACTIVE_DAYS, resolveDashUserTier } from "@/lib/tierHelpers";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = await req.json();
    const { targetTier, adminPassword } = body as {
      targetTier?: "trial" | "free";
      adminPassword?: string;
    };

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password" }, { status: 401 });
    }

    if (!id) {
      return NextResponse.json({ error: "Missing user ID" }, { status: 400 });
    }

    if (targetTier !== "trial" && targetTier !== "free") {
      return NextResponse.json(
        { error: "targetTier must be 'trial' or 'free'" },
        { status: 400 },
      );
    }

    const sb = createServerSupabaseClient();
    const { data: userData, error: userErr } = await sb.auth.admin.getUserById(id);
    if (userErr || !userData.user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const user = userData.user;
    const existingMeta = ((user.app_metadata ?? {}) as Record<string, unknown>);
    const existingTier = ((existingMeta.rookie_tier ?? {}) as Record<string, unknown>);
    const nowIso = new Date().toISOString();

    const nextRookieTier =
      targetTier === "trial"
        ? {
            mode: "trial",
            trial_started_at: (existingTier.trial_started_at as string | undefined) ?? nowIso,
            active_days: [],
            max_trial_days: MAX_TRIAL_ACTIVE_DAYS,
            admin_override_mode: "trial",
            admin_updated_at: nowIso,
          }
        : {
            ...existingTier,
            mode: "free",
            max_trial_days: MAX_TRIAL_ACTIVE_DAYS,
            admin_override_mode: "free",
            admin_updated_at: nowIso,
          };

    const { error: updateErr } = await sb.auth.admin.updateUserById(id, {
      app_metadata: {
        ...existingMeta,
        rookie_tier: nextRookieTier,
      },
    });

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    // Best-effort sync to public.user_trial_state if table exists
    try {
      await sb.from("user_trial_state").upsert(
        {
          user_id: id,
          mode: targetTier,
          trial_started_at: nextRookieTier.trial_started_at ?? null,
          active_days: Array.isArray(nextRookieTier.active_days) ? nextRookieTier.active_days : [],
          max_trial_days: MAX_TRIAL_ACTIVE_DAYS,
          updated_at: nowIso,
        },
        { onConflict: "user_id" },
      );
    } catch {
      // Optional table
    }

    const tierInfo = resolveDashUserTier(false, { ...existingMeta, rookie_tier: nextRookieTier });
    return NextResponse.json({
      success: true,
      userId: id,
      tierInfo,
    });
  } catch (err) {
    console.error("[admin/users/id/tier]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
