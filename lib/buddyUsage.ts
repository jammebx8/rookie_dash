import { createServerSupabaseClient } from "@/lib/supabase";
import { fetchPaginatedSince } from "@/lib/activity";

export interface BuddyMeta {
  id: string;
  name: string;
  columnKey: string;
  bar: string;
  dot: string;
  badge: string;
}

export const BUDDY_CATALOG: BuddyMeta[] = [
  {
    id: "1",
    name: "Jeetu Bhaiya",
    columnKey: "buddy_jeetu",
    bar: "bg-indigo-500",
    dot: "bg-indigo-500",
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800/40",
  },
  {
    id: "2",
    name: "Riya",
    columnKey: "buddy_riya",
    bar: "bg-rose-500",
    dot: "bg-rose-500",
    badge: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800/40",
  },
  {
    id: "3",
    name: "Rei",
    columnKey: "buddy_rei",
    bar: "bg-emerald-500",
    dot: "bg-emerald-500",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800/40",
  },
  {
    id: "4",
    name: "Ritu",
    columnKey: "buddy_ritu",
    bar: "bg-amber-500",
    dot: "bg-amber-500",
    badge: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800/40",
  },
  {
    id: "5",
    name: "Shreya",
    columnKey: "buddy_shreya",
    bar: "bg-violet-500",
    dot: "bg-violet-500",
    badge: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/70 dark:text-violet-300 dark:border-violet-800/40",
  },
  {
    id: "6",
    name: "Neha",
    columnKey: "buddy_neha",
    bar: "bg-pink-500",
    dot: "bg-pink-500",
    badge: "bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/70 dark:text-pink-300 dark:border-pink-800/40",
  },
];

const BUDDY_BY_ID = new Map(BUDDY_CATALOG.map((b) => [b.id, b]));
const BUDDY_BY_NAME = new Map(BUDDY_CATALOG.map((b) => [b.name.toLowerCase(), b]));

function resolveBuddyId(rawId?: unknown, rawName?: unknown): string | null {
  if (rawId != null) {
    const id = String(rawId).trim();
    if (BUDDY_BY_ID.has(id)) return id;
  }
  if (typeof rawName === "string" && rawName.trim()) {
    const match = BUDDY_BY_NAME.get(rawName.trim().toLowerCase());
    if (match) return match.id;
  }
  return null;
}

export interface BuddyUsageItem {
  id: string;
  name: string;
  uses: number;
  pct: number;
  uniqueStudents: number;
  studentPct: number;
  bar: string;
  dot: string;
  badge: string;
}

export interface BuddyUsageSummary {
  totalUses: number;
  totalUniqueStudents: number;
  topBuddy: {
    id: string;
    name: string;
    uses: number;
    pct: number;
    uniqueStudents: number;
  } | null;
  buddies: BuddyUsageItem[];
}

