"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Mail,
  Send,
  Users,
  RefreshCw,
  Search,
  Plus,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Clock,
  UserCheck,
  UserX,
  Trash2,
  FileText,
  ArrowLeft,
  Zap,
  Filter,
  Crown,
  Info,
  Copy,
  RotateCcw,
} from "lucide-react";

// ─── Types ───────────────────────────────────────────────────────────────────

interface InactiveUser {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string;
  createdAt: string;
  lastSeen: string | null;
  inactiveDays: number;
  totalAttempts: number;
  tier: "paid" | "trial" | "free";
  signupDateIST: string;
}

interface Campaign {
  id: string;
  name: string;
  subject: string;
  html_body: string;
  plain_body: string;
  banner_url: string | null;
  status: "draft" | "sending" | "sent" | "failed";
  sent_count: number;
  failed_count: number;
  opened_count: number;
  returned_count: number;  // visited website/app after email
  active_count: number;    // solved a question after email
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

interface CampaignRecipient {
  id: string;
  campaign_id: string;
  user_id: string;
  email: string;
  name: string;
  status: "sent" | "failed" | "dry_run";
  error_msg: string | null;
  sent_at: string;
  returned_at: string | null;  // visited website/app
  active_at: string | null;    // solved a question
}

type View = "list" | "compose" | "detail";
type TierFilter = "all" | "free" | "trial" | "paid";

// ─── Shared styles ────────────────────────────────────────────────────────────

const CARD =
  "bg-white dark:bg-[#1b1e22] rounded-[16px] border border-[#ecebe8] dark:border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.04)]";

const INPUT =
  "w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl focus:bg-white dark:focus:bg-white/10 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/30";

const BTN_PRIMARY =
  "flex items-center gap-2 px-4 py-2.5 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 dark:disabled:bg-white/10 disabled:text-slate-400 text-white font-semibold text-sm rounded-xl shadow-sm transition-all disabled:cursor-not-allowed";

const BTN_SECONDARY =
  "flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-white/5 hover:bg-slate-50 dark:hover:bg-white/10 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 font-medium text-sm rounded-xl transition-all";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusBadge(status: Campaign["status"]) {
  const map: Record<Campaign["status"], string> = {
    draft: "bg-slate-100 text-slate-600 border-slate-200",
    sending: "bg-amber-100 text-amber-700 border-amber-200 animate-pulse",
    sent: "bg-emerald-100 text-emerald-700 border-emerald-200",
    failed: "bg-rose-100 text-rose-700 border-rose-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border capitalize ${map[status]}`}
    >
      {status}
    </span>
  );
}

function tierBadge(tier: InactiveUser["tier"]) {
  if (tier === "paid")
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full">
        <Crown size={10} /> Paid
      </span>
    );
  if (tier === "trial")
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-full">
        Trial
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full dark:bg-white/5 dark:text-slate-400 dark:border-white/10">
      Free
    </span>
  );
}

// ─── Default HTML template ────────────────────────────────────────────────────

const DEFAULT_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Rookie</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
         style="background:#ffffff;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"
               style="max-width:560px;width:100%;font-family:Arial,Helvetica,sans-serif;color:#10264a;">

          <!-- Banner (replace src with a hosted image URL) -->
          <!-- <tr><td style="padding:0;line-height:0;">
            <img src="YOUR_BANNER_URL" alt="Rookie" width="560"
                 style="display:block;width:100%;max-width:560px;height:auto;border:0;">
          </td></tr> -->

          <!-- Body -->
          <tr>
            <td style="padding:28px 30px 8px;">
              <p style="margin:0 0 18px;font-size:16px;line-height:1.65;">Hey {{name}},</p>
              <p style="margin:0 0 16px;font-size:16px;line-height:1.65;">
                Write your personalised message here. Use {{name}} to greet each user by name.
              </p>
            </td>
          </tr>

          <!-- CTA Button -->
          <tr>
            <td align="center" style="padding:4px 30px 30px;">
              <a href="https://rookie-ai.vercel.app/"
                 style="display:inline-block;padding:14px 30px;background:#ffc64d;color:#71391f;
                        font-size:16px;font-weight:700;text-decoration:none;border-radius:28px;">
                Start Practicing &rarr;
              </a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 30px 24px;border-top:1px solid #eeeeee;">
              <p style="margin:0;font-size:14px;color:#71391f;font-weight:700;">— Team Rookie</p>
              <p style="margin:12px 0 0;font-size:11px;color:#9299a5;text-align:center;">
                You're receiving this because you have a Rookie account.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

const DEFAULT_PLAIN = `Hey {{name}},

Write your message here.

Start practicing: https://rookie-ai.vercel.app/

— Team Rookie`;

