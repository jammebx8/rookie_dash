"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle,
  Crown,
  Eye,
  Flame,
  Lock,
  RefreshCw,
  Search,
  ShoppingCart,
  TrendingDown,
  Unlock,
  Users,
} from "lucide-react";

interface MonitorStudent {
  userId: string;
  name: string;
  email: string;
  phone: string;
  avatarUrl: string;
  enabledAt: string;
  source: string;
  isPaid: boolean;
  paidAfterLimit: boolean;
  revenueAmount: number;
  qsBefore: number;
  activeDaysBefore: number;
  avgQsPerDayBefore: number;
  qsAfter: number;
  activeDaysAfter: number;
  avgQsPerDayAfter: number;
  engagementDropPct: number | null;
  hardLimitHits: number;
  modalViews: number;
  checkoutOpens: number;
  hitLimitAt: string | null;
  returnedAfterLimit: boolean | null;
  statusAfterLimit: "converted" | "returned" | "left" | "monitoring" | "not_hit_yet";
  lastSeen: string;
}

interface MonitorData {
  treatment: {
    totalUsers: number;
    paidCount: number;
    conversionRatePct: number;
    totalRevenue: number;
    modalViewsTotal: number;
    modalViewUsers: number;
    hardLimitHitsTotal: number;
    hardLimitHitUsers: number;
    checkoutOpensTotal: number;
    checkoutOpenUsers: number;
    checkoutOpenRatePct: number;
    avgQsPerDayBefore: number;
    avgQsPerDayAfter: number;
    engagementDropPct: number;
    hitLimitUsers: number;
    returnedAfterLimitCount: number;
    leftAfterLimitCount: number;
    returnAfterLimitPct: number;
    leavingRatePct: number;
    retentionPct: number;
  };
  control: {
    totalUsers: number;
    paidCount: number;
    conversionRatePct: number;
    totalRevenue: number;
    checkoutOpenUsers: number;
    checkoutOpenRatePct: number;
    modalViewUsers: number;
    avgQsPerDay: number;
    retentionPct: number;
  };
  students: MonitorStudent[];
  error?: string;
}

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

function timeAgo(iso: string) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function getInitials(name: string, email: string) {
  if (name && name.trim()) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }
  return (email || "U").slice(0, 2).toUpperCase();
}

