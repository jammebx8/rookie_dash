"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Layers,
  MousePointerClick,
  Play,
  RefreshCw,
  Send,
  Smartphone,
  Target,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import { AiBuddyUsageCard } from "@/app/components/AiBuddyUsageCard";
import type { BuddyUsageSummary } from "@/lib/buddyUsage";

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

interface PwaDashboardData {
  generatedAt: string;
  days: number;
  todayIST: string;
  migrationRequired: boolean;
  vapidConfigured: boolean;
  adoption: {
    installsTotal: number;
    installClicksTotal: number;
    installConversionPct: number;
    pwaOpensTotal: number;
    pwaOpensToday: number;
    activePwaUsers: number;
    installsBySource: { landing: number; home: number; other: number };
    installClicksBySource: { landing: number; home: number; other: number };
    installsByPlatform: { android: number; ios: number; desktop: number };
  };
  usage: {
    pwaDau: number;
    pwaWau: number;
    pwaMau: number;
    pwaStickinessPct: number;
    overallDau: number;
    overallWau: number;
    overallMau: number;
    overallStickinessPct: number;
    pwaQuestionsSolved: number;
    pwaQuestionsToday: number;
    pwaAccuracyPct: number;
    pwaAvgTimeSec: number;
    browserQuestionsSolved: number;
    browserAccuracyPct: number;
    pwaAvgStreak: number;
    pwaMaxStreak: number;
    tierBreakdown: { paid: number; trial: number; free: number };
    featureBreakdown: Array<{
      feature: string;
      label: string;
      color: string;
      badge: string;
      pwaEvents: number;
      pwaUsers: number;
      overallEvents: number;
      overallUsers: number;
      pwaSharePct: number;
    }>;
    buddyUsage: BuddyUsageSummary;
  };
  notifications: {
    reminderUsersOn: number;
    reminderStandaloneUsersOn: number;
    reminderBrowserUsersOn: number;
    remindersEnabledToday: number;
    reminderOptInRatePct: number;
    activeDevices: number;
    activeSubscribers: number;
    totalSubscribersAllTime: number;
    pushDeniedCount: number;
    pushUnsubscribedCount: number;
    totalSent: number;
    sentToday: number;
    failedCount: number;
    clickedCount: number;
    returnedCount: number;
    practicedCount: number;
    ctrPct: number;
    returnRatePct: number;
    practiceRatePct: number;
    byTrigger: Array<{
      trigger: string;
      label: string;
      sent: number;
      clicked: number;
      returned: number;
      practiced: number;
      returnRatePct: number;
      practiceRatePct: number;
    }>;
    byBuddy: Array<{
      buddyId: string;
      name: string;
      dot: string;
      badge: string;
      subscribers: number;
      sent: number;
      clicked: number;
      returned: number;
      practiced: number;
      returnRatePct: number;
      practiceRatePct: number;
    }>;
    recentNotifications: Array<{
      id: string;
      userId: string;
      userName: string;
      userEmail: string;
      trigger: string;
      triggerLabel: string;
      buddyName: string;
      title: string;
      body: string;
      status: string;
      sentAt: string;
      clickedAt: string | null;
      returnedAt: string | null;
      practicedAt: string | null;
    }>;
  };
  retention: {
    effectiveLaunchDate: string;
    pwaVsBrowser: {
      pwa: CohortStats;
      browser: CohortStats;
      d1LiftPts: number;
      d3LiftPts: number;
      d7LiftPts: number;
    };
    beforeVsAfterLaunch: {
      preLaunch: WindowStats;
      postLaunch: WindowStats;
      stickinessLiftPts: number;
      d1LiftPts: number;
      d7LiftPts: number;
    };
  };
  dailyTrend: Array<{
    date: string;
    label: string;
    installs: number;
    opens: number;
    activeUsers: number;
    notificationsSent: number;
    notificationsReturned: number;
  }>;
  pwaUsers: Array<{
    userId: string;
    name: string;
    email: string;
    avatarUrl: string;
    platform: string;
    installed: boolean;
    pushEnabled: boolean;
    buddyName: string;
    tier: "paid" | "trial" | "free";
    pwaOpens: number;
    questionsSolved: number;
    accuracyPct: number | null;
    streak: number;
    lastSeen: string | null;
  }>;
}

