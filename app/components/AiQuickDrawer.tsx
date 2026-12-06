"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sparkles,
  X,
  Send,
  RefreshCw,
  Maximize2,
  AlertCircle,
  Terminal,
} from "lucide-react";
import { MarkdownView } from "@/app/components/MarkdownView";

interface DrawerMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCount?: number;
}

function getPageContext(pathname: string): string {
  if (pathname === "/") return "Main Dashboard (/) — overview KPIs, retention cohorts, drop-offs, limit exceeded users.";
  if (pathname.startsWith("/features")) return "Features Analytics (/features) — feature usage, repeat rates, solution read times, test funnel, Compete 1v1.";
  if (pathname.startsWith("/revenue")) return "Revenue & Checkout Ops (/revenue) — MRR, conversions, checkout abandoners, custom sales.";
  if (pathname.startsWith("/grant-pass")) return "Grant Pass Console (/grant-pass) — manual Rookie Pass entitlement grants.";
  if (pathname.startsWith("/users/")) {
    const uid = pathname.replace("/users/", "").split("/")[0];
    return `Individual Student Profile (/users/${uid}) — Admin is currently inspecting student UUID ${uid}.`;
  }
  return `Admin Console (${pathname})`;
}

export function AiQuickDrawer() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<DrawerMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const idCounterRef = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, sending, open]);

  if (pathname.startsWith("/intelligence")) {
    return null;
  }

  const pageContext = getPageContext(pathname);
  const isUserPage = pathname.startsWith("/users/");
  const viewingUserId = isUserPage ? pathname.replace("/users/", "").split("/")[0] : null;

  const quickPrompts = viewingUserId
    ? [
        `Diagnose student ${viewingUserId}: what have they done, where did they struggle, and should we offer a custom sale?`,
        "Why might this student not have converted yet?",
      ]
    : [
        "What is the single biggest insight or anomaly on Rookie right now?",
        "Why are users dropping off or abandoning checkout right now?",
        "Which feature is driving the best retention this month?",
      ];

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    const userMsg: DrawerMsg = {
      id: `du-${++idCounterRef.current}`,
      role: "user",
      content: text,
    };
    const next = [...messages, userMsg];
    setMessages(next);
    if (!textOverride) setInput("");
    setSending(true);
    setError(null);

    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next.map((m) => ({ role: m.role, content: m.content })),
          pageContext,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `da-${++idCounterRef.current}`,
          role: "assistant",
          content: data.reply || "No response generated.",
          toolCount: Array.isArray(data.toolTraces) ? data.toolTraces.length : 0,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Ask Rookie AI (Ctrl/Cmd + J)"
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#2a6fb5] hover:bg-[#1d4f86] text-white text-[13px] font-semibold shadow-lg border border-white/15 transition-all"
        >
          <Sparkles size={15} />
          Ask Rookie AI
        </button>
      )}

      {open && (
        <div className="fixed inset-y-0 right-0 z-50 w-full sm:w-[440px] bg-white dark:bg-[#16181c] border-l border-[#ecebe8] dark:border-white/10 shadow-2xl flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b border-[#ecebe8] dark:border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-[8px] bg-[#e3f1ff] dark:bg-sky-950/80 flex items-center justify-center text-[#1d4f86] dark:text-sky-300 shrink-0">
                <Sparkles size={14} />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-[#0f172a] dark:text-white truncate">
                  Rookie Intelligence
                </div>
                <div className="text-[11px] text-[#64748b] dark:text-[#94a3b8] truncate">
                  openai/gpt-oss-120b · Live DB
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Link
                href="/intelligence"
                onClick={() => setOpen(false)}
                title="Open full Intelligence workspace"
                className="p-1.5 rounded-[8px] text-[#475569] dark:text-[#cbd5e1] hover:bg-[#f1f1ef] dark:hover:bg-white/10"
              >
                <Maximize2 size={15} />
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close AI drawer"
                className="p-1.5 rounded-[8px] text-[#475569] dark:text-[#cbd5e1] hover:bg-[#f1f1ef] dark:hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <div className="text-[12.5px] text-[#475569] dark:text-[#cbd5e1] leading-relaxed">
                  Ask anything about Rookie&apos;s users, retention, features, or revenue. I can query live Supabase tables directly.
                </div>
                <div className="space-y-2">
                  {quickPrompts.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => send(p)}
                      className="w-full text-left p-2.5 rounded-[10px] text-[12.5px] font-medium bg-[#f8f8f7] dark:bg-white/[0.04] hover:bg-[#e3f1ff]/60 dark:hover:bg-sky-950/30 border border-[#ecebe8] dark:border-white/10 text-[#0f172a] dark:text-[#e2e8f0] transition-colors"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={m.role === "user" ? "flex justify-end" : "flex justify-start"}
                >
                  {m.role === "user" ? (
                    <div className="max-w-[85%] px-3.5 py-2 rounded-[12px] bg-[#2a6fb5] text-white text-[13px]">
                      {m.content}
                    </div>
                  ) : (
                    <div className="w-full p-3 rounded-[12px] bg-[#f8f8f7] dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 space-y-2">
                      {typeof m.toolCount === "number" && m.toolCount > 0 && (
                        <div className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-[6px] bg-[#dcf5e7] text-[#14593a] dark:bg-emerald-950/70 dark:text-emerald-300">
                          <Terminal size={10} />
                          Verified via {m.toolCount} DB {m.toolCount === 1 ? "query" : "queries"}
                        </div>
                      )}
                      <MarkdownView content={m.content} />
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="p-3 rounded-[12px] bg-[#f8f8f7] dark:bg-[#1b1e22] border border-[#ecebe8] dark:border-white/10 flex items-center gap-2 text-[12.5px] text-[#475569] dark:text-[#cbd5e1]">
                <RefreshCw size={14} className="animate-spin text-[#2a6fb5]" />
                Querying live database & reasoning…
              </div>
            )}

            {error && (
              <div className="p-3 rounded-[10px] bg-[#fdecea] dark:bg-rose-950/40 border border-[#e7a39b] dark:border-rose-800/40 text-[12px] text-[#8f2c23] dark:text-rose-200 flex items-start gap-2">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="p-3 border-t border-[#ecebe8] dark:border-white/10 flex items-end gap-2"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Ask about this view or any metric..."
              className="flex-1 resize-none rounded-[10px] border border-[#ecebe8] dark:border-white/10 bg-[#f8f8f7] dark:bg-[#14171c] px-3 py-2 text-[12.5px] text-[#0f172a] dark:text-white placeholder:text-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#3d8fe0]"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="h-[38px] px-3.5 rounded-[10px] bg-[#2a6fb5] hover:bg-[#1d4f86] disabled:opacity-50 text-white inline-flex items-center justify-center"
            >
              <Send size={14} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
