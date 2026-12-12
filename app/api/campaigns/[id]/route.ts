import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

/** GET /api/campaigns/[id]  — fetch campaign + full recipient log */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const sb = createServerSupabaseClient();

    const [campaignRes, recipientsRes] = await Promise.all([
      sb.from("email_campaigns").select("*").eq("id", id).single(),
      sb
        .from("campaign_recipients")
        .select("*")
        .eq("campaign_id", id)
        .order("sent_at", { ascending: false })
        .limit(2000),
    ]);

    if (campaignRes.error) throw new Error(campaignRes.error.message);

    return NextResponse.json({
      campaign: campaignRes.data,
      recipients: recipientsRes.data ?? [],
    });
  } catch (err) {
    console.error("[campaigns/[id] GET]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

/**
 * PATCH /api/campaigns/[id]
 *
 * action="sync-returned"
 *   Counts two separate signals for every sent recipient:
 *
 *   RETURNED (visited website):
 *     Any row in analytics_events with student_id = user_id AND ts > sent_at
 *     This includes website_visit, page_view, session_started — all of them.
 *     "They opened the app / visited the site."
 *
 *   ACTIVE (solved a question):
 *     Any row in attempts (student_id, created_at > sent_at)
 *     OR user_activity (user_id, answered_at > sent_at)
 *     "They actually practised."
 *
 * Updates:
 *   email_campaigns.returned_count  = # returned users
 *   email_campaigns.active_count    = # active users
 *   campaign_recipients.returned_at = timestamp for returned users
 *   campaign_recipients.active_at   = timestamp for active users
 *
 * (default) — arbitrary field update
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await req.json();
    const { adminPassword, action, ...fields } = body;

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }

    const sb = createServerSupabaseClient();

    // ── Sync-returned mode ───────────────────────────────────────────────────
    if (action === "sync-returned") {
      // 1. Load campaign
      const { data: campaign, error: campErr } = await sb
        .from("email_campaigns")
        .select("sent_at, status")
        .eq("id", id)
        .single();

      if (campErr || !campaign) {
        return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
      }
      if (!campaign.sent_at) {
        return NextResponse.json({ error: "Campaign has not been sent yet." }, { status: 400 });
      }

      const sentAt = campaign.sent_at as string;

      // 2. Load all sent recipients
      const { data: recipientRows, error: recErr } = await sb
        .from("campaign_recipients")
        .select("id, user_id, email")
        .eq("campaign_id", id)
        .in("status", ["sent", "dry_run"]);

      if (recErr) throw new Error(`Loading recipients failed: ${recErr.message}`);
      if (!recipientRows || recipientRows.length === 0) {
        return NextResponse.json({
          success: true,
          returnedCount: 0,
          activeCount: 0,
          debug: "no sent recipient rows found in campaign_recipients",
        });
      }

      // Deduplicate user IDs
      const userIds = [...new Set(
        recipientRows.map((r) => r.user_id as string).filter((v) => v && v.length > 10)
      )];

      if (userIds.length === 0) {
        return NextResponse.json({
          success: true,
          returnedCount: 0,
          activeCount: 0,
          debug: "user_id is blank on all recipient rows — IDs were not saved during send",
        });
      }

      // 3. Query in chunks of 50 (safe URL length for Supabase PostgREST)
      const CHUNK = 50;
      // returned = visited the website/app (any analytics_events row)
      const returnedUserIds = new Set<string>();
      // active   = solved a question (attempts or user_activity)
      const activeUserIds = new Set<string>();

      for (let i = 0; i < userIds.length; i += CHUNK) {
        const chunk = userIds.slice(i, i + CHUNK);

        const [aeRes, attRes, actRes] = await Promise.all([
          // ── RETURNED: ANY analytics_events row after sent_at ──────────────
          // Includes website_visit, page_view, session_started etc.
          // If the student opened the app or website, they appear here.
          sb
            .from("analytics_events")
            .select("student_id")
            .in("student_id", chunk)
            .gt("ts", sentAt)
            .limit(500),

          // ── ACTIVE: answered a question via attempts table ─────────────────
          sb
            .from("attempts")
            .select("student_id")
            .in("student_id", chunk)
            .gt("created_at", sentAt)
            .limit(500),

          // ── ACTIVE: answered a question via user_activity table ───────────
          sb
            .from("user_activity")
            .select("user_id")
            .in("user_id", chunk)
            .gt("answered_at", sentAt)
            .limit(500),
        ]);

        (aeRes.data ?? []).forEach((r) => { if (r.student_id) returnedUserIds.add(r.student_id); });
        (attRes.data ?? []).forEach((r) => { if (r.student_id) activeUserIds.add(r.student_id); });
        (actRes.data ?? []).forEach((r) => { if (r.user_id) activeUserIds.add(r.user_id); });
      }

      // Active users are also returned (they visited AND practised)
      activeUserIds.forEach((uid) => returnedUserIds.add(uid));

      const returnedCount = returnedUserIds.size;
      const activeCount = activeUserIds.size;
      const now = new Date().toISOString();

      // 4. Write returned_at and active_at back to campaign_recipients rows
      const returnedArr = [...returnedUserIds];
      const activeArr   = [...activeUserIds];

      for (let i = 0; i < returnedArr.length; i += CHUNK) {
        await sb
          .from("campaign_recipients")
          .update({ returned_at: now })
          .eq("campaign_id", id)
          .in("user_id", returnedArr.slice(i, i + CHUNK));
      }

      for (let i = 0; i < activeArr.length; i += CHUNK) {
        await sb
          .from("campaign_recipients")
          .update({ active_at: now })
          .eq("campaign_id", id)
          .in("user_id", activeArr.slice(i, i + CHUNK));
      }

      // 5. Update aggregate counts on the campaign
      const { data: updatedCampaign, error: updErr } = await sb
        .from("email_campaigns")
        .update({
          returned_count: returnedCount,
          active_count: activeCount,
          updated_at: now,
        })
        .eq("id", id)
        .select()
        .single();

      if (updErr) throw new Error(updErr.message);

      return NextResponse.json({
        success: true,
        returnedCount,
        activeCount,
        totalRecipients: userIds.length,
        campaign: updatedCampaign,
      });
    }

    // ── Generic field update ─────────────────────────────────────────────────
    const { data, error } = await sb
      .from("email_campaigns")
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, campaign: data });
  } catch (err) {
    console.error("[campaigns/[id] PATCH]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

/** DELETE /api/campaigns/[id] */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await req.json();

    if (!body.adminPassword || body.adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }

    const sb = createServerSupabaseClient();
    await sb.from("campaign_recipients").delete().eq("campaign_id", id);
    const { error } = await sb.from("email_campaigns").delete().eq("id", id);
    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[campaigns/[id] DELETE]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