interface CohortStats {
  users: number;
  eligibleD1: number;
  retainedD1: number;
  d1Pct: number;
  eligibleD3: number;
  retainedD3: number;
  d3Pct: number;
  eligibleD7: number;
  retainedD7: number;
  d7Pct: number;
  avgActiveDays: number;
  avgQuestions: number;
}

interface WindowStats {
  startDay: string;
  endDay: string;
  uniqueUsers: number;
  avgDau: number;
  stickinessPct: number;
  d1Pct: number;
  d7Pct: number;
  eligibleD1: number;
  eligibleD7: number;
}

interface DispatchPreview {
  ok: boolean;
  dryRun: boolean;
  todayIST: string;
  totalActiveSubscribers: number;
  eligibleUsers: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  items: Array<{
    userId: string;
    trigger: string;
    buddyName: string;
    title: string;
    body: string;
    status: string;
  }>;
}

function LiftBadge({ pts, label }: { pts: number; label?: string }) {
  const positive = pts > 0;
  const zero = pts === 0;
  return (
    <span
      className={[
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border",
        positive
          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/50"
          : zero
            ? "bg-slate-100 text-slate-600 border-slate-200 dark:bg-white/5 dark:text-slate-300 dark:border-white/10"
            : "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/50",
      ].join(" ")}
    >
      {positive ? <TrendingUp size={12} /> : zero ? null : <TrendingDown size={12} />}
      {positive ? `+${pts}` : pts} pts{label ? ` ${label}` : ""}
    </span>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sub,
  tone = "sky",
}: {
  icon: React.ElementType;
  label: string;
  value: string | number;
  sub?: string;
  tone?: "sky" | "emerald" | "amber" | "indigo" | "rose";
}) {
  const toneCls = {
    sky: "bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300",
    emerald: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300",
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300",
    indigo: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300",
    rose: "bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300",
  }[tone];

  return (
    <div className={`${CARD} p-5`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>
        <span className={`size-8 rounded-lg flex items-center justify-center ${toneCls}`}>
          <Icon size={16} />
        </span>
      </div>
      <p className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-white tabular-nums">
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{sub}</p>}
    </div>
  );
}

