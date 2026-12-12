import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchAllAuthUsers } from "@/lib/activity";
import { syncCampaignEngagement, CampaignRecord } from "@/lib/campaignSync";

export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns
 * Returns all campaigns ordered by created_at desc (and syncs recent sent campaigns).
 *
 * POST /api/campaigns
 * Creates a new campaign record.
 * Body: { name, subject, htmlBody, plainBody, adminPassword }
 */

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

export async function GET() {
  try {
    const sb = createServerSupabaseClient();
    const { data, error } = await sb
      .from("email_campaigns")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) throw new Error(error.message);

    const campaigns = (data ?? []) as CampaignRecord[];
    const sentToSync = campaigns.filter((c) => c.status === "sent" && !!c.sent_at).slice(0, 10);

    if (sentToSync.length > 0) {
      const authUsers = await fetchAllAuthUsers(sb);
      const syncedById = new Map<string, CampaignRecord & { active_count: number }>();

      await Promise.all(
        sentToSync.map(async (c) => {
          try {
            const res = await syncCampaignEngagement(sb, c.id, {
              preloadedCampaign: c,
              preloadedAuthUsers: authUsers,
            });
            syncedById.set(c.id, res.campaign);
          } catch (syncErr) {
            console.error(`[campaigns GET] sync failed for ${c.id}:`, syncErr);
          }
        })
      );

      const merged = campaigns.map((c) => syncedById.get(c.id) ?? { ...c, active_count: c.active_count ?? 0 });
      return NextResponse.json({ campaigns: merged });
    }

    return NextResponse.json({
      campaigns: campaigns.map((c) => ({ ...c, active_count: c.active_count ?? 0 })),
    });
  } catch (err) {
    console.error("[campaigns GET]", err);
    return NextResponse.json({ error: String(err), campaigns: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { name, subject, htmlBody, plainBody, adminPassword, bannerUrl } = body;

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }
    if (!name?.trim()) return NextResponse.json({ error: "Campaign name is required." }, { status: 400 });
    if (!subject?.trim()) return NextResponse.json({ error: "Email subject is required." }, { status: 400 });
    if (!htmlBody?.trim()) return NextResponse.json({ error: "Email HTML body is required." }, { status: 400 });

    const sb = createServerSupabaseClient();
    const { data, error } = await sb
      .from("email_campaigns")
      .insert({
        name: name.trim(),
        subject: subject.trim(),
        html_body: htmlBody.trim(),
        plain_body: (plainBody ?? "").trim(),
        banner_url: (bannerUrl ?? "").trim() || null,
        status: "draft",
        sent_count: 0,
        delivered_count: 0,
        failed_count: 0,
        opened_count: 0,
        returned_count: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true, campaign: data });
  } catch (err) {
    console.error("[campaigns POST]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
