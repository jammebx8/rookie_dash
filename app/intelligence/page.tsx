"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  RefreshCw,
  Database,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Trash2,
  TrendingUp,
  Users,
  DollarSign,
  BookOpen,
  Cpu,
  ArrowRight,
  Layers,
  Terminal,
} from "lucide-react";
import { MarkdownView } from "@/app/components/MarkdownView";
import type { PlatformIntelligenceSnapshot } from "@/lib/aiContext";

interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTraces?: ToolTrace[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  timestamp: string;
}

const QUESTION_GROUPS = [
  {
    category: "Growth & Retention",
    tone: "sky",
    prompts: [
      "Run a full executive health check of Rookie.AI right now: what is working, what is breaking, and why?",
      "Why are users dropping off after signing up, and which stage loses the most students?",
      "Compare Free vs Paid repeat retention and explain what drives students to return on Day 2+.",
    ],
  },
  {
    category: "Monetization & Friction",
    tone: "amber",
    prompts: [
      "Why are users opening Razorpay checkout multiple times and abandoning? Inspect the top abandoners.",
      "What happens when free users cross 3 questions/day? Where are our paywall gaps leaking revenue?",
      "Analyze Free-to-Paid conversion: what feature triggers upgrades and how long do buyers take?",
    ],
  },
  {
    category: "Product & Student Behavior",
    tone: "mint",
    prompts: [
      "When do students study most (IST hours), what devices do they use, and which chapters have the lowest accuracy?",
      "Which Class (11, 12, Dropper) and Exam segment retains and converts best?",
      "How is Compete 1v1 performing from click to matchmaking, completion, and rematch?",
    ],
  },
] as const;

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

const TOOL_LABELS: Record<string, string> = {
  get_user_deep_dive: "User Deep-Dive",
  list_segment_users: "Segment Query",
  analyze_chapters_and_subjects: "Chapter & Subject Analytics",
  analyze_time_window: "Time Window Drill-Down",
  compute_behavioral_cohort: "Behavioral Cohort",
  query_table_read_only: "Supabase Table Query",
};

