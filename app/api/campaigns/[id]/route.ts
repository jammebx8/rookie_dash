import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { syncCampaignEngagement, CampaignRecord } from "@/lib/campaignSync";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

/** GET /api/campaigns/[id]  — fetch campaign + full recipient log (auto-syncing sent campaigns) */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const sb = createServerSupabaseClient();

    const { data: campaign, error: campErr } = await sb
      .from("email_campaigns")
      .select("*")
      .eq("id", id)
      .single();

    if (campErr || !campaign) {
      return NextResponse.json({ error: campErr?.message || "Campaign not found." }, { status: 404 });
    }

    const camp = campaign as CampaignRecord;

    // Auto-sync live returned & active counts for sent campaigns
    if (camp.status === "sent" && camp.sent_at) {
      const result = await syncCampaignEngagement(sb, id, { preloadedCampaign: camp });
      return NextResponse.json({
        campaign: result.campaign,
        recipients: result.recipients,
        schemaNeedsMigration: result.schemaNeedsMigration,
      });
    }

    const { data: recipients, error: recErr } = await sb
      .from("campaign_recipients")
      .select("*")
      .eq("campaign_id", id)
      .order("sent_at", { ascending: false })
      .limit(2000);

    if (recErr) throw new Error(recErr.message);

    return NextResponse.json({
      campaign: { ...camp, active_count: camp.active_count ?? 0 },
      recipients: (recipients ?? []).map((r) => ({ ...r, active_at: r.active_at ?? null })),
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
 *   RETURNED (visited site): any analytics_events row after sent_at
 *   ACTIVE (solved a question): attempts, user_activity, test_answers, or solved analytics_events after sent_at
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

    // ── Sync-returned ────────────────────────────────────────────────────────
    if (action === "sync-returned") {
      const { data: campaign, error: campErr } = await sb
        .from("email_campaigns")
        .select("*")
        .eq("id", id)
        .single();

      if (campErr || !campaign) {
        return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
      }
      if (!campaign.sent_at) {
        return NextResponse.json({ error: "Campaign has not been sent yet." }, { status: 400 });
      }

      const result = await syncCampaignEngagement(sb, id, {
        preloadedCampaign: campaign as CampaignRecord,
        forceUpdate: true,
      });

      return NextResponse.json({
        success: true,
        returnedCount: result.returnedCount,
        activeCount: result.activeCount,
        totalRecipients: result.totalRecipients,
        campaign: result.campaign,
        schemaNeedsMigration: result.schemaNeedsMigration,
        ...(result.debug ? { debug: result.debug } : {}),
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
