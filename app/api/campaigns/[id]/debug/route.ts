import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

/**
 * GET /api/campaigns/[id]/debug?adminPassword=xxx
 *
 * Returns raw diagnostic data to trace the sync-returned pipeline:
 * - campaign record (id, sent_at, status)
 * - first 10 campaign_recipients rows (user_id, status, returned_at)
 * - for each of those user_ids: attempts rows after sent_at, analytics_events rows after sent_at
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const adminPassword = searchParams.get("adminPassword") ?? "";

  if (!adminPassword || adminPassword !== ADMIN_SECRET) {
    return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
  }

  const sb = createServerSupabaseClient();

  // 1. Load campaign
  const { data: campaign, error: campErr } = await sb
    .from("email_campaigns")
    .select("id, name, status, sent_at, sent_count, returned_count")
    .eq("id", id)
    .single();

  if (campErr) return NextResponse.json({ error: campErr.message }, { status: 500 });

  const sentAt = campaign.sent_at as string | null;

  // 2. Load first 10 sent recipients
  const { data: recipients, error: recErr } = await sb
    .from("campaign_recipients")
    .select("id, user_id, email, status, returned_at, sent_at")
    .eq("campaign_id", id)
    .eq("status", "sent")
    .limit(10);

  if (recErr) return NextResponse.json({ error: recErr.message }, { status: 500 });

  const sampleUserIds = (recipients ?? []).map((r) => r.user_id as string).filter(Boolean);

  // 3. For the sample user_ids, check attempts after sent_at
  const attemptsCheck = sentAt && sampleUserIds.length > 0
    ? await sb
        .from("attempts")
        .select("student_id, created_at")
        .in("student_id", sampleUserIds)
        .gt("created_at", sentAt)
        .limit(50)
    : { data: [], error: null };

  // 4. Check analytics_events after sent_at (non-passive events)
  const analyticsCheck = sentAt && sampleUserIds.length > 0
    ? await sb
        .from("analytics_events")
        .select("student_id, event_name, ts")
        .in("student_id", sampleUserIds)
        .gt("ts", sentAt)
        .not("event_name", "in", "(website_visit,page_view,page_leave,session_started,session_ended)")
        .limit(50)
    : { data: [], error: null };

  // 5. Also check user_activity after sent_at (uses user_id not student_id)
  const userActivityCheck = sentAt && sampleUserIds.length > 0
    ? await sb
        .from("user_activity")
        .select("user_id, answered_at")
        .in("user_id", sampleUserIds)
        .gt("answered_at", sentAt)
        .limit(50)
    : { data: [], error: null };

  // 6. Check raw attempts count for these users regardless of date (sanity check)
  const attemptsAnyTime = sampleUserIds.length > 0
    ? await sb
        .from("attempts")
        .select("student_id, created_at")
        .in("student_id", sampleUserIds)
        .order("created_at", { ascending: false })
        .limit(10)
    : { data: [], error: null };

  return NextResponse.json({
    campaign,
    sentAt,
    recipientCount: recipients?.length ?? 0,
    sampleRecipients: recipients ?? [],
    sampleUserIds,
    attemptsAfterSentAt: {
      count: attemptsCheck.data?.length ?? 0,
      rows: attemptsCheck.data,
      error: attemptsCheck.error,
    },
    analyticsAfterSentAt: {
      count: analyticsCheck.data?.length ?? 0,
      rows: analyticsCheck.data,
      error: analyticsCheck.error,
    },
    userActivityAfterSentAt: {
      count: userActivityCheck.data?.length ?? 0,
      rows: userActivityCheck.data,
      error: userActivityCheck.error,
    },
    attemptsAnyTime: {
      count: attemptsAnyTime.data?.length ?? 0,
      rows: attemptsAnyTime.data,
      error: attemptsAnyTime.error,
    },
    diagnosis: {
      campaignHasSentAt: !!sentAt,
      recipientsFound: (recipients ?? []).length,
      anyAttemptsAfter: (attemptsCheck.data?.length ?? 0) > 0,
      anyAnalyticsAfter: (analyticsCheck.data?.length ?? 0) > 0,
      anyActivityAfter: (userActivityCheck.data?.length ?? 0) > 0,
      anyAttemptsEver: (attemptsAnyTime.data?.length ?? 0) > 0,
    },
  });
}