export default function IntelligencePage() {
  const [snapshot, setSnapshot] = useState<PlatformIntelligenceSnapshot | null>(null);
  const [modelName, setModelName] = useState("openai/gpt-oss-120b");
  const [loadingSnap, setLoadingSnap] = useState(true);
  const [refreshingSnap, setRefreshingSnap] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showSchemaModal, setShowSchemaModal] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadSnapshot = useCallback(async (forceRefresh = false) => {
    try {
      if (forceRefresh) setRefreshingSnap(true);

      const res = await fetch(`/api/ai${forceRefresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.snapshot) setSnapshot(data.snapshot);
      if (data.model) setModelName(data.model);
    } catch (err) {
      console.error("Failed to load AI snapshot:", err);
    } finally {
      setLoadingSnap(false);
      setRefreshingSnap(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/ai", { cache: "no-store" });
        const data = await res.json();
        if (!active) return;
        if (data.snapshot) setSnapshot(data.snapshot);
        if (data.model) setModelName(data.model);
      } catch (err) {
        console.error("Failed to load AI snapshot:", err);
      } finally {
        if (active) setLoadingSnap(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const sendMessage = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!promptText) setInput("");
    setSending(true);
    setError(null);

    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          pageContext: "Dedicated AI Intelligence Workspace (/intelligence)",
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: data.reply || "No response generated.",
        toolTraces: data.toolTraces ?? [],
        usage: data.usage,
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const s = snapshot?.summary;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-8 h-8 rounded-[10px] bg-[#e3f1ff] dark:bg-sky-950/80 border border-[#c9e5ff] dark:border-sky-800/40 flex items-center justify-center text-[#1d4f86] dark:text-sky-300">
              <Sparkles size={16} />
            </div>
            <h1 className="text-[22px] font-bold tracking-tight text-[#0f172a] dark:text-white">
              Rookie Intelligence
            </h1>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-[8px] bg-[#e3f1ff] text-[#1d4f86] border border-[#c9e5ff] dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-800/40">
              <Cpu size={11} />
              {modelName} · Groq
            </span>
            {snapshot && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-[8px] bg-[#dcf5e7] text-[#14593a] border border-[#b6eacd] dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800/40">
                <Database size={11} />
                Live DB Grounded
              </span>
            )}
          </div>
          <p className="text-[13px] text-[#475569] dark:text-[#cbd5e1] mt-1">
            Full-database AI analyst with live platform context and read-only SQL/Supabase drill-down tools.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSchemaModal((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium bg-white dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 text-[#334155] dark:text-[#e2e8f0] hover:bg-[#f1f1ef] dark:hover:bg-white/5 transition-colors"
          >
            <Layers size={14} />
            {showSchemaModal ? "Hide DB Context" : "DB Context"}
          </button>

          <button
            type="button"
            onClick={() => loadSnapshot(true)}
            disabled={refreshingSnap}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium bg-white dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 text-[#334155] dark:text-[#e2e8f0] hover:bg-[#f1f1ef] dark:hover:bg-white/5 transition-colors disabled:opacity-60"
          >
            <RefreshCw size={13} className={refreshingSnap ? "animate-spin" : ""} />
            Refresh DB
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium bg-white dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 text-[#d9473a] dark:text-rose-300 hover:bg-[#fdecea] dark:hover:bg-rose-950/40 transition-colors"
            >
              <Trash2 size={13} />
              New Chat
            </button>
          )}
        </div>
      </div>

      {/* Live Telemetry Context Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`${CARD} p-3.5`}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#475569] dark:text-[#cbd5e1]">
              Accounts & Onboarding
            </span>
            <Users size={14} className="text-[#2a6fb5] dark:text-sky-400" />
          </div>
          {loadingSnap ? (
            <div className="shimmer h-6 w-24 mt-1 rounded" />
          ) : (
            <>
              <div className="text-[20px] font-bold text-[#0f172a] dark:text-white">
                {s?.accounts.totalOnboardedStudents ?? 0}{" "}
                <span className="text-[13px] font-medium text-[#64748b]">
                  / {s?.accounts.totalAuthAccounts ?? 0}
                </span>
              </div>
              <div className="text-[11.5px] text-[#475569] dark:text-[#94a3b8] mt-0.5">
                {s?.accounts.onboardingCompletionPct ?? 0}% onboarded · +{s?.accounts.newSignupsLast7d ?? 0} this wk
              </div>
            </>
          )}
        </div>

        <div className={`${CARD} p-3.5`}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#475569] dark:text-[#cbd5e1]">
              Engagement (DAU / MAU)
            </span>
            <TrendingUp size={14} className="text-[#178a51] dark:text-emerald-400" />
          </div>
          {loadingSnap ? (
            <div className="shimmer h-6 w-24 mt-1 rounded" />
          ) : (
            <>
              <div className="text-[20px] font-bold text-[#0f172a] dark:text-white">
                {s?.engagement.dau ?? 0}{" "}
                <span className="text-[13px] font-medium text-[#64748b]">
                  / {s?.engagement.mau ?? 0}
                </span>
              </div>
              <div className="text-[11.5px] text-[#475569] dark:text-[#94a3b8] mt-0.5">
                {s?.engagement.stickinessPct ?? 0}% stickiness · {s?.retentionAndDropoffs.repeatUsageRatePct ?? 0}% repeat
              </div>
            </>
          )}
        </div>

        <div className={`${CARD} p-3.5`}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#475569] dark:text-[#cbd5e1]">
              30d Questions Solved
            </span>
            <BookOpen size={14} className="text-[#d69600] dark:text-amber-400" />
          </div>
          {loadingSnap ? (
            <div className="shimmer h-6 w-24 mt-1 rounded" />
          ) : (
            <>
              <div className="text-[20px] font-bold text-[#0f172a] dark:text-white">
                {(s?.activityTodayAnd30d.questionsSolved30d ?? 0).toLocaleString("en-IN")}
              </div>
              <div className="text-[11.5px] text-[#475569] dark:text-[#94a3b8] mt-0.5">
                {s?.activityTodayAnd30d.accuracy30dPct ?? 0}% acc · {s?.activityTodayAnd30d.questionsSolvedToday ?? 0} today
              </div>
            </>
          )}
        </div>

        <div className={`${CARD} p-3.5`}>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#475569] dark:text-[#cbd5e1]">
              Revenue & Passes
            </span>
            <DollarSign size={14} className="text-[#178a51] dark:text-emerald-400" />
          </div>
          {loadingSnap ? (
            <div className="shimmer h-6 w-24 mt-1 rounded" />
          ) : (
            <>
              <div className="text-[20px] font-bold text-[#0f172a] dark:text-white">
                ₹{(s?.monetizationAndFriction.totalRevenueINR ?? 0).toLocaleString("en-IN")}
              </div>
              <div className="text-[11.5px] text-[#475569] dark:text-[#94a3b8] mt-0.5">
                {s?.monetizationAndFriction.activePasses ?? 0} active · {s?.monetizationAndFriction.checkoutConversionPct ?? 0}% checkout conv
              </div>
            </>
          )}
        </div>
      </div>

      {/* Expandable Database & Context Inspector */}
      {showSchemaModal && snapshot && (
        <div className={`${CARD} p-4 space-y-3`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database size={15} className="text-[#2a6fb5] dark:text-sky-400" />
              <h2 className="text-[14px] font-bold text-[#0f172a] dark:text-white">
                Live Grounded Context ({new Date(snapshot.generatedAt).toLocaleTimeString("en-IN")})
              </h2>
            </div>
            <span className="text-[11px] text-[#64748b] dark:text-[#94a3b8]">
              18 Supabase tables + 7 product features + 6 read-only drill-down tools
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[12px]">
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">JEE Mains Bank</div>
              <div className="font-bold text-[#0f172a] dark:text-white mt-0.5">
                {(s?.gamificationAndBank.jeeMainsCount ?? 0).toLocaleString("en-IN")} Qs
              </div>
            </div>
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">JEE Adv Bank</div>
              <div className="font-bold text-[#0f172a] dark:text-white mt-0.5">
                {(s?.gamificationAndBank.jeeAdvCount ?? 0).toLocaleString("en-IN")} Qs
              </div>
            </div>
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">Signup Dropoff</div>
              <div className="font-bold text-[#d9473a] dark:text-rose-300 mt-0.5">
                {s?.retentionAndDropoffs.neverReturnedAfterSignup.droppedPct ?? 0}%
              </div>
            </div>
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">Multi-Checkout</div>
              <div className="font-bold text-[#b45309] dark:text-amber-300 mt-0.5">
                {s?.monetizationAndFriction.multiCheckoutOpeners.multiAbandonedCount ?? 0} abandoned
              </div>
            </div>
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">&gt;3 Q/Day Solvers</div>
              <div className="font-bold text-[#0f172a] dark:text-white mt-0.5">
                {s?.monetizationAndFriction.limitExceededUsers.exceeded3QDayUsers ?? 0} users
              </div>
            </div>
            <div className="p-2.5 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.04] border border-[#ecebe8] dark:border-white/10">
              <div className="text-[#64748b] text-[10.5px] font-semibold uppercase">Mobile Share</div>
              <div className="font-bold text-[#0f172a] dark:text-white mt-0.5">
                {s?.engagement.mobilePct ?? 0}% mobile
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Conversational Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Chat Column */}
        <div className={`${CARD} lg:col-span-8 flex flex-col min-h-[600px] max-h-[calc(100vh-210px)] overflow-hidden`}>
          {/* Thread */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
            {messages.length === 0 ? (
              <div className="space-y-6 py-2">
                <div className="p-4 rounded-[12px] bg-[#f3f9ff] dark:bg-sky-950/30 border border-[#c9e5ff] dark:border-sky-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-[14px] font-bold text-[#1d4f86] dark:text-sky-300 flex items-center gap-1.5">
                      <Sparkles size={15} />
                      One-Click Platform Diagnosis
                    </div>
                    <p className="text-[12.5px] text-[#334155] dark:text-[#cbd5e1]">
                      Let <code className="font-mono text-[11.5px]">{modelName}</code> audit signups, retention cohorts, feature funnels, paywall leaks, and checkout behavior across the live database.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      sendMessage(
                        "Run a comprehensive diagnostic audit of Rookie.AI right now. Cover: (1) Signup & onboarding drop-offs, (2) Engagement & retention cohorts (Free vs Paid, feature repeat rates), (3) Where students struggle or abandon (chapters, test funnel, Compete), and (4) Revenue & paywall friction (multi-checkout abandoners & >3Q/day solvers). Explain WHY each pattern is happening and list the top 5 high-impact actions."
                      )
                    }
                    disabled={sending}
                    className="shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-[8px] text-[13px] font-semibold bg-[#2a6fb5] hover:bg-[#1d4f86] text-white transition-colors shadow-sm disabled:opacity-60"
                  >
                    Run Full Diagnosis
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="space-y-4">
                  {QUESTION_GROUPS.map((group) => (
                    <div key={group.category} className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748b] dark:text-[#94a3b8]">
                        {group.category}
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        {group.prompts.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            onClick={() => sendMessage(prompt)}
                            disabled={sending}
                            className="text-left p-3 rounded-[10px] bg-[#f8f8f7] dark:bg-white/[0.03] hover:bg-[#e3f1ff]/60 dark:hover:bg-sky-950/30 border border-[#ecebe8] dark:border-white/10 hover:border-[#a3d4ff] dark:hover:border-sky-800/60 transition-colors flex items-center justify-between gap-3 group"
                          >
                            <span className="text-[13px] font-medium text-[#0f172a] dark:text-[#e2e8f0]">
                              {prompt}
                            </span>
                            <ArrowRight
                              size={14}
                              className="shrink-0 text-[#64748b] group-hover:text-[#2a6fb5] dark:group-hover:text-sky-400 transition-colors"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === "user" ? "flex justify-end" : "flex justify-start"}
                >
                  {msg.role === "user" ? (
                    <div className="max-w-[85%] px-4 py-2.5 rounded-[14px] rounded-br-[4px] bg-[#2a6fb5] text-white text-[13.5px] leading-relaxed shadow-sm">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full rounded-[14px] bg-[#f8f8f7] dark:bg-[#14171c] border border-[#ecebe8] dark:border-white/10 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#ecebe8] dark:border-white/10">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-[6px] bg-[#e3f1ff] dark:bg-sky-950/80 flex items-center justify-center text-[#1d4f86] dark:text-sky-300">
                            <Sparkles size={13} />
                          </div>
                          <span className="text-[12px] font-bold text-[#0f172a] dark:text-white">
                            Rookie Intelligence
                          </span>
                          {msg.toolTraces && msg.toolTraces.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-[6px] bg-[#dcf5e7] text-[#14593a] dark:bg-emerald-950/70 dark:text-emerald-300">
                              <CheckCircle2 size={11} />
                              {msg.toolTraces.length} DB {msg.toolTraces.length === 1 ? "query" : "queries"}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748b] hover:text-[#0f172a] dark:text-[#94a3b8] dark:hover:text-white px-2 py-1 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/5"
                        >
                          {copiedId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                          {copiedId === msg.id ? "Copied" : "Copy"}
                        </button>
                      </div>

                      {/* Tool Traces */}
                      {msg.toolTraces && msg.toolTraces.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.toolTraces.map((tr, idx) => (
                            <span
                              key={idx}
                              title={JSON.stringify(tr.args)}
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-[6px] bg-white dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 text-[#475569] dark:text-[#cbd5e1]"
                            >
                              <Terminal size={10} className="text-[#2a6fb5] dark:text-sky-400" />
                              {TOOL_LABELS[tr.name] ?? tr.name}
                              <span className="text-[#94a3b8]">({tr.durationMs}ms)</span>
                            </span>
                          ))}
                        </div>
                      )}

                      <MarkdownView content={msg.content} />

                      {msg.usage && msg.usage.total_tokens > 0 && (
                        <div className="pt-2 border-t border-[#ecebe8] dark:border-white/10 text-[11px] text-[#64748b] dark:text-[#94a3b8] flex items-center justify-between">
                          <span>
                            Tokens: {msg.usage.prompt_tokens.toLocaleString("en-IN")} in ·{" "}
                            {msg.usage.completion_tokens.toLocaleString("en-IN")} out
                          </span>
                          <span>{new Date(msg.timestamp).toLocaleTimeString("en-IN")}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="rounded-[14px] bg-[#f8f8f7] dark:bg-[#14171c] border border-[#ecebe8] dark:border-white/10 p-4 flex items-center gap-3">
                <RefreshCw size={15} className="animate-spin text-[#2a6fb5] dark:text-sky-400" />
                <div className="text-[13px] text-[#334155] dark:text-[#cbd5e1]">
                  Analyzing live platform telemetry & querying Supabase tables with{" "}
                  <code className="font-mono text-[12px]">{modelName}</code>…
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-[12px] bg-[#fdecea] dark:bg-rose-950/40 border border-[#e7a39b] dark:border-rose-800/40 p-3 flex items-start gap-2.5 text-[12.5px] text-[#8f2c23] dark:text-rose-200">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <div>{error}</div>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Prompt Composer */}
          <div className="p-3.5 border-t border-[#ecebe8] dark:border-white/10 bg-white dark:bg-[#1b1e22]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="flex items-end gap-2.5"
            >
              <textarea
                ref={textareaRef}
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Ask anything about Rookie's users, retention, chapters, revenue, checkouts, or paste a user name/email/UUID..."
                className="flex-1 resize-none rounded-[10px] border border-[#ecebe8] dark:border-white/10 bg-[#f8f8f7] dark:bg-[#14171c] px-3.5 py-2.5 text-[13px] text-[#0f172a] dark:text-white placeholder:text-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#3d8fe0]"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="h-[42px] px-4 rounded-[10px] bg-[#2a6fb5] hover:bg-[#1d4f86] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Send size={14} />
                Ask
              </button>
            </form>
          </div>
        </div>

        {/* Right Quick Diagnostics Rail */}
        <div className="lg:col-span-4 space-y-4">
          <div className={`${CARD} p-4 space-y-3`}>
            <h2 className="text-[13.5px] font-bold text-[#0f172a] dark:text-white flex items-center gap-2">
              <Terminal size={14} className="text-[#2a6fb5] dark:text-sky-400" />
              Live DB Capabilities
            </h2>
            <p className="text-[12px] text-[#475569] dark:text-[#cbd5e1] leading-relaxed">
              The LLM holds full platform context plus live read-only tools to inspect individual records on demand:
            </p>
            <ul className="space-y-1.5 text-[12px] text-[#334155] dark:text-[#cbd5e1]">
              <li className="flex items-start gap-2">
                <CheckCircle2 size={13} className="text-[#178a51] dark:text-emerald-400 shrink-0 mt-0.5" />
                <span><strong>User Deep-Dive</strong>: look up any student by name, email, phone, or UUID</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 size={13} className="text-[#178a51] dark:text-emerald-400 shrink-0 mt-0.5" />
                <span><strong>Segment Lists</strong>: checkout abandoners, power free users, dropped signups</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 size={13} className="text-[#178a51] dark:text-emerald-400 shrink-0 mt-0.5" />
                <span><strong>Cohort & IST Patterns</strong>: Class/Exam retention, late-night hours, test scores</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 size={13} className="text-[#178a51] dark:text-emerald-400 shrink-0 mt-0.5" />
                <span><strong>Raw Table Queries</strong>: read-only access across all 19 Supabase tables</span>
              </li>
            </ul>
          </div>

          <div className={`${CARD} p-4 space-y-2.5`}>
            <h2 className="text-[13.5px] font-bold text-[#0f172a] dark:text-white">
              Quick Drill-Downs
            </h2>
            {[
              {
                label: "Inspect top multi-checkout abandoners",
                prompt:
                  "List the top 10 users who opened checkout multiple times and still haven't paid, inspect their activity, and suggest who should get a custom sale offer.",
              },
              {
                label: "Find power free users hitting limits",
                prompt:
                  "Who are our top 10 most active free users right now? Check which features they use most and whether they're bypassing paywalls via Practice.",
              },
              {
                label: "Audit recent dropped signups",
                prompt:
                  "Inspect the most recent signups who dropped off after 0 or 1 day. Did they fail during onboarding or after trying a specific chapter?",
              },
              {
                label: "Compare JEE vs NEET vs Class 11/12/Dropper",
                prompt:
                  "Run a class and exam cohort breakdown: which class and exam segment has the highest repeat usage, question volume, and paid conversion?",
              },
              {
                label: "Explain last 7 days trend",
                prompt:
                  "Analyze the last 7 days day-by-day (signups, DAU, questions solved, checkouts, paid orders) and explain any spikes or dips.",
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={sending}
                onClick={() => sendMessage(item.prompt)}
                className="w-full text-left px-3 py-2 rounded-[8px] text-[12.5px] font-medium bg-[#f8f8f7] dark:bg-white/[0.03] hover:bg-[#e3f1ff]/60 dark:hover:bg-sky-950/30 border border-[#ecebe8] dark:border-white/10 text-[#334155] dark:text-[#e2e8f0] flex items-center justify-between gap-2 transition-colors disabled:opacity-50"
              >
                <span>{item.label}</span>
                <ArrowRight size={13} className="shrink-0 text-[#64748b]" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
