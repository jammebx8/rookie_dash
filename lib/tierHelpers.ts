export const MAX_TRIAL_ACTIVE_DAYS = 5;
export const BASE_PASS_PRICE = 299;

export type FreemiumTier = "paid" | "trial" | "free";

export interface RawRookieTierMetadata {
  mode?: "trial" | "free";
  trial_started_at?: string | null;
  active_days?: string[];
  max_trial_days?: number;
  admin_override_mode?: "trial" | "free" | null;
  admin_updated_at?: string | null;
}

export interface ResolvedDashTier {
  tier: FreemiumTier;
  trialStartedAt: string | null;
  activeDays: string[];
  activeDaysUsed: number;
  activeDaysLeft: number;
  maxTrialDays: number;
  adminOverrideMode: "trial" | "free" | null;
}

export function toISTDateKey(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${day}`;
}

export function resolveDashUserTier(
  isPaid: boolean,
  appMeta: Record<string, unknown> | undefined | null,
  fallbackActiveDayKeys?: string[],
): ResolvedDashTier {
  const raw = ((appMeta?.rookie_tier as RawRookieTierMetadata | undefined) ?? {}) as RawRookieTierMetadata;
  const maxTrialDays =
    typeof raw.max_trial_days === "number" && raw.max_trial_days > 0
      ? raw.max_trial_days
      : MAX_TRIAL_ACTIVE_DAYS;

  const metaDays = Array.isArray(raw.active_days)
    ? raw.active_days.filter((d): d is string => typeof d === "string" && d.length >= 10)
    : [];

  // Combine metadata active days with optional observed attempt-day keys when metadata hasn't been initialized yet
  const combinedDays = Array.from(
    new Set(metaDays.length > 0 ? metaDays : (fallbackActiveDayKeys ?? [])),
  ).sort();

  const activeDaysUsed = combinedDays.length;
  const todayIST = toISTDateKey();
  const activeDaysLeft = Math.max(0, maxTrialDays - activeDaysUsed);

  if (isPaid) {
    return {
      tier: "paid",
      trialStartedAt: raw.trial_started_at ?? null,
      activeDays: combinedDays,
      activeDaysUsed,
      activeDaysLeft: 0,
      maxTrialDays,
      adminOverrideMode: raw.admin_override_mode ?? null,
    };
  }

  if (raw.mode === "free") {
    return {
      tier: "free",
      trialStartedAt: raw.trial_started_at ?? null,
      activeDays: combinedDays,
      activeDaysUsed,
      activeDaysLeft: 0,
      maxTrialDays,
      adminOverrideMode: raw.admin_override_mode ?? null,
    };
  }

  if (raw.mode === "trial") {
    const expired = activeDaysUsed >= maxTrialDays && !combinedDays.includes(todayIST);
    return {
      tier: expired ? "free" : "trial",
      trialStartedAt: raw.trial_started_at ?? null,
      activeDays: combinedDays,
      activeDaysUsed,
      activeDaysLeft: expired ? 0 : activeDaysLeft,
      maxTrialDays,
      adminOverrideMode: raw.admin_override_mode ?? null,
    };
  }

  // Legacy user before explicit metadata: compute from observed active attempt days
  if (activeDaysUsed >= maxTrialDays && !combinedDays.includes(todayIST)) {
    return {
      tier: "free",
      trialStartedAt: combinedDays[0] ?? null,
      activeDays: combinedDays,
      activeDaysUsed,
      activeDaysLeft: 0,
      maxTrialDays,
      adminOverrideMode: null,
    };
  }

  return {
    tier: "trial",
    trialStartedAt: combinedDays[0] ?? null,
    activeDays: combinedDays,
    activeDaysUsed,
    activeDaysLeft,
    maxTrialDays,
    adminOverrideMode: null,
  };
}
