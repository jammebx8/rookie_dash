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
 *   RETURNED (visited site): any analytics_events row (all event types) after sent_at
 *   ACTIVE (solved a question): attempts or user_activity row after sent_at
 *
 *   IDs are resolved from email → real auth UUID to fix any stored ID mismatch.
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

      // 2. Load all sent/dry_run recipient rows
      const { data: recipientRows, error: recErr } = await sb
        .from("campaign_recipients")
        .select("user_id, email")
        .eq("campaign_id", id)
        .in("status", ["sent", "dry_run"]);

      if (recErr) throw new Error(`Loading recipients failed: ${recErr.message}`);
      if (!recipientRows || recipientRows.length === 0) {
        return NextResponse.json({
          success: true, returnedCount: 0, activeCount: 0,
          debug: "no sent recipient rows in campaign_recipients",
        });
      }

      // 3. Resolve email → real auth UUID
      //    The stored user_id may differ from the UUID that analytics_events /
      //    attempts actually use. Looking up by email guarantees we get the
      //    correct UUID regardless of what was stored during send.
      const emails = [...new Set(
        recipientRows.map((r) => ((r.email as string) ?? "").toLowerCase()).filter(Boolean)
      )];

      // listUsers returns up to 1000 per page — page through if needed
      let authPage = 1;
      const allAuthUsers: Array<{ id: string; email?: string }> = [];
      while (true) {
        const { data: authData } = await sb.auth.admin.listUsers({ page: authPage, perPage: 1000 });
        const batch = authData?.users ?? [];
        allAuthUsers.push(...batch);
        if (batch.length < 1000) break;
        authPage++;
      }

      const emailToAuthId = new Map<string, string>();
      allAuthUsers.forEach((u) => {
        if (u.email) emailToAuthId.set(u.email.toLowerCase(), u.id);
      });

      // Build canonical user IDs: real auth UUID where known, stored ID as fallback
      const canonicalIds: string[] = [];
      // Map: stored user_id → canonical auth UUID (for updating recipient rows)
      const storedToCanonical = new Map<string, string>();

      recipientRows.forEach((r) => {
        const email = ((r.email as string) ?? "").toLowerCase();
        const stored = r.user_id as string;
        const real = emailToAuthId.get(email);
        const canonical = real ?? stored;
        if (canonical) {
          canonicalIds.push(canonical);
          storedToCanonical.set(stored, canonical);
        }
      });

      const userIds = [...new Set(canonicalIds.filter((v) => v && v.length > 10))];

      if (userIds.length === 0) {
        return NextResponse.json({
          success: true, returnedCount: 0, activeCount: 0,
          debug: "could not resolve any user IDs — check that emails match auth.users",
        });
      }

      // 4. Query activity in chunks of 50 (safe PostgREST URL length)
      const CHUNK = 50;
      const returnedIds = new Set<string>(); // visited site (any analytics_events)
      const activeIds   = new Set<string>(); // solved a question

      for (let i = 0; i < userIds.length; i += CHUNK) {
        const chunk = userIds.slice(i, i + CHUNK);

        const [aeRes, attRes, uaRes] = await Promise.all([
          // RETURNED: any analytics_events row — includes website_visit, page_view, etc.
          sb.from("analytics_events")
            .select("student_id")
            .in("student_id", chunk)
            .gt("ts", sentAt)
            .limit(500),

          // ACTIVE: answered a question (attempts table)
          sb.from("attempts")
            .select("student_id")
            .in("student_id", chunk)
            .gt("created_at", sentAt)
            .limit(500),

          // ACTIVE: answered a question (user_activity table, different user_id col)
          sb.from("user_activity")
            .select("user_id")
            .in("user_id", chunk)
            .gt("answered_at", sentAt)
            .limit(500),
        ]);

        (aeRes.data  ?? []).forEach((r) => { if (r.student_id) returnedIds.add(r.student_id); });
        (attRes.data ?? []).forEach((r) => { if (r.student_id) activeIds.add(r.student_id); });
        (uaRes.data  ?? []).forEach((r) => { if (r.user_id)    activeIds.add(r.user_id); });
      }

      // Active users are also returned
      activeIds.forEach((uid) => returnedIds.add(uid));

      const returnedCount = returnedIds.size;
      const activeCount   = activeIds.size;
      const now = new Date().toISOString();

      // 5. Write returned_at / active_at back to campaign_recipients rows.
      //    Match on user_id OR on email because stored IDs may differ.
      //    Build sets of STORED IDs that correspond to returned/active canonical IDs.
      const returnedStoredIds = [...storedToCanonical.entries()]
        .filter(([, canon]) => returnedIds.has(canon))
        .map(([stored]) => stored);
      const activeStoredIds = [...storedToCanonical.entries()]
        .filter(([, canon]) => activeIds.has(canon))
        .map(([stored]) => stored);

      // Also include the canonical IDs themselves in case stored_id === canonical
      const returnedAllIds = [...new Set([...returnedStoredIds, ...returnedIds])];
      const activeAllIds   = [...new Set([...activeStoredIds,   ...activeIds])];

      for (let i = 0; i < returnedAllIds.length; i += CHUNK) {
        await sb.from("campaign_recipients")
          .update({ returned_at: now })
          .eq("campaign_id", id)
          .in("user_id", returnedAllIds.slice(i, i + CHUNK));
      }
      for (let i = 0; i < activeAllIds.length; i += CHUNK) {
        await sb.from("campaign_recipients")
          .update({ active_at: now })
          .eq("campaign_id", id)
          .in("user_id", activeAllIds.slice(i, i + CHUNK));
      }

      // 6. Update campaign aggregate counts
      const { data: updatedCampaign, error: updErr } = await sb
        .from("email_campaigns")
        .update({ returned_count: returnedCount, active_count: activeCount, updated_at: now })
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
