"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  DoorOpen,
  LogOut,
  RefreshCw,
  UserX,
} from "lucide-react";

interface LostUserSample {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string;
  lastSeen: string;
}

interface PageDropoffRow {
  pageGroup: string;
  visits: number;
  uniqueUsers: number;
  exitCount: number;
  exitSharePct: number;
  visitedAndLeftCount: number;
  visitedAndLeftPct: number;
  neverCameBackCount: number;
  neverCameBackSharePct: number;
  pageChurnRatePct: number;
  avgDurationSec: number | null;
  sampleLostUsers: LostUserSample[];
}

interface PageDropoffData {
  segment: string;
  days: number;
  summary: {
    totalSessions: number;
    totalExits: number;
    singlePageBounceSessions: number;
    bounceRatePct: number;
    neverCameBackUsers: number;
    topExitPage: { pageGroup: string; exitSharePct: number; exitCount: number } | null;
    topBouncePage: { pageGroup: string; visitedAndLeftPct: number; visitedAndLeftCount: number } | null;
    topChurnPage: { pageGroup: string; neverCameBackSharePct: number; neverCameBackCount: number } | null;
  };
  pages: PageDropoffRow[];
  error?: string;
}

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

function fmtSec(sec: number | null): string {
  if (sec === null || sec === undefined) return "—";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function PageDropoffPanel() {
  const [data, setData] = useState<PageDropoffData | null>(null);
  const [loading, setLoading] = useState(true);
  const [segment, setSegment] = useState<"all" | "free" | "paid">("all");
  const [days, setDays] = useState<number>(30);
  const [expandedPage, setExpandedPage] = useState<string | null>(null);

  const load = useCallback(async (seg = segment, d = days) => {
    try {
      setLoading(true);
      const res = await fetch(`/api/page-dropoffs?segment=${seg}&days=${d}`, { cache: "no-store" });
      setData(await res.json());
    } catch (e) {
      console.error("[PageDropoffPanel]", e);
    } finally {
      setLoading(false);
    }
  }, [segment, days]);

  useEffect(() => {
    let active = true;
    fetch(`/api/page-dropoffs?segment=${segment}&days=${days}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (active) setData(json);
      })
      .catch((e) => console.error("[PageDropoffPanel]", e))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [segment, days]);

  const sum = data?.summary;

  return (
    <section className={`${CARD} overflow-hidden`}>
      {/* Header */}
      <div className="px-5 pt-5 pb-4 border-b border-[#ecebe8] dark:border-white/10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <DoorOpen size={16} className="text-rose-500" />
            <h2 className="text-sm font-bold text-[#0f172a] dark:text-[#ffffff] uppercase tracking-wide">
              Where Students Leave (Page-wise Exit, Bounce &amp; Never-Returned %)
            </h2>
          </div>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8] mt-1">
            Shows on which page users exited (%), simply visited &amp; left without interacting (bounce %), and never came back (&gt;24h)
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-[#ecebe8] dark:border-white/10 p-0.5 bg-[#f1f1ef] dark:bg-white/5 text-xs font-medium">
            {(["all", "free", "paid"] as const).map((seg) => (
              <button
                key={seg}
                type="button"
                onClick={() => setSegment(seg)}
                className={`px-2.5 py-1 rounded-md capitalize transition ${
                  segment === seg
                    ? "bg-white dark:bg-[#181b20] text-[#0f172a] dark:text-white font-bold shadow-sm"
                    : "text-[#64748b] dark:text-[#94a3b8]"
                }`}
              >
                {seg === "all" ? "All Users" : seg === "free" ? "Free" : "Paid"}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-[#ecebe8] dark:border-white/10 p-0.5 bg-[#f1f1ef] dark:bg-white/5 text-xs font-medium">
            {[7, 30, 60].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-2.5 py-1 rounded-md transition ${
                  days === d
                    ? "bg-white dark:bg-[#181b20] text-[#0f172a] dark:text-white font-bold shadow-sm"
                    : "text-[#64748b] dark:text-[#94a3b8]"
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void load(segment, days)}
            disabled={loading}
            className="p-1.5 rounded-lg border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-white/5 text-[#64748b] hover:text-[#0f172a] dark:text-[#94a3b8] dark:hover:text-white transition"
            title="Refresh page drop-offs"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Top Insights Strip */}
      <div className="p-5 border-b border-[#ecebe8] dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/40 bg-rose-50/50 dark:bg-rose-950/20 p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 uppercase">
            <UserX size={12} /> #1 Never-Came-Back Page
          </div>
          <p className="text-sm font-black text-[#0f172a] dark:text-white mt-1 truncate">
            {sum?.topChurnPage?.pageGroup ?? "—"}
          </p>
          <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold mt-0.5">
            {sum?.topChurnPage ? `${sum.topChurnPage.neverCameBackSharePct}% of lost users (${sum.topChurnPage.neverCameBackCount})` : "No churned exits yet"}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase">
            <LogOut size={12} /> Highest Visited &amp; Left (Bounce)
          </div>
          <p className="text-sm font-black text-[#0f172a] dark:text-white mt-1 truncate">
            {sum?.topBouncePage?.pageGroup ?? "—"}
          </p>
          <p className="text-xs text-amber-800 dark:text-amber-300 font-semibold mt-0.5">
            {sum?.topBouncePage ? `${sum.topBouncePage.visitedAndLeftPct}% visited & left (${sum.topBouncePage.visitedAndLeftCount})` : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 bg-[#f8f8f7] dark:bg-white/[0.03] p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#475569] dark:text-[#cbd5e1] uppercase">
            <DoorOpen size={12} /> Top Session Exit Page
          </div>
          <p className="text-sm font-black text-[#0f172a] dark:text-white mt-1 truncate">
            {sum?.topExitPage?.pageGroup ?? "—"}
          </p>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8] font-semibold mt-0.5">
            {sum?.topExitPage ? `${sum.topExitPage.exitSharePct}% of all exits (${sum.topExitPage.exitCount})` : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-[#ecebe8] dark:border-white/10 bg-[#f8f8f7] dark:bg-white/[0.03] p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#475569] dark:text-[#cbd5e1] uppercase">
            <Clock size={12} /> Overall Visited &amp; Left
          </div>
          <p className="text-2xl font-black text-[#0f172a] dark:text-white mt-1 tabular-nums">
            {sum?.bounceRatePct ?? 0}%
          </p>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8] mt-0.5">
            {sum?.singlePageBounceSessions ?? 0} of {sum?.totalExits ?? 0} sessions · {sum?.neverCameBackUsers ?? 0} lost users
          </p>
        </div>
      </div>

      {/* Table */}
      {loading && !data ? (
        <div className="p-5 space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="shimmer h-10 rounded-lg" />
          ))}
        </div>
      ) : (data?.pages ?? []).length === 0 ? (
        <p className="text-xs text-[#64748b] dark:text-[#94a3b8] py-10 text-center">
          No page visit / exit events recorded in this window yet
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#f8f8f7] dark:bg-[#16181c] text-[#475569] dark:text-[#cbd5e1] font-bold border-b border-[#ecebe8] dark:border-white/10 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="py-2.5 px-5">Page</th>
                <th className="py-2.5 px-3 text-center">Visits (Users)</th>
                <th className="py-2.5 px-3">Left From Page (% of Exits)</th>
                <th className="py-2.5 px-3">Visited &amp; Left (Bounce %)</th>
                <th className="py-2.5 px-3">Never Came Back (% of Lost)</th>
                <th className="py-2.5 px-3 text-center">Avg Time</th>
                <th className="py-2.5 px-5 text-right">Lost Students</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ecebe8] dark:divide-white/10">
              {(data?.pages ?? []).map((row) => {
                const isOpen = expandedPage === row.pageGroup;
                return (
                  <Fragment key={row.pageGroup}>
                    <tr className="hover:bg-[#f8f8f7]/80 dark:hover:bg-white/[0.03] transition-colors">
                      <td className="py-3 px-5 font-bold text-[#0f172a] dark:text-white">
                        {row.pageGroup}
                      </td>
                      <td className="py-3 px-3 text-center tabular-nums">
                        <span className="font-bold text-[#0f172a] dark:text-white">{row.visits.toLocaleString()}</span>
                        <span className="text-[#64748b] dark:text-[#94a3b8]"> ({row.uniqueUsers})</span>
                      </td>
                      <td className="py-3 px-3 min-w-[160px]">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="font-bold text-[#0f172a] dark:text-white">{row.exitSharePct}%</span>
                          <span className="text-[#64748b] dark:text-[#94a3b8]">{row.exitCount} exits</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#f1f1ef] dark:bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full bg-[#1F75FE]" style={{ width: `${row.exitSharePct}%` }} />
                        </div>
                      </td>
                      <td className="py-3 px-3 min-w-[160px]">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="font-bold text-amber-700 dark:text-amber-300">{row.visitedAndLeftPct}%</span>
                          <span className="text-[#64748b] dark:text-[#94a3b8]">{row.visitedAndLeftCount} bounced</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#f1f1ef] dark:bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full bg-amber-500" style={{ width: `${row.visitedAndLeftPct}%` }} />
                        </div>
                      </td>
                      <td className="py-3 px-3 min-w-[180px]">
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="font-bold text-rose-600 dark:text-rose-400">
                            {row.neverCameBackSharePct}% share
                          </span>
                          <span className="text-[#64748b] dark:text-[#94a3b8]">
                            {row.neverCameBackCount} lost ({row.pageChurnRatePct}% churn)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#f1f1ef] dark:bg-white/10 overflow-hidden">
                          <div className="h-full rounded-full bg-rose-500" style={{ width: `${row.neverCameBackSharePct}%` }} />
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-medium text-[#475569] dark:text-[#cbd5e1] tabular-nums">
                        {fmtSec(row.avgDurationSec)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        {row.sampleLostUsers.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setExpandedPage(isOpen ? null : row.pageGroup)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1F75FE] dark:text-sky-400 hover:underline"
                          >
                            {row.sampleLostUsers.length} users
                            {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#94a3b8]">—</span>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr key={`${row.pageGroup}-expanded`} className="bg-[#f8f8f7]/80 dark:bg-white/[0.02]">
                        <td colSpan={7} className="px-5 py-3">
                          <p className="text-[11px] font-bold text-[#475569] dark:text-[#cbd5e1] mb-2">
                            Recent students who left on {row.pageGroup} and never came back:
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {row.sampleLostUsers.map((u) => (
                              <Link
                                key={u.userId}
                                href={`/users/${u.userId}`}
                                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] border border-[#ecebe8] dark:border-white/10 bg-white dark:bg-[#1b1e22] hover:border-[#1F75FE] transition text-[11px]"
                              >
                                <span className="font-bold text-[#0f172a] dark:text-white">{u.name}</span>
                                <span className="text-[#64748b] dark:text-[#94a3b8]">
                                  {new Date(u.lastSeen).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                                </span>
                              </Link>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
