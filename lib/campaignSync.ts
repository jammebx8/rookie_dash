import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchAllAuthUsers } from "@/lib/activity";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SOLVED_ANALYTICS_EVENTS = new Set([
  "question_answered",
  "question_correct",
  "question_incorrect",
  "compete_question_answered",
  "insights_question_answered",
  "similar_attempted",
  "recommendation_attempted",
]);

export interface CampaignRecord {
  id: string;
  name: string;
  subject: string;
  html_body: string;
  plain_body: string;
  banner_url: string | null;
  status: string;
  sent_count: number;
  delivered_count?: number;
  failed_count: number;
  opened_count: number;
  returned_count: number;
  active_count?: number;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignRecipientRecord {
  id: string;
  campaign_id: string;
  user_id: string;
  email: string;
  name: string;
  status: string;
  error_msg: string | null;
  sent_at: string;
  returned_at: string | null;
  active_at?: string | null;
  opened_at?: string | null;
}

export interface SyncCampaignResult {
  campaign: CampaignRecord & { active_count: number };
  recipients: Array<CampaignRecipientRecord & { active_at: string | null }>;
  returnedCount: number;
  activeCount: number;
  totalRecipients: number;
  schemaNeedsMigration: boolean;
  debug?: string;
}

type AuthUser = Awaited<ReturnType<typeof fetchAllAuthUsers>>[number];

function isMissingColumnError(
  err: { code?: string; message?: string } | null | undefined,
  col: string
): boolean {
  if (!err) return false;
  const msg = (err.message ?? "").toLowerCase();
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    (msg.includes(col.toLowerCase()) &&
      (msg.includes("does not exist") || msg.includes("could not find")))
  );
}

function earlierIso(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return new Date(a).getTime() <= new Date(b).getTime() ? a : b;
}

function normalizeUtcIso(ts: string): string {
  // attempts.created_at is timestamp without time zone stored in UTC (no trailing Z/+00:00)
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(ts);
  const parsed = new Date(hasTz ? ts : `${ts}Z`);
  return Number.isNaN(parsed.getTime()) ? ts : parsed.toISOString();
}