export function HardLimitMonitorPanel({
  refreshSignal = 0,
  onToggleHardLimit,
}: {
  refreshSignal?: number;
  onToggleHardLimit?: (userId: string, name: string, enable: boolean) => void;
}) {
  const [data, setData] = useState<MonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | "converted" | "returned" | "left" | "not_hit_yet">("all");
  const [search, setSearch] = useState("");

  const load = useCallback(async (showSpinner = true) => {
    try {
      if (showSpinner) setLoading(true);
      const res = await fetch("/api/hard-limit/monitor", { cache: "no-store" });
      setData(await res.json());
    } catch (e) {
      console.error("[HardLimitMonitorPanel]", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/hard-limit/monitor", { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (active) setData(json);
      })
      .catch((e) => console.error("[HardLimitMonitorPanel]", e))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshSignal]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.students ?? []).filter((s) => {
      if (statusFilter !== "all" && s.statusAfterLimit !== statusFilter) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.email.toLowerCase().includes(q) && !s.userId.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data?.students, statusFilter, search]);

  const tr = data?.treatment;
  const ctrl = data?.control;

  const convDelta = tr && ctrl ? tr.conversionRatePct - ctrl.conversionRatePct : 0;
  const retDelta = tr && ctrl ? tr.retentionPct - ctrl.retentionPct : 0;

  return (
    <section className={`${CARD} overflow-hidden`}>
      {/* Header */}
      <div className="px-5 pt-5 pb-4 border-b border-[#ecebe8] dark:border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-gradient-to-r from-amber-50/40 via-white to-sky-50/40 dark:from-amber-950/15 dark:via-[#1b1e22] dark:to-sky-950/15">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Lock size={16} className="text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-bold text-[#0f172a] dark:text-[#ffffff] uppercase tracking-wide">
              Hard Limit A/B Experiment Monitor (3 Q/Day Group vs Unrestricted Control)
            </h2>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800/50">
              {tr?.totalUsers ?? 0} Selected Students
            </span>
          </div>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8] mt-1">
            Tracks revenue lift, Rookie Pass modal views, checkout opens, engagement drop, return-after-limit &amp; retention for students put on the 3 Q/day hard cap vs exceeded-limit control ({ctrl?.totalUsers ?? 0} students)
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-white/5 text-xs font-semibold text-[#475569] dark:text-[#cbd5e1] hover:bg-[#f8f8f7] dark:hover:bg-white/10 transition shrink-0"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          Refresh Monitor
        </button>
      </div>

      {/* Summary KPI Grid */}
      <div className="p-5 border-b border-[#ecebe8] dark:border-white/10">
        {loading && !data ? (
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="shimmer h-24 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            {/* 1. Revenue & Conversion Lift */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><Crown size={12} className="text-emerald-600" /> Paid &amp; Revenue</span>
                <span className={`font-bold ${convDelta >= 0 ? "text-emerald-600" : "text-rose-500"}`}>
                  {convDelta >= 0 ? "+" : ""}{convDelta}% vs ctrl
                </span>
              </div>
              <p className="text-xl font-black text-[#0f172a] dark:text-white mt-1.5 tabular-nums">
                {tr?.conversionRatePct ?? 0}%
                <span className="text-xs font-semibold text-emerald-600 ml-1.5">
                  (₹{(tr?.totalRevenue ?? 0).toLocaleString("en-IN")})
                </span>
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                {tr?.paidCount ?? 0}/{tr?.totalUsers ?? 0} paid · Ctrl: {ctrl?.conversionRatePct ?? 0}% ({ctrl?.paidCount ?? 0}/{ctrl?.totalUsers ?? 0})
              </p>
            </div>

            {/* 2. Rookie Pass Modal Views */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><Eye size={12} className="text-indigo-500" /> Modal Views</span>
                <span className="text-indigo-600 dark:text-indigo-400 font-bold">{tr?.hardLimitHitUsers ?? 0} blocked</span>
              </div>
              <p className="text-xl font-black text-[#0f172a] dark:text-white mt-1.5 tabular-nums">
                {tr?.modalViewsTotal ?? 0}
                <span className="text-xs font-normal text-[#64748b] dark:text-[#94a3b8] ml-1">views</span>
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                {tr?.modalViewUsers ?? 0} unique students · {tr?.hardLimitHitsTotal ?? 0} hard blocks
              </p>
            </div>

            {/* 3. Checkout Opens */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><ShoppingCart size={12} className="text-amber-500" /> Checkout Opens</span>
                <span className="font-bold text-[#0f172a] dark:text-white">{tr?.checkoutOpenRatePct ?? 0}%</span>
              </div>
              <p className="text-xl font-black text-[#0f172a] dark:text-white mt-1.5 tabular-nums">
                {tr?.checkoutOpenUsers ?? 0}
                <span className="text-xs font-normal text-[#64748b] dark:text-[#94a3b8] ml-1">students ({tr?.checkoutOpensTotal ?? 0}×)</span>
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                Ctrl checkout rate: {ctrl?.checkoutOpenRatePct ?? 0}% ({ctrl?.checkoutOpenUsers ?? 0} users)
              </p>
            </div>

            {/* 4. Engagement Drop */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><TrendingDown size={12} className="text-rose-500" /> Engagement Drop</span>
                <span className="text-rose-600 dark:text-rose-400 font-bold">
                  {(tr?.engagementDropPct ?? 0) > 0 ? `-${tr?.engagementDropPct}%` : `${Math.abs(tr?.engagementDropPct ?? 0)}%`}
                </span>
              </div>
              <p className="text-xl font-black text-[#0f172a] dark:text-white mt-1.5 tabular-nums">
                {tr?.avgQsPerDayBefore ?? 0} → {tr?.avgQsPerDayAfter ?? 0}
                <span className="text-xs font-normal text-[#64748b] dark:text-[#94a3b8] ml-1">Q/day</span>
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                Control avg: {ctrl?.avgQsPerDay ?? 0} Qs / active day
              </p>
            </div>

            {/* 5. Return After Hitting Limit vs Leaving */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><Flame size={12} className="text-sky-500" /> Return vs Leave</span>
                <span className="text-[#64748b] dark:text-[#94a3b8]">{tr?.hitLimitUsers ?? 0} hit cap</span>
              </div>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5 tabular-nums">
                {tr?.returnAfterLimitPct ?? 0}%
                <span className="text-xs font-bold text-rose-500 ml-2">
                  / {tr?.leavingRatePct ?? 0}% left
                </span>
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                {tr?.returnedAfterLimitCount ?? 0} returned · {tr?.leftAfterLimitCount ?? 0} left (&gt;24h)
              </p>
            </div>

            {/* 6. Post-Limit Retention */}
            <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 p-3.5 bg-[#f8f8f7]/70 dark:bg-white/[0.02]">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b] dark:text-[#94a3b8]">
                <span className="flex items-center gap-1"><Activity size={12} className="text-emerald-500" /> Retention</span>
                <span className={`font-bold flex items-center gap-0.5 ${retDelta >= 0 ? "text-emerald-600" : "text-rose-500"}`}>
                  {retDelta >= 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                  {Math.abs(retDelta)}% vs ctrl
                </span>
              </div>
              <p className="text-xl font-black text-[#0f172a] dark:text-white mt-1.5 tabular-nums">
                {tr?.retentionPct ?? 0}%
              </p>
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] mt-1">
                2+ days after limit · Ctrl: {ctrl?.retentionPct ?? 0}%
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Filters & Search */}
      <div className="px-5 py-3 bg-[#f8f8f7]/70 dark:bg-[#16181c] border-b border-[#ecebe8] dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { key: "all", label: `All (${data?.students?.length ?? 0})` },
              { key: "converted", label: "Converted" },
              { key: "returned", label: "Returned" },
              { key: "left", label: "Left After Limit" },
              { key: "not_hit_yet", label: "Not Hit Yet" },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setStatusFilter(f.key)}
              className={`px-2.5 py-1 rounded-[6px] text-[11px] font-semibold transition ${
                statusFilter === f.key
                  ? "bg-[#1F75FE] text-white shadow-sm"
                  : "bg-white dark:bg-white/5 text-[#475569] dark:text-[#cbd5e1] border border-[#ecebe8] dark:border-white/10 hover:bg-[#f1f1ef]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94a3b8]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter hard-limited students…"
            className="w-full pl-8 pr-3 py-1.5 rounded-[8px] border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-white/5 text-xs text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1F75FE]/30"
          />
        </div>
      </div>

      {/* Per-Student Monitor Table */}
      {filteredStudents.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 px-4 text-center text-[#64748b] dark:text-[#94a3b8]">
          <Users size={26} strokeWidth={1.5} className="mb-2 opacity-60" />
          <p className="text-sm font-semibold text-[#0f172a] dark:text-white">
            {(data?.students?.length ?? 0) === 0
              ? "No students are in the Hard Limit A/B group yet"
              : "No students match this filter"}
          </p>
          <p className="text-xs mt-1 max-w-md">
            Click &quot;Put on 3 Q/Day Hard Limit&quot; on any student in the Exceeded Limit table above or on their Student Profile to start monitoring them here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#f8f8f7] dark:bg-[#16181c] text-[#475569] dark:text-[#cbd5e1] font-bold border-b border-[#ecebe8] dark:border-white/10 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="py-2.5 px-5">Student</th>
                <th className="py-2.5 px-3">Assigned</th>
                <th className="py-2.5 px-3 text-center">Qs/Day (Before → After)</th>
                <th className="py-2.5 px-3 text-center">Modal / Blocks</th>
                <th className="py-2.5 px-3 text-center">Checkouts</th>
                <th className="py-2.5 px-3">After Hitting Limit</th>
                <th className="py-2.5 px-3">Revenue</th>
                <th className="py-2.5 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ecebe8] dark:divide-white/10">
              {filteredStudents.map((s) => (
                <tr key={s.userId} className="hover:bg-[#f8f8f7]/80 dark:hover:bg-white/[0.03] transition-colors">
                  <td className="py-3 px-5">
                    <div className="flex items-center gap-2.5">
                      {s.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.avatarUrl} alt={s.name} className="w-7 h-7 rounded-full object-cover shrink-0 border border-[#ecebe8] dark:border-white/10" />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-amber-500 to-rose-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {getInitials(s.name, s.email)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <Link href={`/users/${s.userId}`} className="font-bold text-[#0f172a] dark:text-white hover:text-[#1F75FE] dark:hover:text-sky-300 truncate block">
                          {s.name}
                        </Link>
                        <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] truncate">{s.email || s.phone || s.userId.slice(0, 8)}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-[#64748b] dark:text-[#94a3b8] whitespace-nowrap">
                    {timeAgo(s.enabledAt)}
                  </td>
                  <td className="py-3 px-3 text-center tabular-nums">
                    <span className="font-semibold text-[#0f172a] dark:text-white">
                      {s.avgQsPerDayBefore} → {s.avgQsPerDayAfter}
                    </span>
                    {s.engagementDropPct !== null && (
                      <span className={`ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded ${s.engagementDropPct > 0 ? "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"}`}>
                        {s.engagementDropPct > 0 ? `-${s.engagementDropPct}%` : `+${Math.abs(s.engagementDropPct)}%`}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-center tabular-nums">
                    <span className="font-bold text-indigo-600 dark:text-indigo-400">{s.modalViews}</span>
                    <span className="text-[#64748b] dark:text-[#94a3b8]"> / {s.hardLimitHits} blocks</span>
                  </td>
                  <td className="py-3 px-3 text-center font-bold tabular-nums text-[#0f172a] dark:text-white">
                    {s.checkoutOpens}
                  </td>
                  <td className="py-3 px-3">
                    {s.statusAfterLimit === "converted" ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                        <CheckCircle size={10} /> Converted
                      </span>
                    ) : s.statusAfterLimit === "returned" ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300">
                        Returned After Limit
                      </span>
                    ) : s.statusAfterLimit === "left" ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                        <AlertTriangle size={10} /> Left After Limit
                      </span>
                    ) : s.statusAfterLimit === "monitoring" ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                        Hit Limit (&lt;24h)
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#f1f1ef] text-[#64748b] dark:bg-white/10 dark:text-[#94a3b8]">
                        Not Hit Yet
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-bold tabular-nums">
                    {s.paidAfterLimit ? (
                      <span className="text-emerald-600 dark:text-emerald-400">₹{s.revenueAmount.toLocaleString("en-IN")}</span>
                    ) : s.isPaid ? (
                      <span className="text-[#64748b] dark:text-[#94a3b8] text-[10px]">Pre-existing Pass</span>
                    ) : (
                      <span className="text-[#94a3b8]">₹0</span>
                    )}
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    {onToggleHardLimit && (
                      <button
                        type="button"
                        onClick={() => onToggleHardLimit(s.userId, s.name, false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-[#ecebe8] dark:border-white/15 bg-white dark:bg-white/5 hover:bg-[#f1f1ef] text-[11px] font-semibold text-[#475569] dark:text-[#cbd5e1] transition"
                      >
                        <Unlock size={11} /> Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
