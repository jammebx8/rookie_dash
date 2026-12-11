import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

/** GET /api/campaigns/[id]  — fetch a single campaign with its recipient log */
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
 * Two modes (determined by body):
 *   1. action="sync-returned"  — counts how many sent recipients have activity after sent_at
 *   2. (default)               — arbitrary field update (admin password required)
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
      // Load campaign to get sent_at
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

      // Get all successfully sent recipient emails for this campaign
      const { data: recipientRows } = await sb
        .from("campaign_recipients")
        .select("id, user_id, email")
        .eq("campaign_id", id)
        .eq("status", "sent");

      if (!recipientRows || recipientRows.length === 0) {
        return NextResponse.json({ success: true, returnedCount: 0, campaign: null });
      }

      const userIds = recipientRows.map((r) => r.user_id as string).filter(Boolean);

      // Both real activity tables use "student_id" — not "user_id"
      // analytics_events: student_id, ts
      // attempts:         student_id, created_at
      const [evtRes, attRes] = await Promise.all([
        sb
          .from("analytics_events")
          .select("student_id")
          .in("student_id", userIds)
          .gt("ts", sentAt)
          .limit(10000),
        sb
          .from("attempts")
          .select("student_id")
          .in("student_id", userIds)
          .gt("created_at", sentAt)
          .limit(10000),
      ]);

      const returnedUserIds = new Set<string>();
      (evtRes.data ?? []).forEach((r) => { if (r.student_id) returnedUserIds.add(r.student_id); });
      (attRes.data ?? []).forEach((r) => { if (r.student_id) returnedUserIds.add(r.student_id); });

      const returnedCount = returnedUserIds.size;
      const returnedAt = new Date().toISOString();

      // Mark returned_at on each returned recipient row
      if (returnedUserIds.size > 0) {
        await sb
          .from("campaign_recipients")
          .update({ returned_at: returnedAt })
          .eq("campaign_id", id)
          .in("user_id", [...returnedUserIds]);
      }

      // Update aggregate on the campaign
      const { data: updatedCampaign, error: updErr } = await sb
        .from("email_campaigns")
        .update({ returned_count: returnedCount, updated_at: returnedAt })
        .eq("id", id)
        .select()
        .single();

      if (updErr) throw new Error(updErr.message);

      return NextResponse.json({
        success: true,
        returnedCount,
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

/** DELETE /api/campaigns/[id]  — delete a draft campaign */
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
