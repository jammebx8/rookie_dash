import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns/sender
 * Returns the default sender email/name and whether a server-side
 * GMAIL_APP_PASSWORD is configured (never exposes the password itself).
 */
export async function GET() {
  const defaultEmail = process.env.CAMPAIGN_FROM_EMAIL || "dhruvpathak2006@gmail.com";
  const defaultName = process.env.CAMPAIGN_FROM_NAME || "Rookie";
  const hasDefaultPassword = Boolean(process.env.GMAIL_APP_PASSWORD);

  return NextResponse.json({
    defaultEmail,
    defaultName,
    hasDefaultPassword,
  });
}
