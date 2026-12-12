import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const ADMIN_SECRET = process.env.ADMIN_PASS_GRANT_SECRET || "Lynx007@tiger";

/**
 * GET /api/campaigns/[id]/debug?adminPassword=xxx
 *
 * Deep diagnostic — answers exactly why sync-returned returns zero.
 * Shows every mismatch between stored user_id and real activity table IDs.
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

  // ── 1. Campaign ───────────────────────────────────────────────────────────
  const { data: campaign, error: campErr } = await sb
    .from("email_campaigns")
    .select("id, name, status, sent_at, sent_count, returned_count")
    .eq("id", id)
    .single();

  if (campErr) return NextResponse.json({ error: campErr.message }, { status: 500 });

  const sentAt = campaign?.sent_at as string | null;

  // ── 2. All sent recipient rows ────────────────────────────────────────────
  const { data: recipients, error: recErr } = await sb
    .from("campaign_recipients")
    .select("user_id, email, status, returned_at, sent_at")
    .eq("campaign_id", id)
    .in("status", ["sent", "dry_run"])
    .limit(20);

  if (recErr) return NextResponse.json({ error: recErr.message }, { status: 500 });

  const storedUserIds = (recipients ?? []).map((r) => r.user_id as string).filter(Boolean);
  const storedEmails  = (recipients ?? []).map((r) => (r.email as string).toLowerCase()).filter(Boolean);

  // ── 3. Look up these emails in auth.users to get their real auth UUID ─────
  const { data: authData } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const authUsers = authData?.users ?? [];
  const emailToAuthId = new Map<string, string>();
  authUsers.forEach((u) => {
    if (u.email) emailToAuthId.set(u.email.toLowerCase(), u.id);
  });

  const perRecipient = (recipients ?? []).map((r) => {
    const email = (r.email as string).toLowerCase();
    const storedId = r.user_id as string;
    const realAuthId = emailToAuthId.get(email) ?? null;
    return {
      email,
      storedUserId: storedId,
      realAuthId,
      idMatch: storedId === realAuthId,
      returned_at: r.returned_at,
    };
  });

  const idMismatches = perRecipient.filter((r) => !r.idMatch && r.realAuthId !== null);

  // ── 4. For stored IDs: check attempts & analytics after sent_at ───────────
  const attAfter = storedUserIds.length > 0 && sentAt
    ? await sb.from("attempts").select("student_id, created_at")
        .in("student_id", storedUserIds).gt("created_at", sentAt).limit(20)
    : { data: [], error: null };

  const aeAfter = storedUserIds.length > 0 && sentAt
    ? await sb.from("analytics_events").select("student_id, event_name, ts")
        .in("student_id", storedUserIds).gt("ts", sentAt).limit(20)
    : { data: [], error: null };

  // ── 5. For REAL auth IDs: same checks (catches ID mismatch case) ──────────
  const realIds = perRecipient.map((r) => r.realAuthId).filter((v): v is string => !!v);

  const attAfterReal = realIds.length > 0 && sentAt
    ? await sb.from("attempts").select("student_id, created_at")
        .in("student_id", realIds).gt("created_at", sentAt).limit(20)
    : { data: [], error: null };

  const aeAfterReal = realIds.length > 0 && sentAt
    ? await sb.from("analytics_events").select("student_id, event_name, ts")
        .in("student_id", realIds).gt("ts", sentAt).limit(20)
    : { data: [], error: null };

  const uaAfterReal = realIds.length > 0 && sentAt
    ? await sb.from("user_activity").select("user_id, answered_at")
        .in("user_id", realIds).gt("answered_at", sentAt).limit(20)
    : { data: [], error: null };

  // ── 6. Any attempts at all for real IDs (sanity — did user ever practice?) ─
  const attEver = realIds.length > 0
    ? await sb.from("attempts").select("student_id, created_at")
        .in("student_id", realIds).order("created_at", { ascending: false }).limit(5)
    : { data: [], error: null };

  const aeEver = realIds.length > 0
    ? await sb.from("analytics_events").select("student_id, event_name, ts")
        .in("student_id", realIds).order("ts", { ascending: false }).limit(5)
    : { data: [], error: null };

  // ── 7. Root cause diagnosis ───────────────────────────────────────────────
  const hasStoredIds         = storedUserIds.length > 0;
  const hasIdMismatch        = idMismatches.length > 0;
  const activityFoundStored  = (attAfter.data?.length ?? 0) > 0 || (aeAfter.data?.length ?? 0) > 0;
  const activityFoundReal    = (attAfterReal.data?.length ?? 0) > 0 || (aeAfterReal.data?.length ?? 0) > 0 || (uaAfterReal.data?.length ?? 0) > 0;
  const userEverActive       = (attEver.data?.length ?? 0) > 0 || (aeEver.data?.length ?? 0) > 0;

  let rootCause = "UNKNOWN";
  if (!sentAt)                        rootCause = "NO_SENT_AT — campaign sent_at is null";
  else if (!hasStoredIds)             rootCause = "NO_RECIPIENT_ROWS — campaign_recipients has no sent rows";
  else if (hasIdMismatch && !activityFoundStored && activityFoundReal)
                                      rootCause = "ID_MISMATCH — stored user_id != real auth UUID; sync must use real IDs";
  else if (!userEverActive)           rootCause = "USER_NEVER_ACTIVE — no attempts or analytics_events for this user ever";
  else if (userEverActive && !activityFoundReal)
                                      rootCause = "ACTIVITY_BEFORE_SENT_AT — user was active but before the campaign was sent";
  else if (activityFoundReal)         rootCause = "SHOULD_WORK — activity found with real IDs; redeploy and retry sync";
  else if (activityFoundStored)       rootCause = "SHOULD_WORK — activity found with stored IDs";

  return NextResponse.json({
    campaign,
    sentAt,
    recipientSample: perRecipient,
    idMismatches,
    rootCause,
    checks: {
      withStoredIds: {
        attemptsAfterSentAt:  { count: attAfter.data?.length  ?? 0, rows: attAfter.data,  error: attAfter.error  },
        analyticsAfterSentAt: { count: aeAfter.data?.length   ?? 0, rows: aeAfter.data,   error: aeAfter.error   },
      },
      withRealAuthIds: {
        attemptsAfterSentAt:  { count: attAfterReal.data?.length ?? 0, rows: attAfterReal.data, error: attAfterReal.error },
        analyticsAfterSentAt: { count: aeAfterReal.data?.length  ?? 0, rows: aeAfterReal.data,  error: aeAfterReal.error  },
        userActivityAfter:    { count: uaAfterReal.data?.length  ?? 0, rows: uaAfterReal.data,  error: uaAfterReal.error  },
        attemptsEver:         { count: attEver.data?.length      ?? 0, rows: attEver.data,       error: attEver.error      },
        analyticsEver:        { count: aeEver.data?.length       ?? 0, rows: aeEver.data,        error: aeEver.error       },
      },
    },
  });
}
