"use client";

import { Bot, Crown } from "lucide-react";
import type { BuddyUsageSummary } from "@/lib/buddyUsage";

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

export function AiBuddyUsageCard({
  usage,
  loading,
  subtitle = "Most used AI study buddy & percentage share across all 6 mentors",
}: {
  usage?: BuddyUsageSummary | null;
  loading?: boolean;
  subtitle?: string;
}) {
  const top = usage?.topBuddy ?? null;
  const buddies = usage?.buddies ?? [];
  const totalUses = usage?.totalUses ?? 0;

  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className="px-5 pt-5 pb-4 border-b border-[#ecebe8] dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bot size={16} className="text-indigo-500 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-100 uppercase tracking-wide leading-none">
              AI Buddy Usage
            </h2>
            <p className="text-xs text-slate-400 mt-1">{subtitle}</p>
          </div>
        </div>
        {!loading && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800/40 tabular-nums">
              {totalUses.toLocaleString("en-IN")} buddy solutions
            </span>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200 tabular-nums">
              {(usage?.totalUniqueStudents ?? 0).toLocaleString("en-IN")} students
            </span>
          </div>
        )}
      </div>

      <div className="p-5 space-y-4">
        {loading ? (
          <div className="space-y-3">
            <div className="shimmer h-14 rounded-xl" />
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="shimmer h-9 rounded-lg" />
            ))}
          </div>
        ) : totalUses === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-slate-400 gap-2">
            <Bot size={28} strokeWidth={1.4} />
            <p className="text-sm font-medium">No AI buddy usage recorded yet</p>
            <p className="text-xs text-center max-w-sm">
              Usage populates from buddy-attributed question attempts and solution views.
            </p>
          </div>
        ) : (
          <>
            {/* Most Used AI Buddy Highlight */}
            {top && (
              <div className="rounded-xl bg-gradient-to-r from-indigo-50/90 via-sky-50/70 to-amber-50/60 dark:from-indigo-950/50 dark:via-sky-950/40 dark:to-amber-950/30 border border-indigo-200/80 dark:border-indigo-800/40 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-950/80 border border-amber-200 dark:border-amber-800/50 flex items-center justify-center shrink-0">
                    <Crown size={15} className="text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      Most Used AI Buddy
                    </p>
                    <p className="text-base font-bold text-[#0f172a] dark:text-white truncate">
                      {top.name}{" "}
                      <span className="text-xs font-semibold text-[#475569] dark:text-[#cbd5e1]">
                        ({top.pct}% of all usage · {top.uniqueStudents.toLocaleString("en-IN")} students)
                      </span>
                    </p>
                  </div>
                </div>
                <span className="text-lg font-black text-indigo-700 dark:text-indigo-300 tabular-nums shrink-0">
                  {top.pct}%
                </span>
              </div>
            )}

            {/* Percentage Share Breakdown across all 6 buddies */}
            <div className="space-y-3">
              {buddies.map((b, idx) => (
                <div key={b.id}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${b.dot}`} />
                      <span className="text-sm font-bold text-[#0f172a] dark:text-white truncate">
                        {b.name}
                      </span>
                      {idx === 0 && b.uses > 0 && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 shrink-0">
                          #1 Most Used
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-xs tabular-nums">
                      <span className="text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                        {b.uniqueStudents.toLocaleString("en-IN")} student{b.uniqueStudents !== 1 ? "s" : ""}
                      </span>
                      <span className="text-[11px] text-[#64748b] dark:text-[#94a3b8] w-16 text-right">
                        {b.uses.toLocaleString("en-IN")} uses
                      </span>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded border w-14 text-center ${b.badge}`}>
                        {b.pct}%
                      </span>
                    </div>
                  </div>
                  <div className="h-2 bg-[#f1f1ef] dark:bg-white/10 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${b.bar}`}
                      style={{ width: `${Math.max(b.pct, b.uses > 0 ? 2 : 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
