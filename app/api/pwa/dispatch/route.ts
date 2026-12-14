import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { dispatchDailyPwaNotifications } from "@/lib/pwaDispatch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      adminPassword?: string;
      dryRun?: boolean;
      limit?: number;
    };

    if (!body.adminPassword || body.adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }

    const sb = createServerSupabaseClient();
    const summary = await dispatchDailyPwaNotifications(sb, {
      dryRun: Boolean(body.dryRun),
      limit: body.limit,
    });
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Dispatch failed" },
      { status: 500 }
    );
  }
}