async function fetchAllRecipientsForCampaign(
  sb: ReturnType<typeof createServerSupabaseClient>,
  campaignId: string
): Promise<CampaignRecipientRecord[]> {
  const PAGE = 1000;
  const all: CampaignRecipientRecord[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await sb
      .from("campaign_recipients")
      .select("*")
      .eq("campaign_id", campaignId)
      .order("sent_at", { ascending: false })
      .range(from, from + PAGE - 1);

    if (error) throw new Error(`Loading recipients failed: ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...(data as CampaignRecipientRecord[]));
    if (data.length < PAGE) break;
    from += PAGE;
  }

  return all;
}

async function fetchAllInChunks<T>(
  ids: string[],
  chunkSize: number,
  fetchPage: (
    chunk: string[],
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  if (ids.length === 0) return [];
  const PAGE = 1000;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const rows: T[] = [];
      let from = 0;
      while (true) {
        const { data, error } = await fetchPage(chunk, from, from + PAGE - 1);
        if (error) {
          console.error("[campaignSync] chunk query error:", error.message);
          break;
        }
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
        from += PAGE;
      }
      return rows;
    })
  );

  return results.flat();
}

/**
 * Computes and persists live returned (visited site) and active (solved question)
 * metrics for a sent campaign across analytics_events, attempts, user_activity,
 * and test_attempts/test_answers.
 */
export async function syncCampaignEngagement(
  sb: ReturnType<typeof createServerSupabaseClient>,
  campaignId: string,
  options?: {
    preloadedCampaign?: CampaignRecord;
    preloadedAuthUsers?: AuthUser[];
    forceUpdate?: boolean;
  }
): Promise<SyncCampaignResult> {
  let campaign = options?.preloadedCampaign;
  if (!campaign) {
    const { data, error } = await sb
      .from("email_campaigns")
      .select("*")
      .eq("id", campaignId)
      .single();

    if (error || !data) {
      throw new Error(error?.message || "Campaign not found.");
    }
    campaign = data as CampaignRecord;
  }

  const allRecipients = await fetchAllRecipientsForCampaign(sb, campaignId);
  const sentRecipients = allRecipients.filter(
    (r) => r.status === "sent" || r.status === "dry_run"
  );

  if (!campaign.sent_at || sentRecipients.length === 0) {
    return {
      campaign: { ...campaign, active_count: campaign.active_count ?? 0 },
      recipients: allRecipients.map((r) => ({ ...r, active_at: r.active_at ?? null })),
      returnedCount: campaign.returned_count ?? 0,
      activeCount: campaign.active_count ?? 0,
      totalRecipients: sentRecipients.length,
      schemaNeedsMigration: false,
      debug: !campaign.sent_at
        ? "Campaign has not been sent yet."
        : "no sent recipient rows in campaign_recipients",
    };
  }

  const sentAtIso = new Date(campaign.sent_at).toISOString();
  const authUsers = options?.preloadedAuthUsers ?? (await fetchAllAuthUsers(sb));

  const emailToAuthId = new Map<string, string>();
  for (const u of authUsers) {
    if (u.email) {
      emailToAuthId.set(u.email.trim().toLowerCase(), u.id);
    }
  }

  // Map every candidate UUID (both real auth UUID and stored user_id) -> recipient row IDs
  const uidToRecipientIds = new Map<string, Set<string>>();
  const allCandidateUids = new Set<string>();

  for (const r of sentRecipients) {
    const email = (r.email ?? "").trim().toLowerCase();
    const storedId = (r.user_id ?? "").trim();
    const realAuthId = email ? emailToAuthId.get(email) : undefined;

    for (const candidate of [realAuthId, storedId]) {
      if (candidate && UUID_RE.test(candidate)) {
        allCandidateUids.add(candidate);
        if (!uidToRecipientIds.has(candidate)) {
          uidToRecipientIds.set(candidate, new Set());
        }
        uidToRecipientIds.get(candidate)!.add(r.id);
      }
    }
  }

  const userIds = [...allCandidateUids];
  if (userIds.length === 0) {
    return {
      campaign: { ...campaign, active_count: campaign.active_count ?? 0 },
      recipients: allRecipients.map((r) => ({ ...r, active_at: r.active_at ?? null })),
      returnedCount: 0,
      activeCount: 0,
      totalRecipients: 0,
      schemaNeedsMigration: false,
      debug: "could not resolve any user IDs — check that emails match auth.users",
    };
  }

  const CHUNK = 50;

  // Query all activity sources in parallel with full pagination (no 500-row truncation)
  const [aeRows, attRows, uaRows, taRows] = await Promise.all([
    fetchAllInChunks<{ student_id: string | null; event_name: string | null; ts: string }>(
      userIds,
      CHUNK,
      (chunk, from, to) =>
        sb
          .from("analytics_events")
          .select("student_id, event_name, ts")
          .in("student_id", chunk)
          .gt("ts", sentAtIso)
          .order("ts", { ascending: true })
          .range(from, to)
    ),
    fetchAllInChunks<{ student_id: string | null; created_at: string }>(
      userIds,
      CHUNK,
      (chunk, from, to) =>
        sb
          .from("attempts")
          .select("student_id, created_at")
          .in("student_id", chunk)
          .gt("created_at", sentAtIso)
          .order("created_at", { ascending: true })
          .range(from, to)
    ),
    fetchAllInChunks<{ user_id: string | null; answered_at: string }>(
      userIds,
      CHUNK,
      (chunk, from, to) =>
        sb
          .from("user_activity")
          .select("user_id, answered_at")
          .in("user_id", chunk)
          .gt("answered_at", sentAtIso)
          .order("answered_at", { ascending: true })
          .range(from, to)
    ),
    fetchAllInChunks<{ id: string; user_id: string | null; created_at: string }>(
      userIds,
      CHUNK,
      (chunk, from, to) =>
        sb
          .from("test_attempts")
          .select("id, user_id, created_at")
          .in("user_id", chunk)
          .or(
            `created_at.gt.${sentAtIso},started_at.gt.${sentAtIso},submitted_at.gt.${sentAtIso}`
          )
          .range(from, to)
    ),
  ]);

  // For custom/mock tests, check test_answers to verify at least one question was answered
  const testAttemptUserMap = new Map<string, string>();
  for (const ta of taRows) {
    if (ta.id && ta.user_id) {
      testAttemptUserMap.set(ta.id, ta.user_id);
    }
  }
  const testAttemptIds = [...testAttemptUserMap.keys()];
  const testAnswerRows =
    testAttemptIds.length > 0
      ? await fetchAllInChunks<{ attempt_id: string; updated_at: string }>(
          testAttemptIds,
          CHUNK,
          (chunk, from, to) =>
            sb
              .from("test_answers")
              .select("attempt_id, updated_at")
              .in("attempt_id", chunk)
              .in("q_status", ["answered", "marked_answered"])
              .gt("updated_at", sentAtIso)
              .order("updated_at", { ascending: true })
              .range(from, to)
        )
      : [];

  // Aggregate earliest post-sentAt timestamps per recipient row ID
  const returnedTsByRec = new Map<string, string>();
  const activeTsByRec = new Map<string, string>();

  const markReturned = (uid: string | null | undefined, ts: string) => {
    if (!uid) return;
    const recIds = uidToRecipientIds.get(uid);
    if (!recIds) return;
    const norm = normalizeUtcIso(ts);
    for (const recId of recIds) {
      returnedTsByRec.set(recId, earlierIso(returnedTsByRec.get(recId), norm)!);
    }
  };

  const markActive = (uid: string | null | undefined, ts: string) => {
    if (!uid) return;
    const recIds = uidToRecipientIds.get(uid);
    if (!recIds) return;
    const norm = normalizeUtcIso(ts);
    for (const recId of recIds) {
      activeTsByRec.set(recId, earlierIso(activeTsByRec.get(recId), norm)!);
      returnedTsByRec.set(recId, earlierIso(returnedTsByRec.get(recId), norm)!);
    }
  };

  for (const row of aeRows) {
    markReturned(row.student_id, row.ts);
    if (row.event_name && SOLVED_ANALYTICS_EVENTS.has(row.event_name)) {
      markActive(row.student_id, row.ts);
    }
  }
  for (const row of attRows) {
    markActive(row.student_id, row.created_at);
  }
  for (const row of uaRows) {
    markActive(row.user_id, row.answered_at);
  }
  for (const row of testAnswerRows) {
    const uid = testAttemptUserMap.get(row.attempt_id);
    markActive(uid, row.updated_at);
  }

  let schemaNeedsMigration = false;
  const now = new Date().toISOString();

  // Enrich recipient objects & persist any newly discovered returned_at / active_at
  const pendingRecipientUpdates: Array<{
    id: string;
    returned_at: string | null;
    active_at: string | null;
    updateReturned: boolean;
    updateActive: boolean;
  }> = [];

  const enrichedRecipients = allRecipients.map((r) => {
    const foundReturned = returnedTsByRec.get(r.id) ?? null;
    const foundActive = activeTsByRec.get(r.id) ?? null;

    const finalReturned = r.returned_at ?? foundReturned;
    const finalActive = r.active_at ?? foundActive;

    const updateReturned = !r.returned_at && !!finalReturned;
    const updateActive = !r.active_at && !!finalActive;

    if (updateReturned || updateActive) {
      pendingRecipientUpdates.push({
        id: r.id,
        returned_at: finalReturned,
        active_at: finalActive,
        updateReturned,
        updateActive,
      });
    }

    return {
      ...r,
      returned_at: finalReturned,
      active_at: finalActive,
    };
  });

  // Persist recipient updates in batches of 20
  for (let i = 0; i < pendingRecipientUpdates.length; i += 20) {
    const batch = pendingRecipientUpdates.slice(i, i + 20);
    await Promise.all(
      batch.map(async (u) => {
        if (u.updateReturned && u.updateActive) {
          const { error } = await sb
            .from("campaign_recipients")
            .update({ returned_at: u.returned_at, active_at: u.active_at })
            .eq("id", u.id);
          if (error) {
            if (isMissingColumnError(error, "active_at")) {
              schemaNeedsMigration = true;
              await sb
                .from("campaign_recipients")
                .update({ returned_at: u.returned_at })
                .eq("id", u.id);
            } else {
              console.error("[campaignSync] recipient update error:", error.message);
            }
          }
        } else if (u.updateReturned) {
          const { error } = await sb
            .from("campaign_recipients")
            .update({ returned_at: u.returned_at })
            .eq("id", u.id);
          if (error) {
            console.error("[campaignSync] recipient returned_at update error:", error.message);
          }
        } else if (u.updateActive) {
          const { error } = await sb
            .from("campaign_recipients")
            .update({ active_at: u.active_at })
            .eq("id", u.id);
          if (error) {
            if (isMissingColumnError(error, "active_at")) {
              schemaNeedsMigration = true;
            } else {
              console.error("[campaignSync] recipient active_at update error:", error.message);
            }
          }
        }
      })
    );
  }

  const sentIdSet = new Set(sentRecipients.map((r) => r.id));
  const returnedCount = enrichedRecipients.filter(
    (r) => sentIdSet.has(r.id) && !!r.returned_at
  ).length;
  const activeCount = enrichedRecipients.filter(
    (r) => sentIdSet.has(r.id) && !!r.active_at
  ).length;

  let finalCampaign: CampaignRecord & { active_count: number } = {
    ...campaign,
    returned_count: returnedCount,
    active_count: activeCount,
  };

  const countsChanged =
    options?.forceUpdate ||
    campaign.returned_count !== returnedCount ||
    (campaign.active_count ?? 0) !== activeCount ||
    pendingRecipientUpdates.length > 0;

  if (countsChanged) {
    const { data: updated, error: updErr } = await sb
      .from("email_campaigns")
      .update({
        returned_count: returnedCount,
        active_count: activeCount,
        updated_at: now,
      })
      .eq("id", campaignId)
      .select()
      .single();

    if (updErr) {
      if (isMissingColumnError(updErr, "active_count")) {
        schemaNeedsMigration = true;
        const { data: fallbackUpdated, error: fbErr } = await sb
          .from("email_campaigns")
          .update({
            returned_count: returnedCount,
            updated_at: now,
          })
          .eq("id", campaignId)
          .select()
          .single();

        if (fbErr) {
          console.error("[campaignSync] fallback campaign update error:", fbErr.message);
        } else if (fallbackUpdated) {
          finalCampaign = {
            ...(fallbackUpdated as CampaignRecord),
            returned_count: returnedCount,
            active_count: activeCount,
          };
        }
      } else {
        console.error("[campaignSync] campaign update error:", updErr.message);
      }
    } else if (updated) {
      finalCampaign = {
        ...(updated as CampaignRecord),
        active_count: (updated as CampaignRecord).active_count ?? activeCount,
      };
    }
  }

  return {
    campaign: finalCampaign,
    recipients: enrichedRecipients,
    returnedCount,
    activeCount,
    totalRecipients: sentRecipients.length,
    schemaNeedsMigration,
  };
}