export async function computeBuddyUsage(
  sb: ReturnType<typeof createServerSupabaseClient>,
  options: {
    sinceISO?: string;
    userFilter?: (userId: string) => boolean;
  } = {}
): Promise<BuddyUsageSummary> {
  const { sinceISO, userFilter } = options;

  const [activityRes, analyticsRes] = await Promise.all([
    fetchPaginatedSince<{
      user_id: string | null;
      question_id: string | null;
      buddy_id: string | null;
      answered_at: string;
    }>(
      sb,
      "user_activity",
      "user_id, question_id, buddy_id, answered_at",
      "answered_at",
      sinceISO,
      50_000,
      (q) => q.not("buddy_id", "is", null)
    ),
    fetchPaginatedSince<{
      student_id: string | null;
      question_id: string | null;
      event_name: string;
      metadata: Record<string, unknown> | null;
      ts: string;
    }>(
      sb,
      "analytics_events",
      "student_id, question_id, event_name, metadata, ts",
      "ts",
      sinceISO,
      50_000,
      (q) => q.in("event_name", ["solution_viewed", "buddy_selected", "equation_hint_used"])
    ),
  ]);

  const counts = new Map<string, number>();
  const studentsByBuddy = new Map<string, Set<string>>();
  const allStudents = new Set<string>();

  for (const b of BUDDY_CATALOG) {
    counts.set(b.id, 0);
    studentsByBuddy.set(b.id, new Set());
  }

  // Track seen (userId, questionId, buddyId) pairs so QuestionViewer doesn't double-count
  // when both user_activity and solution_viewed are recorded.
  const seenActivityKeys = new Set<string>();

  const record = (buddyId: string, userId: string | null, dedupeKey?: string) => {
    if (userFilter && (!userId || !userFilter(userId))) return;
    if (dedupeKey) {
      if (seenActivityKeys.has(dedupeKey)) return;
      seenActivityKeys.add(dedupeKey);
    }
    counts.set(buddyId, (counts.get(buddyId) ?? 0) + 1);
    if (userId) {
      studentsByBuddy.get(buddyId)!.add(userId);
      allStudents.add(userId);
    }
  };

  // 1. Prefer analytics solution_viewed events when present
  for (const ev of analyticsRes.data) {
    if (ev.event_name !== "solution_viewed") continue;
    const meta = (ev.metadata ?? {}) as Record<string, unknown>;
    const bId = resolveBuddyId(meta.buddy_id, meta.buddy_name);
    if (!bId) continue;
    const uid = ev.student_id ?? null;
    const qid = ev.question_id ?? null;
    const dedupe = uid && qid ? `${uid}::${qid}::${bId}` : undefined;
    record(bId, uid, dedupe);
  }

  // 2. Include user_activity.buddy_id (covers all historical QuestionViewer & Daily Practice usage)
  for (const row of activityRes.data) {
    const bId = resolveBuddyId(row.buddy_id);
    if (!bId) continue;
    const uid = row.user_id ?? null;
    const qid = row.question_id ?? null;
    const dedupe = uid && qid ? `${uid}::${qid}::${bId}` : undefined;
    record(bId, uid, dedupe);
  }

  // 3. Fallback: if a student only has buddy_selected / equation_hint_used events (no solution count yet)
  for (const ev of analyticsRes.data) {
    if (ev.event_name === "solution_viewed") continue;
    const meta = (ev.metadata ?? {}) as Record<string, unknown>;
    const bId = resolveBuddyId(meta.buddy_id, meta.buddy_name);
    if (!bId) continue;
    const uid = ev.student_id ?? null;
    if (uid && allStudents.has(uid)) continue;
    const dedupe = uid ? `sel::${uid}::${bId}` : undefined;
    record(bId, uid, dedupe);
  }

  const totalUses = [...counts.values()].reduce((s, n) => s + n, 0);
  const totalUniqueStudents = allStudents.size;

  const buddies: BuddyUsageItem[] = BUDDY_CATALOG.map((b) => {
    const uses = counts.get(b.id) ?? 0;
    const uniqueStudents = studentsByBuddy.get(b.id)?.size ?? 0;
    const pct = totalUses > 0 ? Number(((uses / totalUses) * 100).toFixed(1)) : 0;
    const studentPct =
      totalUniqueStudents > 0 ? Number(((uniqueStudents / totalUniqueStudents) * 100).toFixed(1)) : 0;
    return {
      id: b.id,
      name: b.name,
      uses,
      pct,
      uniqueStudents,
      studentPct,
      bar: b.bar,
      dot: b.dot,
      badge: b.badge,
    };
  }).sort((a, b) => b.uses - a.uses || b.uniqueStudents - a.uniqueStudents);

  const leader = buddies[0];
  const topBuddy =
    leader && leader.uses > 0
      ? {
          id: leader.id,
          name: leader.name,
          uses: leader.uses,
          pct: leader.pct,
          uniqueStudents: leader.uniqueStudents,
        }
      : null;

  return {
    totalUses,
    totalUniqueStudents,
    topBuddy,
    buddies,
  };
}
