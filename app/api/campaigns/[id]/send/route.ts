import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import nodemailer from "nodemailer";

export const dynamic = "force-dynamic";
// Email sends can take a while for large batches
export const maxDuration = 300; // 5 minutes

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";
const FROM_EMAIL = process.env.CAMPAIGN_FROM_EMAIL || "dhruvpathak2006@gmail.com";
const FROM_NAME = process.env.CAMPAIGN_FROM_NAME || "Rookie";
const DELAY_MS = 2500; // ms between sends to stay within Gmail limits

/** Personalise the HTML body by replacing {{name}} placeholders */
function personalise(html: string, plain: string, name: string): { html: string; plain: string } {
  const safeName = name.replace(/[<>&"']/g, (c) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c] ?? c)
  );
  return {
    html: html.replaceAll("{{name}}", safeName).replaceAll("{{NAME}}", safeName.toUpperCase()),
    plain: plain.replaceAll("{{name}}", name).replaceAll("{{NAME}}", name.toUpperCase()),
  };
}

/**
 * POST /api/campaigns/[id]/send
 *
 * Body:
 *   adminPassword  – required
 *   recipients     – array of { userId, email, name }
 *   dryRun         – boolean (default false); if true, logs without sending
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body = await req.json();
    const { adminPassword, recipients, dryRun = false } = body as {
      adminPassword: string;
      recipients: Array<{ userId: string; email: string; name: string }>;
      dryRun?: boolean;
    };

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }
    if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
      return NextResponse.json({ error: "No recipients provided." }, { status: 400 });
    }

    const sb = createServerSupabaseClient();

    // Load campaign
    const { data: campaign, error: campaignErr } = await sb
      .from("email_campaigns")
      .select("*")
      .eq("id", id)
      .single();

    if (campaignErr || !campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    if (campaign.status === "sending") {
      return NextResponse.json({ error: "Campaign is already sending." }, { status: 409 });
    }

    // Mark as sending
    await sb
      .from("email_campaigns")
      .update({ status: "sending", updated_at: new Date().toISOString() })
      .eq("id", id);

    // Build SMTP transporter (Gmail App Password)
    const gmailPassword = process.env.GMAIL_APP_PASSWORD;
    if (!gmailPassword && !dryRun) {
      await sb
        .from("email_campaigns")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", id);
      return NextResponse.json(
        { error: "GMAIL_APP_PASSWORD env variable is not set." },
        { status: 500 }
      );
    }

    const transporter = dryRun
      ? null
      : nodemailer.createTransport({
          host: "smtp.gmail.com",
          port: 587,
          secure: false,
          auth: { user: FROM_EMAIL, pass: gmailPassword },
        });

    let sentCount = 0;
    let failedCount = 0;
    const recipientRows: Array<{
      campaign_id: string;
      user_id: string;
      email: string;
      name: string;
      status: "sent" | "failed" | "dry_run";
      error_msg: string | null;
      sent_at: string;
    }> = [];

    const htmlTemplate = campaign.html_body as string;
    const plainTemplate = (campaign.plain_body as string) || "";

    for (const recipient of recipients) {
      const { html, plain } = personalise(htmlTemplate, plainTemplate, recipient.name || "there");

      if (dryRun) {
        recipientRows.push({
          campaign_id: id,
          user_id: recipient.userId,
          email: recipient.email,
          name: recipient.name,
          status: "dry_run",
          error_msg: null,
          sent_at: new Date().toISOString(),
        });
        sentCount++;
        continue;
      }

      try {
        await transporter!.sendMail({
          from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
          to: recipient.email,
          subject: campaign.subject as string,
          text: plain,
          html,
        });
        sentCount++;
        recipientRows.push({
          campaign_id: id,
          user_id: recipient.userId,
          email: recipient.email,
          name: recipient.name,
          status: "sent",
          error_msg: null,
          sent_at: new Date().toISOString(),
        });
      } catch (err) {
        failedCount++;
        recipientRows.push({
          campaign_id: id,
          user_id: recipient.userId,
          email: recipient.email,
          name: recipient.name,
          status: "failed",
          error_msg: String(err),
          sent_at: new Date().toISOString(),
        });
      }

      // Throttle to avoid Gmail rate limits
      if (!dryRun) {
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
    }

    // Persist recipient log in batches of 100
    if (recipientRows.length > 0) {
      for (let i = 0; i < recipientRows.length; i += 100) {
        await sb.from("campaign_recipients").insert(recipientRows.slice(i, i + 100));
      }
    }

    // Update campaign stats
    const sentAt = dryRun ? null : new Date().toISOString();
    await sb
      .from("email_campaigns")
      .update({
        status: dryRun ? "draft" : "sent",
        sent_count: sentCount,
        failed_count: failedCount,
        sent_at: sentAt,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    return NextResponse.json({
      success: true,
      dryRun,
      sentCount,
      failedCount,
      total: recipients.length,
    });
  } catch (err) {
    console.error("[campaigns/[id]/send POST]", err);
    // Try to reset campaign status on hard failure
    try {
      const sb = createServerSupabaseClient();
      await sb
        .from("email_campaigns")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", id);
    } catch {}
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
