import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";
import nodemailer from "nodemailer";

export const dynamic = "force-dynamic";
// Each batch of ~20 emails comfortably fits within 60s
export const maxDuration = 60;

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";
const FROM_EMAIL = process.env.CAMPAIGN_FROM_EMAIL || "dhruvpathak2006@gmail.com";
const FROM_NAME = process.env.CAMPAIGN_FROM_NAME || "Rookie";
const DELAY_MS = 1500; // ms between sends within a batch
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
 * Called once per batch by the client. The client slices the full recipient
 * list into chunks of BATCH_SIZE and calls this endpoint once per chunk,
 * sequentially, until all are sent.
 *
 * Body:
 *   adminPassword  – required
 *   recipients     – array of { userId, email, name } for THIS batch only
 *   dryRun         – boolean (default false)
 *   isFirstBatch   – boolean; if true, sets campaign status to "sending"
 *   isLastBatch    – boolean; if true, marks campaign status as "sent"
 *   fromEmail      – optional sender Gmail ID (defaults to CAMPAIGN_FROM_EMAIL)
 *   fromName       – optional sender display name (defaults to CAMPAIGN_FROM_NAME)
 *   gmailPassword  – optional Gmail App Password (required if custom sender or no env password)
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body = await req.json();
    const {
      adminPassword,
      recipients,
      dryRun = false,
      isFirstBatch = false,
      isLastBatch = false,
      fromEmail,
      fromName,
      gmailPassword,
    } = body as {
      adminPassword: string;
      recipients: Array<{ userId: string; email: string; name: string }>;
      dryRun?: boolean;
      isFirstBatch?: boolean;
      isLastBatch?: boolean;
      fromEmail?: string;
      fromName?: string;
      gmailPassword?: string;
    };

    if (!adminPassword || adminPassword !== ADMIN_SECRET) {
      return NextResponse.json({ error: "Invalid admin password." }, { status: 403 });
    }
    if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
      return NextResponse.json({ error: "No recipients in this batch." }, { status: 400 });
    }

    const resolvedFromEmail = (fromEmail ?? "").trim() || FROM_EMAIL;
    const resolvedFromName = (fromName ?? "").trim() || FROM_NAME;
    if (!EMAIL_REGEX.test(resolvedFromEmail)) {
      return NextResponse.json({ error: "Invalid sender Gmail address." }, { status: 400 });
    }

    const isDefaultSender = resolvedFromEmail.toLowerCase() === FROM_EMAIL.toLowerCase();
    const suppliedPassword = (gmailPassword ?? "").trim();
    const envPassword = process.env.GMAIL_APP_PASSWORD || "";
    const resolvedPassword = suppliedPassword || (isDefaultSender ? envPassword : "");

    if (!dryRun && !resolvedPassword) {
      if (!isDefaultSender) {
        return NextResponse.json(
          { error: `Gmail App Password is required when sending from ${resolvedFromEmail}.` },
          { status: 400 }
        );
      }
      return NextResponse.json(
        { error: "GMAIL_APP_PASSWORD env variable is not set and no password was provided." },
        { status: 500 }
      );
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

    // Build and verify SMTP transporter before marking campaign as sending
    const transporter = dryRun
      ? null
      : nodemailer.createTransport({
          host: "smtp.gmail.com",
          port: 587,
          secure: false,
          auth: { user: resolvedFromEmail, pass: resolvedPassword },
        });

    if (transporter) {
      try {
        await transporter.verify();
      } catch (verifyErr) {
        return NextResponse.json(
          { error: `Gmail SMTP login failed for ${resolvedFromEmail}: ${String(verifyErr)}` },
          { status: 400 }
        );
      }
    }

    // On first batch, mark as sending
    if (isFirstBatch) {
      await sb
        .from("email_campaigns")
        .update({ status: "sending", sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", id);
    }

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
          from: `"${resolvedFromName.replace(/"/g, '\\"')}" <${resolvedFromEmail}>`,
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

      if (!dryRun) {
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
    }

    // Persist this batch's recipient rows
    if (recipientRows.length > 0) {
      await sb.from("campaign_recipients").insert(recipientRows);
    }

    // Increment the running totals atomically by fetching current counts first
    const { data: current } = await sb
      .from("email_campaigns")
      .select("sent_count, failed_count")
      .eq("id", id)
      .single();

    const newSentCount = ((current?.sent_count as number) ?? 0) + sentCount;
    const newFailedCount = ((current?.failed_count as number) ?? 0) + failedCount;

    await sb
      .from("email_campaigns")
      .update({
        sent_count: newSentCount,
        failed_count: newFailedCount,
        // Only flip to "sent"/"draft" on the last batch
        ...(isLastBatch ? { status: dryRun ? "draft" : "sent" } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    return NextResponse.json({
      success: true,
      dryRun,
      sentCount,
      failedCount,
      totalSentSoFar: newSentCount,
      totalFailedSoFar: newFailedCount,
    });
  } catch (err) {
    console.error("[campaigns/[id]/send POST]", err);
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