export default function PwaDashboardPage() {
  const [days, setDays] = useState(30);
  const [launchDate, setLaunchDate] = useState("");
  const [data, setData] = useState<PwaDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [adminPassword, setAdminPassword] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<DispatchPreview | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [onlyRemindersOn, setOnlyRemindersOn] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      if (launchDate) qs.set("launchDate", launchDate);
      const res = await fetch(`/api/pwa?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load PWA analytics");
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [days, launchDate]);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ days: String(days) });
    if (launchDate) qs.set("launchDate", launchDate);
    fetch(`/api/pwa?${qs.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load PWA analytics");
        if (active) {
          setData(json);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days, launchDate]);

  const runDispatch = async (dryRun: boolean) => {
    if (!adminPassword.trim()) {
      setDispatchError("Enter admin password to run or preview push notifications.");
      return;
    }
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await fetch("/api/pwa/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminPassword: adminPassword.trim(), dryRun }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Dispatch failed");
      setDispatchResult(json);
      if (!dryRun) void load();
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : "Dispatch failed");
    } finally {
      setDispatching(false);
    }
  };

  const maxTrendVal = Math.max(
    1,
    ...(data?.dailyTrend.map((d) => Math.max(d.opens, d.installs, d.activeUsers, d.notificationsSent)) ?? [1])
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-sky-50 dark:bg-sky-950/70 px-3 py-1 text-xs font-semibold text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/40">
            <Smartphone size={13} />
            Rookie PWA &amp; Retention Analytics
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            PWA Downloads, Usage &amp; Push Retention
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track app installs, standalone usage across all Rookie features, AI buddy push notifications, and retention lift.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-[#1b1e22] p-0.5">
            {[7, 14, 30, 60].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={[
                  "px-2.5 py-1 text-xs font-semibold rounded-md transition-colors",
                  days === d
                    ? "bg-[#e3f1ff] text-[#1d4f86] dark:bg-sky-950 dark:text-sky-200"
                    : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                ].join(" ")}
              >
                {d}d
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 rounded-lg border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-[#1b1e22] px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300">
            <span>Launch date:</span>
            <input
              type="date"
              value={launchDate || data?.retention.effectiveLaunchDate || ""}
              onChange={(e) => setLaunchDate(e.target.value)}
              className="bg-transparent text-xs font-semibold outline-none"
            />
          </label>

          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-[#1b1e22] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900/50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {data?.migrationRequired && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-200">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Run <code>pwa_push_migration.sql</code> in Supabase SQL Editor</p>
            <p className="mt-0.5 text-xs opacity-90">
              Install &amp; standalone usage tracking from <code>analytics_events</code> is already live. Push subscription &amp; notification return attribution tables will populate once the SQL migration is executed.
            </p>
          </div>
        </div>
      )}

      {data && (
        <>
          {/* ── 1. PWA Downloads & Install Funnel ── */}
          <section className="space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. PWA Downloads &amp; Adoption
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                icon={Download}
                label="Total PWA Installs"
                value={data.adoption.installsTotal}
                sub={`${data.adoption.installClicksTotal} install clicks · ${data.adoption.installConversionPct}% conversion`}
                tone="sky"
              />
              <KpiCard
                icon={Smartphone}
                label="PWA App Opens"
                value={data.adoption.pwaOpensTotal}
                sub={`${data.adoption.pwaOpensToday} opens today (standalone mode)`}
                tone="indigo"
              />
              <KpiCard
                icon={Users}
                label="Active PWA Users"
                value={data.adoption.activePwaUsers}
                sub={`DAU ${data.usage.pwaDau} · WAU ${data.usage.pwaWau} · MAU ${data.usage.pwaMau}`}
                tone="emerald"
              />
              <KpiCard
                icon={Bell}
                label="Users with Reminders On"
                value={data.notifications.reminderUsersOn}
                sub={`${data.notifications.reminderStandaloneUsersOn} in installed PWA · ${data.notifications.reminderBrowserUsersOn} browser · ${data.notifications.activeDevices} devices`}
                tone="amber"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Install Source & Platform */}
              <div className={`${CARD} p-5 space-y-5`}>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Installs by Surface
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Landing page top-right vs Home page install button
                  </p>
                  <div className="mt-3 space-y-2.5">
                    {[
                      {
                        label: "Landing page (top-right)",
                        installs: data.adoption.installsBySource.landing,
                        clicks: data.adoption.installClicksBySource.landing,
                        bar: "bg-sky-500",
                      },
                      {
                        label: "Home page",
                        installs: data.adoption.installsBySource.home,
                        clicks: data.adoption.installClicksBySource.home,
                        bar: "bg-indigo-500",
                      },
                      {
                        label: "Other / Direct",
                        installs: data.adoption.installsBySource.other,
                        clicks: data.adoption.installClicksBySource.other,
                        bar: "bg-slate-400",
                      },
                    ].map((row) => {
                      const total = Math.max(1, data.adoption.installsTotal);
                      const width = Math.round((row.installs / total) * 100);
                      return (
                        <div key={row.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700 dark:text-slate-200">{row.label}</span>
                            <span className="tabular-nums text-slate-500 dark:text-slate-400">
                              <strong className="text-slate-900 dark:text-white">{row.installs}</strong> installs ({row.clicks} clicks)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-white/5 overflow-hidden">
                            <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${width}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#ecebe8] dark:border-white/10">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Installs by Platform
                  </h3>
                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                    {[
                      { label: "Android", val: data.adoption.installsByPlatform.android },
                      { label: "iOS", val: data.adoption.installsByPlatform.ios },
                      { label: "Desktop", val: data.adoption.installsByPlatform.desktop },
                    ].map((p) => (
                      <div key={p.label} className="rounded-xl bg-slate-50 dark:bg-white/5 p-2.5">
                        <p className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">{p.val}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.label}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Reminders opt-in: <strong className="text-slate-800 dark:text-slate-200">{data.notifications.reminderOptInRatePct}%</strong> of PWA users ({data.notifications.remindersEnabledToday} turned on today · {data.notifications.pushDeniedCount} denied · {data.notifications.pushUnsubscribedCount} paused)
                  </p>
                </div>
              </div>

              {/* Daily Trend Chart */}
              <div className={`${CARD} p-5 lg:col-span-2 flex flex-col`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Daily PWA Opens, Installs &amp; Notification Returns
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Last {data.dailyTrend.length} days (IST)
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-sky-500" /> Opens</span>
                    <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-emerald-500" /> Installs</span>
                    <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-amber-500" /> Notif Sent</span>
                    <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-indigo-500" /> Returned</span>
                  </div>
                </div>

                <div className="mt-5 flex-1 flex items-end gap-1.5 min-h-[160px] pt-4">
                  {data.dailyTrend.map((d) => (
                    <div
                      key={d.date}
                      className="flex-1 flex flex-col items-center gap-1 group"
                      title={`${d.label}: ${d.opens} opens, ${d.installs} installs, ${d.notificationsSent} sent, ${d.notificationsReturned} returned`}
                    >
                      <div className="w-full flex items-end justify-center gap-0.5 h-32">
                        <div
                          className="w-1.5 sm:w-2 rounded-t bg-sky-500/85"
                          style={{ height: `${Math.max(d.opens > 0 ? 6 : 0, Math.round((d.opens / maxTrendVal) * 100))}%` }}
                        />
                        <div
                          className="w-1.5 sm:w-2 rounded-t bg-emerald-500/85"
                          style={{ height: `${Math.max(d.installs > 0 ? 6 : 0, Math.round((d.installs / maxTrendVal) * 100))}%` }}
                        />
                        <div
                          className="w-1.5 sm:w-2 rounded-t bg-amber-500/85"
                          style={{ height: `${Math.max(d.notificationsSent > 0 ? 6 : 0, Math.round((d.notificationsSent / maxTrendVal) * 100))}%` }}
                        />
                        <div
                          className="w-1.5 sm:w-2 rounded-t bg-indigo-500/85"
                          style={{ height: `${Math.max(d.notificationsReturned > 0 ? 6 : 0, Math.round((d.notificationsReturned / maxTrendVal) * 100))}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 truncate max-w-full hidden sm:block">
                        {d.label.split(" ")[0]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* ── 2. Retention Improvement After Launching App ── */}
          <section className="space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Retention Lift After Launching PWA
            </h2>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* PWA vs Browser-Only Cohort Retention */}
              <div className={`${CARD} p-5 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      PWA Users vs Browser-Only Users
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Cohort retention since first active day (last 60d)
                    </p>
                  </div>
                  <LiftBadge pts={data.retention.pwaVsBrowser.d1LiftPts} label="D1 Lift" />
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  {[
                    {
                      label: "Day-1 Retention",
                      pwa: `${data.retention.pwaVsBrowser.pwa.d1Pct}%`,
                      pwaN: `n=${data.retention.pwaVsBrowser.pwa.eligibleD1}`,
                      web: `${data.retention.pwaVsBrowser.browser.d1Pct}%`,
                      webN: `n=${data.retention.pwaVsBrowser.browser.eligibleD1}`,
                      lift: data.retention.pwaVsBrowser.d1LiftPts,
                    },
                    {
                      label: "Day-3 Retention",
                      pwa: `${data.retention.pwaVsBrowser.pwa.d3Pct}%`,
                      pwaN: `n=${data.retention.pwaVsBrowser.pwa.eligibleD3}`,
                      web: `${data.retention.pwaVsBrowser.browser.d3Pct}%`,
                      webN: `n=${data.retention.pwaVsBrowser.browser.eligibleD3}`,
                      lift: data.retention.pwaVsBrowser.d3LiftPts,
                    },
                    {
                      label: "Day-7 Retention",
                      pwa: `${data.retention.pwaVsBrowser.pwa.d7Pct}%`,
                      pwaN: `n=${data.retention.pwaVsBrowser.pwa.eligibleD7}`,
                      web: `${data.retention.pwaVsBrowser.browser.d7Pct}%`,
                      webN: `n=${data.retention.pwaVsBrowser.browser.eligibleD7}`,
                      lift: data.retention.pwaVsBrowser.d7LiftPts,
                    },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl bg-slate-50 dark:bg-white/5 p-3 space-y-1.5">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{m.label}</p>
                      <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">{m.pwa}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        PWA ({m.pwaN}) vs Web {m.web} ({m.webN})
                      </p>
                      <div className="pt-1">
                        <LiftBadge pts={m.lift} />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
                  <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Avg Active Days / User</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      PWA {data.retention.pwaVsBrowser.pwa.avgActiveDays}d vs Web {data.retention.pwaVsBrowser.browser.avgActiveDays}d
                    </span>
                  </div>
                  <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Avg Questions / User</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      PWA {data.retention.pwaVsBrowser.pwa.avgQuestions} vs Web {data.retention.pwaVsBrowser.browser.avgQuestions}
                    </span>
                  </div>
                </div>
              </div>

              {/* Before vs After Launch Window */}
              <div className={`${CARD} p-5 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Before vs After App Launch ({data.retention.effectiveLaunchDate})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Pre ({data.retention.beforeVsAfterLaunch.preLaunch.startDay} → {data.retention.beforeVsAfterLaunch.preLaunch.endDay}) vs Post ({data.retention.beforeVsAfterLaunch.postLaunch.startDay} → {data.retention.beforeVsAfterLaunch.postLaunch.endDay})
                    </p>
                  </div>
                  <LiftBadge pts={data.retention.beforeVsAfterLaunch.stickinessLiftPts} label="Stickiness" />
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-3 space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Stickiness (DAU/MAU)</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {data.retention.beforeVsAfterLaunch.postLaunch.stickinessPct}%
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pre: {data.retention.beforeVsAfterLaunch.preLaunch.stickinessPct}%
                    </p>
                    <LiftBadge pts={data.retention.beforeVsAfterLaunch.stickinessLiftPts} />
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-3 space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">D1 Retention</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {data.retention.beforeVsAfterLaunch.postLaunch.d1Pct}%
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pre: {data.retention.beforeVsAfterLaunch.preLaunch.d1Pct}%
                    </p>
                    <LiftBadge pts={data.retention.beforeVsAfterLaunch.d1LiftPts} />
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-3 space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">D7 Retention</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {data.retention.beforeVsAfterLaunch.postLaunch.d7Pct}%
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pre: {data.retention.beforeVsAfterLaunch.preLaunch.d7Pct}%
                    </p>
                    <LiftBadge pts={data.retention.beforeVsAfterLaunch.d7LiftPts} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
                  <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Avg DAU (Pre → Post)</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {data.retention.beforeVsAfterLaunch.preLaunch.avgDau} → {data.retention.beforeVsAfterLaunch.postLaunch.avgDau}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Active Users (Pre → Post)</span>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {data.retention.beforeVsAfterLaunch.preLaunch.uniqueUsers} → {data.retention.beforeVsAfterLaunch.postLaunch.uniqueUsers}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ── 3. Push Notification Return Attribution & Scheduler ── */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                3. Push Notifications &amp; Return Attribution (Max 1 / User / Day)
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                icon={Send}
                label="Notifications Sent"
                value={data.notifications.totalSent}
                sub={`${data.notifications.sentToday} sent today · ${data.notifications.failedCount} failed`}
                tone="amber"
              />
              <KpiCard
                icon={MousePointerClick}
                label="Notification Clicks"
                value={data.notifications.clickedCount}
                sub={`${data.notifications.ctrPct}% CTR`}
                tone="sky"
              />
              <KpiCard
                icon={UserCheck}
                label="Users Returned After Push"
                value={data.notifications.returnedCount}
                sub={`${data.notifications.returnRatePct}% return rate to app`}
                tone="emerald"
              />
              <KpiCard
                icon={CheckCircle2}
                label="Practiced After Push"
                value={data.notifications.practicedCount}
                sub={`${data.notifications.practiceRatePct}% solved ≥1 question`}
                tone="indigo"
              />
            </div>

            {/* Trigger Table + AI Buddy Performance */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className={`${CARD} p-5`}>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Return Rate by Trigger
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  Inactivity nudges (24h–7d) &amp; smart event triggers
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ecebe8] dark:border-white/10 text-left text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Trigger</th>
                        <th className="py-2 px-2 text-right font-medium">Sent</th>
                        <th className="py-2 px-2 text-right font-medium">Clicked</th>
                        <th className="py-2 px-2 text-right font-medium">Returned</th>
                        <th className="py-2 px-2 text-right font-medium">Practiced</th>
                        <th className="py-2 pl-2 text-right font-medium">Return %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ecebe8] dark:divide-white/5">
                      {data.notifications.byTrigger.map((row) => (
                        <tr key={row.trigger}>
                          <td className="py-2.5 pr-3 font-medium text-slate-800 dark:text-slate-200">
                            {row.label}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{row.sent}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{row.clicked}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                            {row.returned}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{row.practiced}</td>
                          <td className="py-2.5 pl-2 text-right tabular-nums font-semibold">
                            {row.returnRatePct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className={`${CARD} p-5`}>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Return Rate by AI Buddy Persona
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  Which buddy persona brings students back to practice most effectively
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#ecebe8] dark:border-white/10 text-left text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Buddy</th>
                        <th className="py-2 px-2 text-right font-medium">Subs</th>
                        <th className="py-2 px-2 text-right font-medium">Sent</th>
                        <th className="py-2 px-2 text-right font-medium">Returned</th>
                        <th className="py-2 px-2 text-right font-medium">Practiced</th>
                        <th className="py-2 pl-2 text-right font-medium">Return %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ecebe8] dark:divide-white/5">
                      {data.notifications.byBuddy.map((b) => (
                        <tr key={b.buddyId}>
                          <td className="py-2.5 pr-3">
                            <span className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                              <span className={`size-2 rounded-full ${b.dot}`} />
                              {b.name}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{b.subscribers}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{b.sent}</td>
                          <td className="py-2.5 px-2 text-right tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                            {b.returned}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{b.practiced}</td>
                          <td className="py-2.5 pl-2 text-right tabular-nums font-semibold">
                            {b.returnRatePct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Manual Notification Scheduler / Dry-Run Preview */}
            <div className={`${CARD} p-5 space-y-4`}>
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Daily Push Scheduler &amp; Variant Preview
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Runs daily via Vercel Cron (5:30 PM IST). You can preview eligible users or send today&apos;s batch manually. Strictly capped at 1 notification/user/day.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Admin password"
                    className="h-9 rounded-lg border border-[#ecebe8] dark:border-white/10 bg-slate-50 dark:bg-white/5 px-3 text-xs text-slate-900 dark:text-white outline-none"
                  />
                  <button
                    type="button"
                    disabled={dispatching}
                    onClick={() => void runDispatch(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-white/5 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Play size={13} />
                    Preview Eligible (Dry Run)
                  </button>
                  <button
                    type="button"
                    disabled={dispatching}
                    onClick={() => void runDispatch(false)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1d4f86] px-3.5 text-xs font-semibold text-white hover:bg-[#17416f] disabled:opacity-50"
                  >
                    <Send size={13} />
                    Send Today&apos;s Batch
                  </button>
                </div>
              </div>

              {dispatchError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{dispatchError}</p>
              )}

              {dispatchResult && (
                <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap gap-4 font-medium text-slate-700 dark:text-slate-200">
                    <span>Mode: <strong>{dispatchResult.dryRun ? "Dry Run" : "Live Send"}</strong></span>
                    <span>Active Subs: <strong>{dispatchResult.totalActiveSubscribers}</strong></span>
                    <span>Eligible Today: <strong>{dispatchResult.eligibleUsers}</strong></span>
                    <span>Sent: <strong>{dispatchResult.sentCount}</strong></span>
                    <span>Skipped (already notified/active): <strong>{dispatchResult.skippedCount}</strong></span>
                  </div>
                  {dispatchResult.items.length > 0 && (
                    <div className="max-h-44 overflow-y-auto divide-y divide-[#ecebe8] dark:divide-white/10">
                      {dispatchResult.items.map((item, idx) => (
                        <div key={`${item.userId}-${idx}`} className="py-1.5 flex items-start justify-between gap-3">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">{item.title}</span>{" "}
                            <span className="text-slate-500">({item.trigger})</span>: {item.body}
                          </div>
                          <span className="shrink-0 uppercase text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-black/20">
                            {item.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* ── 4. All Rookie-Dash Metrics for PWA ── */}
          <section className="space-y-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              4. Rookie-Dash Metrics Inside PWA
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                icon={Target}
                label="PWA Stickiness (DAU/MAU)"
                value={`${data.usage.pwaStickinessPct}%`}
                sub={`Platform overall: ${data.usage.overallStickinessPct}% (${data.usage.overallDau}/${data.usage.overallMau})`}
                tone="sky"
              />
              <KpiCard
                icon={BookOpen}
                label="Questions Solved (PWA)"
                value={data.usage.pwaQuestionsSolved.toLocaleString("en-IN")}
                sub={`${data.usage.pwaQuestionsToday} today · Browser: ${data.usage.browserQuestionsSolved.toLocaleString("en-IN")}`}
                tone="indigo"
              />
              <KpiCard
                icon={Clock}
                label="PWA Accuracy & Speed"
                value={`${data.usage.pwaAccuracyPct}%`}
                sub={`Avg ${data.usage.pwaAvgTimeSec}s/Q · Browser accuracy ${data.usage.browserAccuracyPct}%`}
                tone="emerald"
              />
              <KpiCard
                icon={Flame}
                label="PWA Streaks & Tiers"
                value={`${data.usage.pwaAvgStreak}d avg`}
                sub={`Max ${data.usage.pwaMaxStreak}d · ${data.usage.tierBreakdown.paid} Paid · ${data.usage.tierBreakdown.trial} Trial · ${data.usage.tierBreakdown.free} Free`}
                tone="rose"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className={`${CARD} p-5 lg:col-span-2`}>
                <div className="flex items-center gap-2 mb-4">
                  <Layers size={15} className="text-slate-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Feature Usage in PWA vs Overall Platform
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Events &amp; unique students across all 8 Rookie features
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {data.usage.featureBreakdown.map((f) => (
                    <div key={f.feature} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{f.label}</span>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400">
                          PWA <strong className="text-slate-900 dark:text-white">{f.pwaEvents}</strong> ({f.pwaUsers} users) / Overall {f.overallEvents} ({f.pwaSharePct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-white/5 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${f.color}`}
                          style={{ width: `${Math.min(100, f.pwaSharePct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <AiBuddyUsageCard
                usage={data.usage.buddyUsage}
                subtitle="Buddies used by installed & standalone users"
              />
            </div>
          </section>

          {/* ── 5. Recent Notification Log & PWA Users Directory ── */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={`${CARD} p-5`}>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                Recent Push Notifications &amp; Returns
              </h3>
              {data.notifications.recentNotifications.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  No push notifications sent yet.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {data.notifications.recentNotifications.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {n.userName} · {n.buddyName}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {n.practicedAt ? (
                            <span className="rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-semibold">
                              Practiced
                            </span>
                          ) : n.returnedAt ? (
                            <span className="rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 px-2 py-0.5 text-[10px] font-semibold">
                              Returned
                            </span>
                          ) : n.clickedAt ? (
                            <span className="rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 px-2 py-0.5 text-[10px] font-semibold">
                              Clicked
                            </span>
                          ) : (
                            <span className="rounded-full bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300 px-2 py-0.5 text-[10px] font-semibold">
                              {n.status}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{n.body}</p>
                      <p className="text-[11px] text-slate-400">
                        {n.triggerLabel} · {new Date(n.sentAt).toLocaleString("en-IN")}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={`${CARD} p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  PWA Users &amp; Push Subscribers
                </h3>
                <div className="flex items-center gap-1 rounded-lg border border-[#ecebe8] dark:border-white/10 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setOnlyRemindersOn(false)}
                    className={[
                      "px-2 py-0.5 rounded-md font-semibold transition-colors",
                      !onlyRemindersOn
                        ? "bg-[#e3f1ff] text-[#1d4f86] dark:bg-sky-950 dark:text-sky-200"
                        : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                    ].join(" ")}
                  >
                    All ({data.pwaUsers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyRemindersOn(true)}
                    className={[
                      "px-2 py-0.5 rounded-md font-semibold transition-colors",
                      onlyRemindersOn
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                    ].join(" ")}
                  >
                    Reminders On ({data.notifications.reminderUsersOn})
                  </button>
                </div>
              </div>
              {(() => {
                const visibleUsers = onlyRemindersOn
                  ? data.pwaUsers.filter((u) => u.pushEnabled)
                  : data.pwaUsers;
                if (visibleUsers.length === 0) {
                  return (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                      {onlyRemindersOn
                        ? "No users have turned on reminder notifications yet."
                        : "No PWA installs or standalone sessions recorded in this window yet."}
                    </p>
                  );
                }
                return (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#ecebe8] dark:border-white/10 text-left text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-2 font-medium">Student</th>
                          <th className="py-2 px-2 font-medium">Platform</th>
                          <th className="py-2 px-2 font-medium">Buddy</th>
                          <th className="py-2 px-2 text-right font-medium">Opens</th>
                          <th className="py-2 px-2 text-right font-medium">Solved</th>
                          <th className="py-2 pl-2 text-right font-medium">Push</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ecebe8] dark:divide-white/5">
                        {visibleUsers.map((u) => (
                          <tr key={u.userId}>
                            <td className="py-2 pr-2">
                              <Link
                                href={`/users/${u.userId}`}
                                className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200 hover:underline"
                              >
                                {u.name}
                                <ArrowUpRight size={11} className="text-slate-400" />
                              </Link>
                            </td>
                            <td className="py-2 px-2 capitalize text-slate-500">{u.platform}</td>
                            <td className="py-2 px-2 text-slate-600 dark:text-slate-300">{u.buddyName}</td>
                            <td className="py-2 px-2 text-right tabular-nums">{u.pwaOpens}</td>
                            <td className="py-2 px-2 text-right tabular-nums">{u.questionsSolved}</td>
                            <td className="py-2 pl-2 text-right">
                              {u.pushEnabled ? (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">On</span>
                              ) : (
                                <span className="text-slate-400">Off</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