// ═══════════════════════════════════════════════════════════════════════════════
// Main Page
// ═══════════════════════════════════════════════════════════════════════════════

export default function CampaignsPage() {
  const [view, setView] = useState<View>("list");
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Stable callback — won't cause infinite re-renders in CampaignDetailView
  const handleCampaignRefresh = useCallback((updated: Campaign) => {
    setSelectedCampaign(updated);
  }, []);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          {view !== "list" && (
            <button
              onClick={() => {
                setView("list");
                setSelectedCampaign(null);
              }}
              className="p-2 rounded-xl bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 transition-colors"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-100 dark:border-sky-900/50 flex items-center justify-center text-sky-600 shadow-sm">
            <Mail size={22} />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              {view === "list"
                ? "Email Campaigns"
                : view === "compose"
                ? "New Campaign"
                : selectedCampaign?.name ?? "Campaign Detail"}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {view === "list"
                ? "Target inactive users, send bulk emails, and track re-engagement."
                : view === "compose"
                ? "Compose and send a targeted email to inactive users."
                : "View send results and monitor who came back."}
            </p>
          </div>
        </div>

        {view === "list" && (
          <button
            onClick={() => setView("compose")}
            className={BTN_PRIMARY}
          >
            <Plus size={16} /> New Campaign
          </button>
        )}
      </div>

      {/* Persistent admin password bar */}
      <div className={`${CARD} p-4 flex flex-col sm:flex-row sm:items-center gap-3`}>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">
          <Zap size={14} className="text-amber-500" /> Admin Password
        </div>
        <div className="relative flex-1 max-w-xs">
          <input
            type={showPassword ? "text" : "password"}
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
            placeholder="Enter Lynx admin password"
            className={INPUT}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
          >
            {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        {adminPassword && (
          <span className="text-xs text-emerald-600 font-medium flex items-center gap-1">
            <CheckCircle2 size={13} /> Password set
          </span>
        )}
      </div>

      {/* Views */}
      {view === "list" && (
        <CampaignListView
          adminPassword={adminPassword}
          onView={(c) => {
            setSelectedCampaign(c);
            setView("detail");
          }}
        />
      )}
      {view === "compose" && (
        <ComposeView
          adminPassword={adminPassword}
          onCreated={() => setView("list")}
        />
      )}
      {view === "detail" && selectedCampaign && (
        <CampaignDetailView
          campaign={selectedCampaign}
          adminPassword={adminPassword}
          onBack={() => {
            setView("list");
            setSelectedCampaign(null);
          }}
          onRefresh={handleCampaignRefresh}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Campaign List View
// ═══════════════════════════════════════════════════════════════════════════════

function CampaignListView({
  adminPassword,
  onView,
}: {
  adminPassword: string;
  onView: (c: Campaign) => void;
}) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/campaigns");
      const data = await res.json();
      setCampaigns(data.campaigns ?? []);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (id: string, name: string) => {
    if (!adminPassword) {
      setError("Enter admin password first.");
      return;
    }
    if (!confirm(`Delete campaign "${name}"? This cannot be undone.`)) return;
    setDeleting(id);
    try {
      const res = await fetch(`/api/campaigns/${id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminPassword }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error);
      }
      setCampaigns((prev) => prev.filter((c) => c.id !== id));
    } catch (e) {
      setError(String(e));
    } finally {
      setDeleting(null);
    }
  };

  const filtered = campaigns.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.subject.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700 flex items-start gap-2">
          <AlertCircle size={16} className="shrink-0 mt-0.5" /> {error}
        </div>
      )}

      {/* Search + refresh */}
      <div className="flex gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaigns..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/20 text-slate-900 dark:text-white placeholder:text-slate-400"
          />
        </div>
        <button onClick={load} disabled={loading} className={BTN_SECONDARY}>
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {/* Campaign cards */}
      {loading ? (
        <div className="py-16 flex flex-col items-center gap-3 text-slate-400">
          <RefreshCw size={22} className="animate-spin text-sky-500" />
          <span className="text-sm">Loading campaigns…</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className={`${CARD} py-16 flex flex-col items-center gap-3 text-slate-400`}>
          <Mail size={32} className="opacity-30" />
          <span className="text-sm">
            {search ? "No campaigns match your search." : "No campaigns yet. Create your first one!"}
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => (
            <div
              key={c.id}
              className={`${CARD} p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4`}
            >
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-100 dark:border-sky-900/50 flex items-center justify-center text-sky-600 shrink-0">
                  <Mail size={18} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-900 dark:text-white text-sm truncate">
                      {c.name}
                    </span>
                    {statusBadge(c.status)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    Subject: {c.subject}
                  </div>
                  <div className="flex items-center gap-4 mt-1.5 flex-wrap">
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Send size={11} /> {c.sent_count} sent
                    </span>
                    {c.failed_count > 0 && (
                      <span className="text-[11px] text-rose-500 flex items-center gap-1">
                        <AlertCircle size={11} /> {c.failed_count} failed
                      </span>
                    )}
                    {c.returned_count > 0 && (
                      <span className="text-[11px] text-sky-600 flex items-center gap-1">
                        <UserCheck size={11} /> {c.returned_count} returned
                      </span>
                    )}
                    {(c.active_count ?? 0) > 0 && (
                      <span className="text-[11px] text-emerald-600 flex items-center gap-1">
                        <Zap size={11} /> {c.active_count} active
                      </span>
                    )}
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Clock size={11} /> {fmtDate(c.sent_at ?? c.created_at)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => onView(c)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900/50 rounded-lg hover:bg-sky-100 transition-colors"
                >
                  <BarChart3 size={13} /> View
                </button>
                {c.status === "draft" && (
                  <button
                    onClick={() => handleDelete(c.id, c.name)}
                    disabled={deleting === c.id}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors disabled:opacity-50"
                  >
                    {deleting === c.id ? (
                      <RefreshCw size={13} className="animate-spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Compose View
// ═══════════════════════════════════════════════════════════════════════════════

function ComposeView({
  adminPassword,
  onCreated,
}: {
  adminPassword: string;
  onCreated: () => void;
}) {
  // User targeting
  const [inactiveDays, setInactiveDays] = useState(7);
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [users, setUsers] = useState<InactiveUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [usersFetched, setUsersFetched] = useState(false);

  // Campaign form
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [htmlBody, setHtmlBody] = useState(DEFAULT_HTML);
  const [plainBody, setPlainBody] = useState(DEFAULT_PLAIN);
  const [showHtmlPreview, setShowHtmlPreview] = useState(false);
  const [htmlTab, setHtmlTab] = useState<"html" | "plain">("html");

  // Sender account config
  const [defaultSender, setDefaultSender] = useState<{
    email: string;
    name: string;
    hasPassword: boolean;
  } | null>(null);
  const [fromEmail, setFromEmail] = useState("");
  const [fromName, setFromName] = useState("");
  const [gmailPassword, setGmailPassword] = useState("");
  const [showGmailPassword, setShowGmailPassword] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/campaigns/sender")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const def = {
          email: (data.defaultEmail as string) || "",
          name: (data.defaultName as string) || "Rookie",
          hasPassword: Boolean(data.hasDefaultPassword),
        };
        setDefaultSender(def);
        setFromEmail((prev) => prev || def.email);
        setFromName((prev) => prev || def.name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Send state
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Batch progress
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; sent: number; failed: number } | null>(null);
  const abortRef = useRef(false);

  const BATCH_SIZE = 15; // ~22s per batch at 1.5s delay — well within 60s limit

  const fetchUsers = async () => {
    setLoadingUsers(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        inactiveDays: String(inactiveDays),
        tier: tierFilter,
        limit: "1000",
      });
      const res = await fetch(`/api/campaigns/inactive-users?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setUsers(data.users ?? []);
      setUsersFetched(true);
      // Auto-select all by default
      setSelectedUsers(new Set((data.users ?? []).map((u: InactiveUser) => u.userId)));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingUsers(false);
    }
  };

  const toggleUser = (uid: string) => {
    setSelectedUsers((prev) => {
      const next = new Set(prev);
      next.has(uid) ? next.delete(uid) : next.add(uid);
      return next;
    });
  };

  const toggleAll = () => {
    const visible = filteredUsers.map((u) => u.userId);
    const allSelected = visible.every((uid) => selectedUsers.has(uid));
    setSelectedUsers((prev) => {
      const next = new Set(prev);
      allSelected ? visible.forEach((uid) => next.delete(uid)) : visible.forEach((uid) => next.add(uid));
      return next;
    });
  };

  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase())
  );

  const selectedList = users.filter((u) => selectedUsers.has(u.userId));

  const trimmedFromEmail = fromEmail.trim();
  const isDefaultSenderEmail = Boolean(
    defaultSender?.email &&
      trimmedFromEmail.toLowerCase() === defaultSender.email.toLowerCase()
  );
  const hasEnvPasswordForSender =
    isDefaultSenderEmail && Boolean(defaultSender?.hasPassword);
  const passwordRequired = !dryRun && !hasEnvPasswordForSender;
  const isMissingRequiredPassword = passwordRequired && !gmailPassword.trim();

  const handleSend = async () => {
    setError(null);
    setSuccess(null);
    setBatchProgress(null);
    abortRef.current = false;

    if (!adminPassword) { setError("Enter admin password first."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedFromEmail)) {
      setError("Enter a valid sender Gmail ID.");
      return;
    }
    if (isMissingRequiredPassword) {
      setError(`Enter the Gmail App Password for ${trimmedFromEmail}.`);
      return;
    }
    if (!name.trim()) { setError("Campaign name is required."); return; }
    if (!subject.trim()) { setError("Email subject is required."); return; }
    if (!htmlBody.trim()) { setError("HTML body is required."); return; }
    if (selectedList.length === 0) { setError("Select at least one recipient."); return; }

    const resolvedFromName = fromName.trim() || defaultSender?.name || "Rookie";
    if (
      !dryRun &&
      !confirm(
        `Send this email from ${resolvedFromName} <${trimmedFromEmail}> to ${selectedList.length} user(s)? This action cannot be undone.`
      )
    ) {
      return;
    }

    setCreating(true);
    let campaignId: string;

    try {
      const createRes = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, subject, htmlBody, plainBody, adminPassword }),
      });
      const createData = await createRes.json();
      if (!createRes.ok) throw new Error(createData.error);
      campaignId = createData.campaign.id;
    } catch (e) {
      setError(`Failed to create campaign: ${e}`);
      setCreating(false);
      return;
    }

    setCreating(false);
    setSending(true);

    // Split into batches and send one at a time
    const allRecipients = selectedList.map((u) => ({
      userId: u.userId,
      email: u.email,
      name: u.name,
    }));

    const batches: typeof allRecipients[] = [];
    for (let i = 0; i < allRecipients.length; i += BATCH_SIZE) {
      batches.push(allRecipients.slice(i, i + BATCH_SIZE));
    }

    let totalSent = 0;
    let totalFailed = 0;
    let currentBatchIdx = 0;
    setBatchProgress({ done: 0, total: allRecipients.length, sent: 0, failed: 0 });

    try {
      for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
        currentBatchIdx = batchIdx;
        if (abortRef.current) {
          setError(`Cancelled after ${totalSent} sent.`);
          break;
        }

        const batch = batches[batchIdx];
        const isFirstBatch = batchIdx === 0;
        const isLastBatch = batchIdx === batches.length - 1;

        const sendRes = await fetch(`/api/campaigns/${campaignId}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            adminPassword,
            dryRun,
            recipients: batch,
            isFirstBatch,
            isLastBatch,
            fromEmail: trimmedFromEmail,
            fromName: resolvedFromName,
            ...(gmailPassword.trim() ? { gmailPassword: gmailPassword.trim() } : {}),
          }),
        });

        const sendData = await sendRes.json();
        if (!sendRes.ok) throw new Error(sendData.error);

        totalSent += sendData.sentCount ?? 0;
        totalFailed += sendData.failedCount ?? 0;

        const doneSoFar = Math.min(
          (batchIdx + 1) * BATCH_SIZE,
          allRecipients.length
        );
        setBatchProgress({
          done: doneSoFar,
          total: allRecipients.length,
          sent: totalSent,
          failed: totalFailed,
        });
      }

      if (!abortRef.current) {
        setSuccess(
          dryRun
            ? `Dry run complete: ${totalSent} recipients previewed.`
            : `Done! ${totalSent} sent, ${totalFailed} failed.`
        );
        if (!dryRun) setTimeout(onCreated, 2000);
      }
    } catch (e) {
      if (currentBatchIdx === 0 && totalSent === 0 && totalFailed === 0) {
        // Clean up unused draft if batch 0 failed before sending (e.g. wrong Gmail password)
        fetch(`/api/campaigns/${campaignId}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adminPassword }),
        }).catch(() => {});
      }
      setError(`Send failed: ${e}. ${totalSent} emails were sent before this error.`);
    } finally {
      setSending(false);
    }
  };

  const handleAbort = () => {
    abortRef.current = true;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* ── Left: User targeting ── */}
      <div className="xl:col-span-5 space-y-5">
        <div className={`${CARD} p-5 space-y-4`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Users size={16} className="text-sky-500" /> Target Audience
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                Inactive for (days)
              </label>
              <select
                value={inactiveDays}
                onChange={(e) => setInactiveDays(Number(e.target.value))}
                className={INPUT}
              >
                {[3, 5, 7, 10, 14, 21, 30, 60, 90].map((d) => (
                  <option key={d} value={d}>{d} days</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                Tier
              </label>
              <select
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as TierFilter)}
                className={INPUT}
              >
                <option value="all">All tiers</option>
                <option value="free">Free only</option>
                <option value="trial">Trial only</option>
                <option value="paid">Paid only</option>
              </select>
            </div>
          </div>

          <button
            onClick={fetchUsers}
            disabled={loadingUsers}
            className={`${BTN_PRIMARY} w-full justify-center`}
          >
            {loadingUsers ? (
              <><RefreshCw size={15} className="animate-spin" /> Loading users…</>
            ) : (
              <><Filter size={15} /> Fetch Inactive Users</>
            )}
          </button>
        </div>

        {/* User list */}
        {usersFetched && (
          <div className={`${CARD} p-5 space-y-3`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {users.length} inactive users found
              </span>
              <span className="text-xs text-sky-600 font-medium">
                {selectedUsers.size} selected
              </span>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search users…"
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-lg focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-400"
              />
            </div>

            {/* Select all toggle */}
            <div
              className="flex items-center gap-2 cursor-pointer select-none"
              onClick={toggleAll}
            >
              <div
                className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${
                  filteredUsers.every((u) => selectedUsers.has(u.userId)) && filteredUsers.length > 0
                    ? "bg-sky-500 border-sky-500"
                    : "border-slate-300 dark:border-white/20"
                }`}
              >
                {filteredUsers.every((u) => selectedUsers.has(u.userId)) && filteredUsers.length > 0 && (
                  <CheckCircle2 size={12} className="text-white" strokeWidth={3} />
                )}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Select / deselect all ({filteredUsers.length})
              </span>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1 pr-1">
              {filteredUsers.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">No users match.</div>
              ) : (
                filteredUsers.map((u) => (
                  <div
                    key={u.userId}
                    onClick={() => toggleUser(u.userId)}
                    className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-colors ${
                      selectedUsers.has(u.userId)
                        ? "bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900/50"
                        : "hover:bg-slate-50 dark:hover:bg-white/5 border border-transparent"
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                        selectedUsers.has(u.userId)
                          ? "bg-sky-500 border-sky-500"
                          : "border-slate-300 dark:border-white/20"
                      }`}
                    >
                      {selectedUsers.has(u.userId) && (
                        <CheckCircle2 size={10} className="text-white" strokeWidth={3} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                          {u.name}
                        </span>
                        {tierBadge(u.tier)}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">{u.email}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] font-semibold text-orange-600">
                        {u.inactiveDays}d inactive
                      </div>
                      <div className="text-[11px] text-slate-400">{u.totalAttempts} attempts</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Right: Email composer ── */}
      <div className="xl:col-span-7 space-y-5">
        <div className={`${CARD} p-5 space-y-4`}>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <FileText size={16} className="text-sky-500" /> Email Content
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
              Campaign Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. JEE Main Reactivation Jan 2025"
              className={INPUT}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
              Email Subject Line *
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. JEE Main is almost here. Let's get back to practice."
              className={INPUT}
            />
          </div>

          {/* HTML / Plain tabs */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex gap-1">
                {(["html", "plain"] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setHtmlTab(tab)}
                    className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors uppercase ${
                      htmlTab === tab
                        ? "bg-sky-500 text-white"
                        : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"
                    }`}
                  >
                    {tab === "html" ? "HTML Body" : "Plain Text"}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setHtmlBody(DEFAULT_HTML);
                    setPlainBody(DEFAULT_PLAIN);
                  }}
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-600 transition-colors"
                  title="Reset to default template"
                >
                  <RotateCcw size={11} /> Reset template
                </button>
                {htmlTab === "html" && (
                  <button
                    onClick={() => setShowHtmlPreview((v) => !v)}
                    className="flex items-center gap-1 text-[11px] text-sky-600 hover:text-sky-700 transition-colors"
                  >
                    {showHtmlPreview ? <EyeOff size={11} /> : <Eye size={11} />}
                    {showHtmlPreview ? "Edit" : "Preview"}
                  </button>
                )}
              </div>
            </div>

            <div className="text-[11px] text-slate-400 mb-2 flex items-center gap-1">
              <Info size={11} /> Use <code className="bg-slate-100 dark:bg-white/10 px-1 rounded">{"{{name}}"}</code> to personalise with the recipient&apos;s name.
            </div>

            {htmlTab === "html" ? (
              showHtmlPreview ? (
                <div className="border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
                  <div className="bg-slate-100 dark:bg-white/5 px-3 py-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-medium border-b border-slate-200 dark:border-white/10">
                    Preview (name = &quot;Student&quot;)
                  </div>
                  <iframe
                    srcDoc={htmlBody.replaceAll("{{name}}", "Student").replaceAll("{{NAME}}", "STUDENT")}
                    className="w-full h-72 bg-white"
                    title="Email preview"
                    sandbox="allow-same-origin"
                  />
                </div>
              ) : (
                <textarea
                  value={htmlBody}
                  onChange={(e) => setHtmlBody(e.target.value)}
                  rows={12}
                  className={`${INPUT} font-mono text-xs resize-y`}
                  placeholder="Paste or write your HTML email body here…"
                />
              )
            ) : (
              <textarea
                value={plainBody}
                onChange={(e) => setPlainBody(e.target.value)}
                rows={8}
                className={`${INPUT} font-mono text-xs resize-y`}
                placeholder="Plain-text fallback…"
              />
            )}
          </div>
        </div>

        {/* Sender Gmail Account */}
        <div className={`${CARD} p-5 space-y-4`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Mail size={16} className="text-sky-500" /> Sender Gmail Account
            </div>
            {defaultSender?.email && !isDefaultSenderEmail && (
              <button
                type="button"
                onClick={() => {
                  setFromEmail(defaultSender.email);
                  setFromName(defaultSender.name);
                  setGmailPassword("");
                }}
                className="flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:text-sky-700 transition-colors"
              >
                <RotateCcw size={11} /> Use default ({defaultSender.email})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                From Gmail ID *
              </label>
              <input
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                placeholder={defaultSender?.email || "e.g. yourname@gmail.com"}
                className={INPUT}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                Sender Name
              </label>
              <input
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                placeholder={defaultSender?.name || "Rookie"}
                className={INPUT}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Gmail App Password {passwordRequired ? "*" : ""}
              </label>
              {hasEnvPasswordForSender ? (
                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  Optional · .env password ready
                </span>
              ) : dryRun ? (
                <span className="text-[11px] font-medium text-slate-400">
                  Optional for dry run
                </span>
              ) : (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Required for this Gmail ID
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showGmailPassword ? "text" : "password"}
                value={gmailPassword}
                onChange={(e) => setGmailPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={
                  hasEnvPasswordForSender
                    ? "Using server .env password (leave blank unless overriding)"
                    : "Enter 16-character Gmail App Password"
                }
                className={`${INPUT} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowGmailPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
              >
                {showGmailPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1">
              <Info size={11} className="shrink-0" />
              {hasEnvPasswordForSender
                ? `Leave blank to send with the configured .env password for ${defaultSender?.email}.`
                : "Use a Google App Password (Google Account → Security → 2-Step Verification → App passwords)."}
            </p>
          </div>
        </div>

        {/* Send controls */}
        <div className={`${CARD} p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              Ready to send to{" "}
              <span className="text-sky-600">{selectedList.length} recipients</span>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <div
                className={`w-9 h-5 rounded-full transition-colors ${dryRun ? "bg-amber-400" : "bg-slate-200 dark:bg-white/10"}`}
                onClick={() => setDryRun((v) => !v)}
              >
                <div
                  className={`w-4 h-4 bg-white rounded-full shadow m-0.5 transition-transform ${dryRun ? "translate-x-4" : ""}`}
                />
              </div>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Dry run {dryRun && <span className="text-amber-600">(no emails sent)</span>}
              </span>
            </label>
          </div>

          {/* Live batch progress bar */}
          {batchProgress && sending && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Sending batch {Math.ceil(batchProgress.done / BATCH_SIZE)} of {Math.ceil(batchProgress.total / BATCH_SIZE)}
                  {" "}— {batchProgress.done}/{batchProgress.total} recipients
                </span>
                <span className="text-emerald-600 font-medium">{batchProgress.sent} sent</span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-500 rounded-full transition-all duration-500"
                  style={{ width: `${(batchProgress.done / batchProgress.total) * 100}%` }}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">
                  {batchProgress.failed > 0 && (
                    <span className="text-rose-500">{batchProgress.failed} failed · </span>
                  )}
                  Do not close this tab until complete.
                </span>
                <button
                  onClick={handleAbort}
                  className="text-[11px] text-rose-500 hover:text-rose-700 font-medium"
                >
                  Stop
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700 flex items-start gap-2">
              <AlertCircle size={16} className="shrink-0 mt-0.5" /> {error}
            </div>
          )}
          {success && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-700 flex items-start gap-2">
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> {success}
            </div>
          )}

          <button
            onClick={handleSend}
            disabled={
              creating ||
              sending ||
              selectedList.length === 0 ||
              !adminPassword ||
              !trimmedFromEmail ||
              isMissingRequiredPassword
            }
            className={`${BTN_PRIMARY} w-full justify-center py-3`}
          >
            {creating ? (
              <><RefreshCw size={16} className="animate-spin" /> Creating campaign…</>
            ) : sending ? (
              <><RefreshCw size={16} className="animate-spin" /> Sending… ({batchProgress?.done ?? 0}/{selectedList.length})</>
            ) : dryRun ? (
              <><Eye size={16} /> Run Dry Test ({selectedList.length} recipients)</>
            ) : (
              <><Send size={16} /> Send Campaign ({selectedList.length} recipients)</>
            )}
          </button>

          {!adminPassword ? (
            <p className="text-[11px] text-center text-amber-600">
              ⚠ Enter admin password at the top to enable sending.
            </p>
          ) : !trimmedFromEmail ? (
            <p className="text-[11px] text-center text-amber-600">
              ⚠ Enter a sender Gmail ID above to enable sending.
            </p>
          ) : isMissingRequiredPassword ? (
            <p className="text-[11px] text-center text-amber-600">
              ⚠ Enter the Gmail App Password for {trimmedFromEmail} to enable sending.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Campaign Detail View — Monitor results
// ═══════════════════════════════════════════════════════════════════════════════

function CampaignDetailView({
  campaign: initialCampaign,
  adminPassword,
  onBack,
  onRefresh,
}: {
  campaign: Campaign;
  adminPassword: string;
  onBack: () => void;
  onRefresh: (c: Campaign) => void;
}) {
  const [campaign, setCampaign] = useState(initialCampaign);
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "sent" | "failed" | "returned" | "active">("all");
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep a ref to onRefresh so load() can call it without being in its dep array
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => { onRefreshRef.current = onRefresh; }, [onRefresh]);

  const campaignId = initialCampaign.id;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}`);
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = await res.json();
      if (data.campaign) {
        setCampaign(data.campaign);
        onRefreshRef.current(data.campaign);
      }
      setRecipients(data.recipients ?? []);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [campaignId]); // only campaignId — stable

  useEffect(() => { load(); }, [load]);

  /** Check which recipients became active on Rookie after the email was sent */
  const handleSyncReturned = async () => {
    if (!adminPassword) { setError("Enter admin password first."); return; }
    setSyncing(true);
    setSyncMsg(null);
    setError(null);

    try {
      const res = await fetch(`/api/campaigns/${campaign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminPassword, action: "sync-returned" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (data.debug) {
        setSyncMsg(`⚠ ${data.debug} — check /api/campaigns/${campaign.id}/debug?adminPassword=... for details.`);
      } else {
        setSyncMsg(
          `Synced: ${data.returnedCount} returned (visited site) · ${data.activeCount} active (solved a question) — out of ${data.totalRecipients} recipients.`
        );
      }
      load();
    } catch (e) {
      setError(`Sync failed: ${e}`);
    } finally {
      setSyncing(false);
    }
  };

  const filtered = recipients.filter((r) => {
    const matchSearch =
      r.email.toLowerCase().includes(search.toLowerCase()) ||
      r.name.toLowerCase().includes(search.toLowerCase());
    const matchStatus =
      statusFilter === "all"      ? true
      : statusFilter === "returned" ? !!r.returned_at
      : statusFilter === "active"   ? !!r.active_at
      : statusFilter === "failed"   ? r.status === "failed"
      : r.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const sentTotal     = recipients.filter((r) => r.status === "sent" || r.status === "dry_run").length;
  const failedTotal   = recipients.filter((r) => r.status === "failed").length;
  const returnedTotal = recipients.filter((r) => !!r.returned_at).length;
  const activeTotal   = recipients.filter((r) => !!r.active_at).length;
  const returnRate    = sentTotal > 0 ? ((campaign.returned_count / sentTotal) * 100).toFixed(1) : "0";
  const activeRate    = sentTotal > 0 ? (((campaign.active_count ?? 0) / sentTotal) * 100).toFixed(1) : "0";

  return (
    <div className="space-y-6">
      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Sent",        value: campaign.sent_count,           icon: Send,      color: "text-sky-600",     bg: "bg-sky-50 dark:bg-sky-950/40"     },
          { label: "Failed",      value: campaign.failed_count,         icon: UserX,     color: "text-rose-600",    bg: "bg-rose-50 dark:bg-rose-950/40"   },
          { label: "Returned",    value: campaign.returned_count,       icon: UserCheck, color: "text-sky-600",     bg: "bg-sky-50 dark:bg-sky-950/40",
            sub: "Visited site" },
          { label: "Active",      value: campaign.active_count ?? 0,    icon: Zap,       color: "text-emerald-600", bg: "bg-emerald-50 dark:bg-emerald-950/40",
            sub: "Solved a Q" },
          { label: "Return %",    value: `${returnRate}%`,              icon: BarChart3, color: "text-violet-600",  bg: "bg-violet-50 dark:bg-violet-950/40" },
          { label: "Active %",    value: `${activeRate}%`,              icon: BarChart3, color: "text-amber-600",   bg: "bg-amber-50 dark:bg-amber-950/40"  },
        ].map(({ label, value, icon: Icon, color, bg, sub }) => (
          <div key={label} className={`${CARD} p-4 flex items-center gap-3`}>
            <div className={`w-9 h-9 rounded-xl ${bg} flex items-center justify-center ${color} shrink-0`}>
              <Icon size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-xl font-bold text-slate-900 dark:text-white leading-tight">{value}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">{label}</div>
              {sub && <div className="text-[10px] text-slate-400 dark:text-slate-500 leading-tight">{sub}</div>}
            </div>
          </div>
        ))}
      </div>

      {/* Campaign meta */}
      <div className={`${CARD} p-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-slate-900 dark:text-white">{campaign.name}</span>
              {statusBadge(campaign.status)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Subject: <em>{campaign.subject}</em>
            </div>
            {campaign.sent_at && (
              <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
                <Clock size={11} /> Sent {fmtDate(campaign.sent_at)}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSyncReturned}
              disabled={syncing || !adminPassword || campaign.status !== "sent"}
              className={`${BTN_SECONDARY} text-xs`}
              title="Check how many emailed users became active afterwards"
            >
              {syncing ? (
                <RefreshCw size={14} className="animate-spin" />
              ) : (
                <RotateCcw size={14} />
              )}
              Sync Returned
            </button>
            <button onClick={load} disabled={loading} className={BTN_SECONDARY}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {syncMsg && (
          <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700 flex items-center gap-2">
            <CheckCircle2 size={14} /> {syncMsg}
          </div>
        )}
        {error && (
          <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle size={14} /> {error}
          </div>
        )}
      </div>

      {/* Recipients table */}
      <div className={`${CARD} p-5 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Recipients ({recipients.length})
          </h3>
          <div className="flex gap-2 flex-wrap">
            {(["all", "sent", "failed", "returned", "active"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors capitalize ${
                  statusFilter === f
                    ? f === "active" ? "bg-emerald-500 text-white"
                      : f === "returned" ? "bg-sky-500 text-white"
                      : "bg-sky-500 text-white"
                    : "bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10"
                }`}
              >
                {f === "returned" ? "Returned (site)" : f === "active" ? "Active (Q solved)" : f}
                {" "}
                {f === "all"      ? `(${recipients.length})`
                : f === "sent"    ? `(${sentTotal})`
                : f === "failed"  ? `(${failedTotal})`
                : f === "returned"? `(${returnedTotal})`
                :                   `(${activeTotal})`}
              </button>
            ))}
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search…"
                className="pl-7 pr-2 py-1 text-xs bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-lg focus:outline-none text-slate-900 dark:text-white"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex flex-col items-center gap-2 text-slate-400">
            <RefreshCw size={18} className="animate-spin text-sky-500" />
            <span className="text-xs">Loading recipients…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">No recipients found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-white/5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <th className="py-2 px-3">Recipient</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Sent At</th>
                  <th className="py-2 px-3">Returned (site)</th>
                  <th className="py-2 px-3">Active (Q solved)</th>
                  <th className="py-2 px-3">Error</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr
                    key={r.id}
                    className="border-b border-slate-50 dark:border-white/5 hover:bg-slate-50 dark:hover:bg-white/3 transition-colors"
                  >
                    <td className="py-2.5 px-3">
                      <div className="text-xs font-medium text-slate-900 dark:text-white">{r.name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{r.email}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      {r.status === "sent" ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                          <CheckCircle2 size={10} /> Sent
                        </span>
                      ) : r.status === "dry_run" ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                          Dry run
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                          <AlertCircle size={10} /> Failed
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {fmtDate(r.sent_at)}
                    </td>
                    {/* Returned = visited site */}
                    <td className="py-2.5 px-3">
                      {r.returned_at ? (
                        <span className="text-[11px] text-sky-600 font-medium flex items-center gap-1">
                          <UserCheck size={11} /> {fmtDate(r.returned_at)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>
                    {/* Active = solved a question */}
                    <td className="py-2.5 px-3">
                      {r.active_at ? (
                        <span className="text-[11px] text-emerald-600 font-medium flex items-center gap-1">
                          <Zap size={11} /> {fmtDate(r.active_at)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-rose-500 max-w-[180px] truncate">
                      {r.error_msg ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
