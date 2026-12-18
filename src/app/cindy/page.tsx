"use client";

import { checkAuth } from "@/lib/authCheck";
import { useState, useEffect, useCallback, useRef, Suspense, Fragment } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Linkedin,
  MessageSquare,
  Zap,
  Mail,
  RefreshCw,
  Headphones,
  CheckCircle2,
  Copy,
  ChevronLeft,
  Power,
  Terminal,
  ChevronDown,
  ChevronUp,
  Clock,
  Send,
  Inbox,
  Bot,
  AlertCircle,
  Play,
  Square,
  Eye,
  EyeOff,
  Trash2,
  RotateCcw,
  BookOpen,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  ShieldOff,
  Stethoscope,
  XCircle,
} from "lucide-react";

import { ConfirmModal } from "@/components/ConfirmModal";
import { BotSwitcher } from "@/components/BotSwitcher";
import { SessionPill } from "@/components/SessionPill";
import { refreshConnectedAccount, useConnectedAccount } from "@/lib/connectedAccount";
import { useSSE } from "@/contexts/SSEContext";
import { KnowledgeBasePanel } from "@/components/KnowledgeBasePanel";
import { EscalationPanel } from "@/components/EscalationPanel";
import { FollowUpManager } from "@/components/FollowUpManager";
import { CronSettingsManager } from "@/components/CronSettingsManager";
import { describeExtensionFailure, getExtensionStatus, getInboxFromExtension, runCindyNow, sendWithExtension } from "@/lib/extensionBridge";

interface UnreadMessage {
  conversationUrn: string;
  messageId?: string;
  messageText: string;
  senderName: string;
  senderUrn: string;
  deliveredAt: number;
  status: string;
  parts?: Array<{ messageId: string; text: string; needsApproval?: boolean }>;
}

interface CronLogEntry {
  time: string;
  message: string;
  type: "info" | "success" | "error" | "warning";
}

interface ProcessedReply {
  senderName: string;
  messageText: string;
  reply: string;
  conversationUrn: string;
  sentAt: string;
  sent: boolean;
}

interface DiagnosticCheck {
  label: string;
  ok: boolean | null; // null = informational
  detail: string;
}

const CINDY_GRADIENT = "linear-gradient(135deg, #9c5f9f, #87498a, #b075b0)";

function logColor(type: CronLogEntry["type"]) {
  switch (type) {
    case "success":
      return "#9c5f9f";
    case "error":
      return "#c4486a";
    case "warning":
      return "#b0761f";
    default:
      return "#6c5e80";
  }
}

type TabId = "inbox" | "auto-reply" | "knowledge-base" | "escalation" | "follow-ups";

function CindyContent() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [dataFetching, setDataFetching] = useState(true);
  const { escalations, cronStatuses, sessionRenewedAt, sessionAlerts } = useSSE();
  const pendingEscalations = escalations.filter(e => e.botId === "cindy").length;
  const partsOf = (msg: UnreadMessage) =>
    msg.parts?.length ? msg.parts : [{ messageId: msg.messageId || `${msg.conversationUrn}:${msg.deliveredAt}`, text: msg.messageText }];
  // Already handed to a person: Cindy will not reply to this message.
  const isEscalated = (msg: UnreadMessage, text: string) =>
    partsOf(msg).some(part => part.needsApproval && part.text === text) || escalations.some(e => e.botId === "cindy" && e.senderName === msg.senderName && `\n${e.lastMessage}\n`.includes(`\n${text}\n`));
  const openParts = (msg: UnreadMessage) => partsOf(msg).filter(part => !isEscalated(msg, part.text));

  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabId>((searchParams.get("tab") as TabId) || "inbox");

  // Sync activeTab with URL 'tab' param
  useEffect(() => {
    const tabParam = searchParams.get("tab") as TabId;
    if (tabParam && tabParam !== activeTab) {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  const handleTabChange = (newTab: TabId) => {
    setActiveTab(newTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", newTab);
    window.history.replaceState(null, "", `?${params.toString()}`);
  };
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  // Inbox state
  const { account: connectedAccount } = useConnectedAccount();
  // Owner of the inbox actually shown — read from the inbox itself, so it is right even before the header knows the name.
  const fetchConvHistoryRef = useRef<(() => Promise<void>) | null>(null);
  const [inboxOwner, setInboxOwner] = useState<{ name: string; profileUrl: string; sessionMatch: boolean } | null>(null);
  const noteInboxOwner = useCallback((viewer: unknown) => {
    const v = viewer as { name?: unknown; profileUrl?: unknown; sessionMatch?: unknown } | null | undefined;
    if (!v || typeof v.name !== "string" || !v.name) return;
    setInboxOwner({ name: v.name, profileUrl: typeof v.profileUrl === "string" ? v.profileUrl : "", sessionMatch: v.sessionMatch !== false });
    // The backend just stored it for the saved session — let the header avatar pick it up,
    // and reload history: earlier conversations from this inbox are now assigned to this account.
    void refreshConnectedAccount();
    void fetchConvHistoryRef.current?.();
  }, []);
  const [unreadMessages, setUnreadMessages] = useState<UnreadMessage[]>([]);
  // Read on LinkedIn, but the other person spoke last — shown so nothing is missed; never auto-answered.
  const [awaitingMessages, setAwaitingMessages] = useState<UnreadMessage[]>([]);
  const [conversationsChecked, setConversationsChecked] = useState<number | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState("");
  const [replying, setReplying] = useState<Record<string, boolean>>({});
  const [viewerUrn, setViewerUrn] = useState("");
  const [extensionConnected, setExtensionConnected] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[] | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [relayActive, setRelayActive] = useState(false);
  const [relayLastSeen, setRelayLastSeen] = useState<string | null>(null);
  // null = not confirmed yet (first load / backend unreachable) — not the same as expired.
  const [sessionActive, setSessionActive] = useState<boolean | null>(null);
  const hasPendingSessionAlert = sessionAlerts.some((alert) => alert.botId === "cindy");
  const sessionBlocked = hasPendingSessionAlert || sessionActive === false;
  // Sending stays off until the backend has confirmed an active session.
  const sendBlocked = sessionBlocked || sessionActive !== true;
  const [processedReplies, setProcessedReplies] = useState<ProcessedReply[]>(
    []
  );

  // Conversation history state
  const [convHistory, setConvHistory] = useState<any[]>([]);
  const [selectedConv, setSelectedConv] = useState<any | null>(null);

  // Cron state
  const [cronRunning, setCronRunning] = useState(false);
  const [cronLastRun, setCronLastRun] = useState<string | null>(null);
  const [cronProcessedCount, setCronProcessedCount] = useState(0);
  const [cronLogs, setCronLogs] = useState<CronLogEntry[]>([]);
  const [cronLoading, setCronLoading] = useState(false);
  const [showCronLogs, setShowCronLogs] = useState(false);
  const cronLogEndRef = useRef<HTMLDivElement>(null);
  const [cronInterval, setCronInterval] = useState(60);

  // Modals
  const [showClearLogsConfirm, setShowClearLogsConfirm] = useState(false);


  // Timer state
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timeLeft, setTimeLeft] = useState(120);

  const showToast = useCallback(
    (message: string, type: "success" | "error") => {
      setToast({ message, type });
      // Error messages explain what to do, so keep them up long enough to read.
      setTimeout(() => setToast(null), type === "error" ? 9000 : 4000);
    },
    []
  );

  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const refreshSessionStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/bots", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.bots) setSessionActive(data.bots.cindy?.status === "active");
    } catch {
      // Backend unreachable: keep the last answer. Sending still needs a
      // confirmed active session (sendBlocked), so this cannot enable a send.
    }
  }, []);

  // ── Auth check ──
  useEffect(() => {
    // Only an explicit "not authenticated" goes to the login page; a backend
    // blip (restart, tab waking up) keeps the user here. While redirecting we
    // stay in "checking" so the inbox/cron effects don't fire a pointless 401.
    void checkAuth().then((auth) => {
      if (auth.status === "unauthenticated") {
        router.push("/");
        return;
      }
      setIsAuthenticated(true);
      void refreshSessionStatus();
      setChecking(false);
    });
  }, [router, refreshSessionStatus]);



  // ── Fetch conversation history from Supabase ──
  const fetchConvHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/cindy/conversations");
      const data = await res.json();
      if (data.success) setConvHistory(data.conversations ?? []);
    } catch { /* silent */ }
  }, []);

  useEffect(() => { fetchConvHistoryRef.current = fetchConvHistory; }, [fetchConvHistory]);
  useEffect(() => {
    if (!checking) fetchConvHistory();
  }, [checking, fetchConvHistory]);

  // ── Fetch inbox ──
  const fetchInbox = useCallback(async () => {
    setInboxLoading(true);
    setInboxError("");
    try {
      const relay = await getInboxFromExtension();
      if (!relay.ok) {
        setExtensionConnected(relay.reason !== "extension-unavailable" && relay.reason !== "unauthorized");
        if (relay.reason === "auth") setSessionActive(false);
        setInboxError(describeExtensionFailure(relay, "inbox"));
        return;
      }
      if (!relay.data) {
        setExtensionConnected(false);
        setInboxError("The LinkedIn Session Manager did not return inbox data. Refresh LinkedIn and try again.");
        return;
      }
      setExtensionConnected(true);
      setViewerUrn(relay.data.viewerUrn);
      const res = await fetch("/api/cindy/relay/inbox?preview=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(relay.data),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setUnreadMessages(data.unread || []);
        setAwaitingMessages(data.awaitingReply || []);
        setConversationsChecked(data.summary?.conversationsReceived ?? null);
        noteInboxOwner(data.viewer);
      } else if (res.status === 401) {
        setSessionActive(false);
        setInboxError("Your LinkedIn session has expired. Open linkedin.com, click the extension and press “Replace in DB” (or paste fresh cookies on the login page).");
      } else {
        setInboxError(data.error || `Failed to fetch inbox (HTTP ${res.status})`);
      }
    } catch {
      setInboxError("Network error fetching inbox");
    } finally {
      setInboxLoading(false);
    }
  }, [noteInboxOwner]);

  useEffect(() => {
    if (!checking && activeTab === "inbox") fetchInbox();
  }, [checking, activeTab, fetchInbox]);

  // Session replaced from the extension / login page → reload the inbox.
  useEffect(() => {
    if (!checking && sessionRenewedAt && activeTab === "inbox") fetchInbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionRenewedAt]);

  // ── running/lastRun driven by SSE (instant — no polling needed for these) ──
  useEffect(() => {
    const s = cronStatuses?.inbox?.cindy;
    if (s) {
      setCronRunning(s.running);
      setCronLastRun(s.lastRun);
    }
  }, [cronStatuses]);

  // ── Poll only for logs + processedCount (30s is plenty) ──
  const fetchCronStatus = useCallback(async () => {
    try {
      const [cronRes, intervalRes] = await Promise.all([
        fetch("/api/cindy/inbox/cron"),
        fetch("/api/bots/cron-intervals")
      ]);
      const data = await cronRes.json();
      const intervalData = await intervalRes.json();

      setCronProcessedCount(data.processedCount ?? 0);
      if (data.logs) setCronLogs(data.logs);
      if (data.engine === "extension") {
        setRelayActive(Boolean(data.relayActive));
        setRelayLastSeen(data.relayLastSeen ?? null);
      }

      if (intervalData.success) {
        setCronInterval(intervalData.intervals.cindy);
      }
      void refreshSessionStatus();
    } catch {
      /* silent */
    }
  }, [refreshSessionStatus]);

  useEffect(() => {
    if (!checking) {
      // The inbox itself is loaded by the activeTab effect above — fetching it
      // here too sent two simultaneous LinkedIn inbox requests on every load.
      fetchCronStatus().finally(() => setDataFetching(false));
      const interval = setInterval(fetchCronStatus, 30_000);
      return () => clearInterval(interval);
    }
  }, [checking, fetchCronStatus, fetchInbox]);

  useEffect(() => {
    if (showCronLogs && cronLogEndRef.current) {
      cronLogEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [cronLogs, showCronLogs]);

  // ── Toggle cron ──
  const toggleCron = async () => {
    setCronLoading(true);
    const action = cronRunning ? "stop" : "start";
    try {
      const res = await fetch("/api/cindy/inbox/cron", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data.success) {
        setCronRunning(action === "start");
        showToast(
          action === "start"
            ? `Auto-reply cron started! Checking every ${cronInterval}s.`
            : "Auto-reply cron stopped.",
          "success"
        );
        fetchCronStatus();
        // Check the inbox straight away, so the log says what is waiting.
        if (action === "start") {
          setShowCronLogs(true);
          void runCindyNow().then(() => {
            void fetchCronStatus();
            if (activeTab === "inbox") void fetchInbox();
          });
        }
      } else {
        showToast(data.error || `Failed to ${action} cron`, "error");
      }
    } catch {
      showToast(`Network error — could not ${action} cron`, "error");
    } finally {
      setCronLoading(false);
    }
  };



  // ── Test connection: checks every link Cindy needs, in order ──
  const runDiagnostics = async () => {
    setDiagnosing(true);
    const checks: DiagnosticCheck[] = [];
    const show = () => setDiagnostics([...checks]);
    try {
      const status = await getExtensionStatus();
      if (!status.ok || !status.data) {
        checks.push({ label: "Chrome extension", ok: false, detail: describeExtensionFailure(status) });
        return;
      }
      const ext = status.data;
      checks.push({ label: "Chrome extension", ok: true, detail: `LinkedIn Session Manager v${ext.version} is installed and answering.` });
      checks.push({
        label: "Extension → backend",
        ok: ext.backendReachable,
        detail: ext.backendReachable
          ? `Reaches the backend at ${ext.backendUrl}.`
          : `Cannot reach ${ext.backendUrl}. Start the backend, or fix "Backend URL" in the extension's settings.`,
      });
      checks.push({
        label: "LinkedIn login in this Chrome",
        ok: ext.loggedIn,
        detail: ext.loggedIn ? "You are logged in to LinkedIn in this Chrome." : "Not logged in. Open linkedin.com in this Chrome and log in.",
      });
      checks.push({
        label: "LinkedIn tab",
        ok: null,
        detail: ext.linkedinTabs > 0
          ? `${ext.linkedinTabs} LinkedIn tab(s) open — Cindy works through it.`
          : "No LinkedIn tab open — the extension opens one in the background when needed.",
      });
      show();
      if (!ext.loggedIn) return;

      const inbox = await getInboxFromExtension();
      if (!inbox.ok || !inbox.data) {
        checks.push({ label: "Read LinkedIn inbox", ok: false, detail: describeExtensionFailure(inbox) });
        return;
      }
      const preview = await fetch("/api/cindy/relay/inbox?preview=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inbox.data),
      });
      const parsed = await preview.json().catch(() => ({}));
      setExtensionConnected(true);
      setViewerUrn(inbox.data.viewerUrn);
      if (preview.ok && parsed.success) {
        setUnreadMessages(parsed.unread || []);
        setAwaitingMessages(parsed.awaitingReply || []);
        setConversationsChecked(parsed.summary?.conversationsReceived ?? null);
        noteInboxOwner(parsed.viewer);
        setInboxError("");
        const total = parsed.summary?.conversationsReceived ?? 0;
        checks.push({ label: "Read LinkedIn inbox", ok: true, detail: `Read ${total} recent conversation(s); ${parsed.unread?.length ?? 0} unread need a reply.` });
      } else {
        checks.push({ label: "Read LinkedIn inbox", ok: false, detail: parsed.error || `Backend returned HTTP ${preview.status}.` });
      }

      await refreshSessionStatus();
      const bots = await fetch("/api/bots", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const dbActive = bots?.bots?.cindy?.status === "active";
      checks.push({
        label: "Dashboard session",
        ok: dbActive && !hasPendingSessionAlert,
        detail: dbActive && !hasPendingSessionAlert
          ? "Saved session is active — Auto-Reply buttons are enabled."
          : "Saved session is marked expired. Click the extension on linkedin.com and press \"Replace in DB\".",
      });
    } finally {
      show();
      setDiagnosing(false);
    }
  };

  // ── Run Cindy once right now (inbox check + replies + due follow-ups) ──
  const runNow = async () => {
    if (!window.confirm("Run Cindy now? She will reply to new unread messages and send any follow-ups that are due.")) return;
    setRunningNow(true);
    try {
      const result = await runCindyNow();
      if (result.ok && result.data) {
        const r = result.data;
        if (r.skipped === "python-engine") {
          showToast("The Python engine is active (CINDY_ENGINE=python) — the extension does not run Cindy.", "error");
        } else {
          const parts = [`${r.unread ?? 0} unread`, `${r.repliesSent} repl${r.repliesSent === 1 ? "y" : "ies"} sent`];
          if (r.followUpsSent) parts.push(`${r.followUpsSent} follow-up(s) sent`);
          const failed = r.repliesFailed + r.followUpsFailed;
          if (failed) parts.push(`${failed} failed (see Activity Log)`);
          showToast(`Cindy run finished: ${parts.join(", ")}.`, failed ? "error" : "success");
        }
      } else {
        showToast(describeExtensionFailure(result, "run"), "error");
      }
    } finally {
      setRunningNow(false);
      setShowCronLogs(true);
      void fetchCronStatus();
      if (activeTab === "inbox") void fetchInbox();
    }
  };

  // ── Reply to a specific message ──
  const replyToMessage = async (msg: UnreadMessage, sendNow: boolean) => {
    // Check before generating, so a reply is not produced (and billed) for nothing.
    if (sendNow && (sendBlocked || !extensionConnected || !viewerUrn)) {
      showToast(
        sessionBlocked
          ? "LinkedIn session expired — log in at linkedin.com, press \"Replace in DB\" in the extension, then Refresh."
          : sessionActive === null
            ? "Still checking the LinkedIn session — try again in a moment."
            : "Load the inbox through the Chrome extension first (press Refresh).",
        "error"
      );
      return;
    }
    setReplying((prev) => ({ ...prev, [msg.conversationUrn]: true }));
    const parts = openParts(msg);
    try {
      const res = await fetch("/api/cindy/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationUrn: msg.conversationUrn,
          messageText: parts.map(part => part.text).join("\n"),
          parts,
          senderName: msg.senderName,
          autoSend: false,
        }),
      });
      const data = await res.json();
      if (data.success && data.escalated) {
        showToast(`${msg.senderName}'s message needs human approval. Cindy did not reply — see the Escalations tab.`, "success");
        return;
      }
      if (data.success) {
        const answered: Array<{ messageId: string; text: string }> = data.answered ?? parts;
        const answeredText = answered.map(part => part.text).join("\n");
        let sent = false;
        if (sendNow) {
          const relaySend = await sendWithExtension(viewerUrn, msg.conversationUrn, data.reply);
          if (!relaySend.ok) {
            if (relaySend.reason === "auth") setSessionActive(false);
            showToast(describeExtensionFailure(relaySend, "send"), "error");
            return;
          }
          const persisted = await fetch("/api/cindy/relay/sent", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conversationUrn: msg.conversationUrn,
              messageId: answered[answered.length - 1].messageId,
              messageText: answeredText,
              replyText: data.reply,
              senderName: msg.senderName,
              senderUrn: msg.senderUrn,
              parts: answered,
            }),
          });
          if (!persisted.ok) { showToast("Reply was sent, but Cindy could not save its record.", "error"); return; }
          sent = true;
        }
        setProcessedReplies((prev) => [
          {
            senderName: msg.senderName,
            messageText: answeredText,
            reply: data.reply,
            conversationUrn: msg.conversationUrn,
            sentAt: new Date().toISOString(),
            sent,
          },
          ...prev,
        ]);
        if (sent) {
          setUnreadMessages((prev) => prev.filter((m) => m.conversationUrn !== msg.conversationUrn));
          setAwaitingMessages((prev) => prev.filter((m) => m.conversationUrn !== msg.conversationUrn));
        }
        showToast(
          (sent
            ? `Reply sent to ${msg.senderName}!`
            : `Reply generated for ${msg.senderName}.`)
            + (data.escalatedCount ? ` ${data.escalatedCount} message(s) went to Escalations.` : ""),
          "success"
        );
      } else {
        showToast(data.error || "Failed to process reply", "error");
      }
    } catch {
      showToast("Network error sending reply", "error");
    } finally {
      setReplying((prev) => ({ ...prev, [msg.conversationUrn]: false }));
    }
  };

  const handleClearLogs = async () => {
    try {
      const res = await fetch("/api/cindy/inbox/cron", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear_logs" }),
      });
      const data = await res.json();
      if (data.success) {
        setCronLogs([]);
        showToast("Activity logs cleared", "success");
      } else {
        showToast(data.error || "Failed to clear logs", "error");
      }
    } catch {
      showToast("Network error clearing logs", "error");
    } finally {
      setShowClearLogsConfirm(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    showToast("Copied to clipboard!", "success");
  };

  const formatTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const formatRelative = (ts: number) => {
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  };

  if (checking || dataFetching) {
    return (
      <div style={{ minHeight: "100vh", background: "#fcf8fb", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "#9c5f9f transparent" }} />
      </div>
    );
  }

  // ── TAB DATA ──────────────────────────────────────────────────────
  const tabs: { id: TabId; label: string; icon: React.ReactNode; count?: number }[] = [
    {
      id: "inbox",
      label: "Inbox",
      icon: <Inbox size={15} />,
      count: unreadMessages.length,
    },
    {
      id: "auto-reply",
      label: "Auto-Reply",
      icon: <Bot size={15} />,
    },
    { id: "knowledge-base", label: "Knowledge Base", icon: <BookOpen size={15} /> },
    { id: "escalation",     label: "Escalations",    icon: <AlertTriangle size={15} /> },
    { id: "follow-ups",     label: "Follow-Ups",     icon: <Clock size={15} /> },
  ];

  return (
    <div className="relative min-h-screen" style={{ background: "#fcf8fb" }}>
      <div className="bg-mesh" />

      {/* Toast */}
      {toast && (
        <div
          className="fixed bottom-24 right-6 z-50 max-w-md animate-fade-in flex items-center gap-3 px-5 py-3 rounded-xl border text-sm font-semibold shadow-2xl"
          style={{
            background:
              toast.type === "success"
                ? "rgba(102, 120, 184, 0.1)"
                : "rgba(196, 72, 106, 0.1)",
            color: toast.type === "success" ? "#6678b8" : "#c4486a",
            borderColor:
              toast.type === "success"
                ? "rgba(102, 120, 184, 0.2)"
                : "rgba(196, 72, 106, 0.2)",
            backdropFilter: "blur(12px)",
          }}
        >
          {toast.message}
        </div>
      )}

      {/* HEADER */}
      <header
        className="sticky top-0 z-50 border-b"
        style={{
          background: "rgba(252, 248, 251, 0.85)",
          backdropFilter: "blur(16px)",
          borderColor: "rgba(58, 45, 77, 0.06)",
        }}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-3 px-4 sm:px-6 pr-16 sm:pr-20 py-3.5">
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <button
              onClick={() => router.push("/scraper")}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border active:scale-95 shadow-sm whitespace-nowrap"
              style={{
                background: "rgba(10, 102, 194, 0.08)",
                borderColor: "rgba(10, 102, 194, 0.25)",
                color: "#0A66C2",
              }}
            >
              <Linkedin size={13} strokeWidth={3} />
              <span>Scraper</span>
            </button>


            <div className="flex items-center gap-2.5">
              <div
                className="flex items-center justify-center rounded-lg shadow-lg"
                style={{ width: 32, height: 32, background: CINDY_GRADIENT }}
              >
                <Headphones size={16} stroke="white" />
              </div>
              <div>
                <p
                  className="text-sm font-bold"
                  style={{ color: "#3a2d4d", lineHeight: 1.2 }}
                >
                  Cindy
                </p>
                <p className="text-[11px]" style={{ color: "#8d80a0" }}>
                  Auto-Reply Engine
                </p>
              </div>
            </div>

            <BotSwitcher currentBotId="cindy" />
          </div>

          <div className="flex items-center gap-3">
            {/* Session pill */}
            <SessionPill />
          </div>
        </div>
      </header>

      {/* TAB BAR */}
      <div className="relative z-10 mx-auto max-w-7xl px-6 pt-6 overflow-hidden">
        <div
          className="flex items-center gap-1 p-1 rounded-xl w-full max-w-fit overflow-x-auto shadow-sm no-scrollbar"
          style={{
            background: "rgba(58, 45, 77, 0.03)",
            border: "1px solid rgba(58, 45, 77, 0.06)",
            msOverflowStyle: 'none',
            scrollbarWidth: 'none',
          }}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              onClick={() => handleTabChange(tab.id)}
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 group active:scale-95 hover:bg-white/[0.04]"
              style={{
                background:
                  activeTab === tab.id
                    ? "rgba(156, 95, 159, 0.1)"
                    : "transparent",
                color:
                  activeTab === tab.id ? "#9c5f9f" : "rgba(58, 45, 77, 0.72)",
                border:
                  activeTab === tab.id
                    ? "1px solid rgba(156, 95, 159, 0.2)"
                    : "1px solid transparent",
              }}
            >
              <span className={`transition-colors ${activeTab === tab.id ? "text-[#9c5f9f]" : "text-gray-500 group-hover:text-gray-300"}`}>
                {tab.icon}
              </span>
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className="ml-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors"
                  style={{
                    background:
                      activeTab === tab.id
                        ? "rgba(156, 95, 159, 0.2)"
                        : "rgba(58, 45, 77, 0.08)",
                    color:
                      activeTab === tab.id
                        ? "#9c5f9f"
                        : "rgba(58, 45, 77, 0.82)",
                  }}
                >
                  {tab.count}
                </span>
              )}
              {tab.id === "escalation" && pendingEscalations > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30 shadow-[0_0_10px_rgba(176, 118, 31, 0.2)]">
                  {pendingEscalations}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* MAIN CONTENT */}
      <main className="relative z-10 mx-auto max-w-7xl px-6 py-6">
        {/* ─────────────────── INBOX TAB ─────────────────── */}
        {activeTab === "inbox" && (
          <div className="animate-fade-in">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-white mb-1">
                  LinkedIn{" "}
                  <span
                    className="bg-clip-text text-transparent"
                    style={{ backgroundImage: CINDY_GRADIENT }}
                  >
                    Inbox
                  </span>
                </h1>
                {(inboxOwner?.name || connectedAccount?.name) && (
                  <p className="text-xs font-semibold mb-1 flex flex-wrap items-center gap-x-1.5" style={{ color: "#9c5f9f" }}>
                    <span>Inbox of {inboxOwner?.name || connectedAccount?.name}</span>
                    {(inboxOwner?.profileUrl || connectedAccount?.profileUrl) && (
                      <a
                        href={inboxOwner?.profileUrl || connectedAccount?.profileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-normal text-gray-500 hover:text-gray-300 hover:underline"
                      >
                        · {connectedAccount?.publicIdentifier && !inboxOwner ? `linkedin.com/in/${connectedAccount.publicIdentifier}` : "view profile"}
                      </a>
                    )}
                    {inboxOwner && !inboxOwner.sessionMatch && (
                      <span className="font-normal" style={{ color: "#a86f1c" }}>
                        · this Chrome is logged in to a different account than the one saved for the bots
                      </span>
                    )}
                  </p>
                )}
                <p className="text-sm" style={{ color: "#82749a" }}>
                  View and reply to unread LinkedIn messages in real-time.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={runDiagnostics}
                  disabled={diagnosing}
                  id="test-connection-btn"
                  className="flex items-center gap-2 text-sm px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 font-medium transition-all border border-white/10 cursor-pointer disabled:opacity-50"
                  title="Check the extension, LinkedIn login and inbox access step by step"
                >
                  {diagnosing ? <RefreshCw size={14} className="animate-spin" /> : <Stethoscope size={14} />}
                  Test connection
                </button>
                <button
                  onClick={fetchInbox}
                  disabled={inboxLoading}
                  id="refresh-inbox-btn"
                  className="flex items-center gap-2 text-sm px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 font-medium transition-all border border-white/10 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    size={14}
                    className={inboxLoading ? "animate-spin" : ""}
                  />
                  Refresh
                </button>
              </div>
            </div>

            {diagnostics && (
              <div id="connection-test-panel" className="mb-5 rounded-xl border border-white/10 bg-black/30 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="flex items-center gap-2 text-sm font-semibold text-gray-200">
                    <Stethoscope size={14} className="text-emerald-400" /> Connection test
                  </p>
                  <button onClick={() => setDiagnostics(null)} className="text-xs text-gray-500 hover:text-gray-300 cursor-pointer">Close</button>
                </div>
                <ul className="space-y-2">
                  {diagnostics.map((check) => (
                    <li key={check.label} className="flex items-start gap-2 text-sm">
                      {check.ok === true ? (
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-400" />
                      ) : check.ok === false ? (
                        <XCircle size={16} className="mt-0.5 shrink-0 text-red-400" />
                      ) : (
                        <AlertCircle size={16} className="mt-0.5 shrink-0 text-gray-400" />
                      )}
                      <span>
                        <span className="font-semibold text-gray-200">{check.label}: </span>
                        <span className={check.ok === false ? "text-red-300" : "text-gray-400"}>{check.detail}</span>
                      </span>
                    </li>
                  ))}
                  {diagnosing && (
                    <li className="flex items-center gap-2 text-sm text-gray-500">
                      <RefreshCw size={14} className="animate-spin" /> Checking…
                    </li>
                  )}
                </ul>
                {!diagnosing && diagnostics.length > 0 && diagnostics.every((c) => c.ok !== false) && (
                  <p className="mt-3 text-xs text-emerald-300">Everything is connected — Auto-Reply and the cron will work.</p>
                )}
              </div>
            )}

            {!inboxError && sessionBlocked && (
              <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                The saved LinkedIn session is marked expired, so Auto-Reply is disabled. Open linkedin.com in this Chrome (log in if needed), click the extension and press &quot;Replace in DB&quot;, then press Refresh.
              </div>
            )}

            {inboxError && (
              <div
                className="flex items-center gap-3 p-4 rounded-xl mb-6 border"
                style={{
                  background: "rgba(196, 72, 106, 0.06)",
                  borderColor: "rgba(196, 72, 106, 0.15)",
                }}
              >
                <AlertCircle size={18} className="text-red-400" />
                <p className="text-sm text-red-400">{inboxError}</p>
              </div>
            )}

            {inboxLoading && unreadMessages.length === 0 && awaitingMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center py-20">
                <RefreshCw
                  size={32}
                  className="animate-spin text-emerald-400 mb-4"
                />
                <p className="text-gray-400 text-sm">
                  Fetching LinkedIn conversations...
                </p>
              </div>
            )}

            {!inboxLoading && unreadMessages.length === 0 && awaitingMessages.length === 0 && !inboxError && (
              <div className="flex flex-col items-center justify-center py-20">
                <div
                  className="w-20 h-20 rounded-2xl flex items-center justify-center mb-4"
                  style={{
                    background: "rgba(156, 95, 159, 0.06)",
                    border: "1px solid rgba(156, 95, 159, 0.12)",
                  }}
                >
                  <CheckCircle2 size={36} className="text-emerald-400" />
                </div>
                <p className="text-gray-300 text-base font-semibold mb-1">
                  All caught up!
                </p>
                <p className="text-gray-500 text-sm text-center max-w-md">
                  No unread messages right now
                  {conversationsChecked !== null ? ` (checked ${conversationsChecked} recent conversations)` : ""}.
                </p>
                <p className="text-gray-600 text-xs text-center max-w-md mt-2 leading-relaxed">
                  A message you open on LinkedIn (web or mobile) is marked read there. Cindy still lists it
                  here as “Read · no reply yet” for 7 days, as long as the other person sent the last message.
                </p>
              </div>
            )}

            {/* Unread Message Cards */}
            <div className="grid gap-4">
              {[...unreadMessages, ...awaitingMessages].map((msg, idx) => {
                const parts = partsOf(msg);
                const open = openParts(msg).length;
                const handedOver = parts.length - open;
                return (
                <Fragment key={`${msg.status}-${msg.conversationUrn}`}>
                {idx === unreadMessages.length && awaitingMessages.length > 0 && (
                  <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
                    <Clock size={13} className="text-amber-400" />
                    <span className="font-semibold text-gray-400">Read on LinkedIn · no reply yet</span>
                    <span className="text-gray-600">— opened already, so Cindy won&apos;t auto-reply; answer manually if needed.</span>
                  </div>
                )}
                <div
                  className="p-5 rounded-2xl border transition-all"
                  style={{
                    background: "rgba(255, 255, 255, 0.75)",
                    borderColor: "rgba(58, 45, 77, 0.06)",
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.borderColor =
                      "rgba(156, 95, 159, 0.3)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.borderColor =
                      "rgba(58, 45, 77, 0.06)")
                  }
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div
                        className="w-11 h-11 rounded-full flex items-center justify-center font-bold text-white shrink-0 shadow-xl"
                        style={{ background: CINDY_GRADIENT }}
                      >
                        {msg.senderName.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="text-sm font-bold text-gray-100">
                            {msg.senderName}
                          </h3>
                          <span className="text-[10px] text-gray-500">
                            {formatRelative(msg.deliveredAt)}
                          </span>
                          {msg.status === "read" ? (
                            <span
                              className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                              style={{
                                background: "rgba(176, 118, 31, 0.1)",
                                color: "#a86f1c",
                                border: "1px solid rgba(176, 118, 31, 0.2)",
                              }}
                            >
                              READ · NO REPLY YET
                            </span>
                          ) : (
                            <span
                              className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                              style={{
                                background: "rgba(111, 116, 189, 0.12)",
                                color: "#6f6ab5",
                                border: "1px solid rgba(111, 116, 189, 0.2)",
                              }}
                            >
                              UNREAD
                            </span>
                          )}
                          {handedOver > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                              style={{
                                background: "rgba(196, 72, 106, 0.1)",
                                color: "#c4486a",
                                border: "1px solid rgba(196, 72, 106, 0.25)",
                              }}
                            >
                              {open ? `${handedOver} OF ${parts.length} IN ESCALATIONS` : "HUMAN APPROVAL · IN ESCALATIONS"}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          {parts.map((part) => (
                            <p key={part.messageId} className="text-sm text-gray-300 leading-relaxed whitespace-pre-line">
                              {part.text}
                              {isEscalated(msg, part.text) && (
                                <span className="ml-2 align-middle text-[9px] font-bold text-red-400">ESCALATED</span>
                              )}
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {handedOver > 0 && (
                        <button
                          onClick={() => handleTabChange("escalation")}
                          className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg font-semibold border transition-all cursor-pointer"
                          style={{
                            borderColor: "rgba(196, 72, 106, 0.25)",
                            color: "#c4486a",
                            background: "rgba(196, 72, 106, 0.08)",
                          }}
                        >
                          <AlertTriangle size={12} />
                          View escalation
                        </button>
                      )}
                      {open > 0 && (
                      <>
                      <button
                        onClick={() => replyToMessage(msg, false)}
                        disabled={replying[msg.conversationUrn]}
                        id={`preview-btn-${msg.conversationUrn}`}
                        className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border transition-all cursor-pointer disabled:opacity-50"
                        style={{
                          borderColor: "rgba(58, 45, 77, 0.1)",
                          color: "#6c5e80",
                          background: "rgba(58, 45, 77, 0.03)",
                        }}
                        title="Generate only (not sent)"
                      >
                        {replying[msg.conversationUrn] ? (
                          <RefreshCw size={12} className="animate-spin" />
                        ) : (
                          <Eye size={12} />
                        )}
                        Generate only (not sent)
                      </button>
                      <button
                        onClick={() => replyToMessage(msg, true)}
                        disabled={replying[msg.conversationUrn] || sendBlocked || !extensionConnected || !viewerUrn}
                        id={`send-btn-${msg.conversationUrn}`}
                        className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg font-semibold border transition-all cursor-pointer disabled:opacity-50"
                        style={{
                          background: "rgba(156, 95, 159, 0.12)",
                          borderColor: "rgba(156, 95, 159, 0.3)",
                          color: "#9c5f9f",
                        }}
                        title={sessionBlocked ? "Reconnect LinkedIn" : "Generate and send reply from your LinkedIn Chrome tab"}
                      >
                        {replying[msg.conversationUrn] ? (
                          <RefreshCw size={12} className="animate-spin" />
                        ) : (
                          <Send size={12} />
                        )}
                        Auto-Reply
                      </button>
                      </>
                      )}
                    </div>
                  </div>
                </div>
                </Fragment>
                );
              })}
            </div>

            {/* Processed Replies */}
            {processedReplies.length > 0 && (
              <div className="mt-8">
                <h2 className="text-base font-bold text-gray-300 mb-4 flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-400" />
                  Processed Replies
                </h2>
                <div className="grid gap-3">
                  {processedReplies.map((pr, i) => (
                    <div
                      key={i}
                      className="p-4 rounded-xl border"
                      style={{
                        background: "rgba(156, 95, 159, 0.04)",
                        borderColor: "rgba(156, 95, 159, 0.12)",
                      }}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-gray-200">
                            {pr.senderName}
                          </span>
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                            style={{
                              background: pr.sent
                                ? "rgba(156, 95, 159, 0.15)"
                                : "rgba(176, 118, 31, 0.12)",
                              color: pr.sent ? "#b075b0" : "#a86f1c",
                              border: `1px solid ${
                                pr.sent
                                  ? "rgba(156, 95, 159, 0.25)"
                                  : "rgba(176, 118, 31, 0.2)"
                              }`,
                            }}
                          >
                            {pr.sent ? "SENT" : "PREVIEW"}
                          </span>
                        </div>
                        <button
                          onClick={() => copyToClipboard(pr.reply)}
                          className="text-xs text-gray-500 hover:text-gray-300 cursor-pointer flex items-center gap-1 transition-colors"
                        >
                          <Copy size={11} /> Copy
                        </button>
                      </div>
                      <p className="text-xs text-gray-500 mb-1.5 italic">
                        &ldquo;{pr.messageText.slice(0, 80)}
                        {pr.messageText.length > 80 ? "..." : ""}&rdquo;
                      </p>
                      <p className="text-sm text-gray-300 leading-relaxed">
                        {pr.reply}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Conversation History from Supabase */}
            {convHistory.length > 0 && (
              <div
                className="mt-6 p-5 rounded-2xl border"
                style={{ background: "rgba(255, 255, 255, 0.75)", borderColor: "rgba(58, 45, 77, 0.06)" }}
              >
                <h3 className="font-bold text-white mb-4 flex items-center gap-2">
                  <Clock size={15} style={{ color: "#9c5f9f" }} /> Conversation History ({convHistory.length})
                </h3>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {convHistory.map((conv) => (
                    <button
                      key={conv.id}
                      onClick={() => setSelectedConv(selectedConv?.id === conv.id ? null : conv)}
                      className="w-full text-left p-3 rounded-xl border transition-all cursor-pointer"
                      style={{
                        background: selectedConv?.id === conv.id ? "rgba(156, 95, 159, 0.08)" : "rgba(58, 45, 77, 0.02)",
                        borderColor: selectedConv?.id === conv.id ? "rgba(156, 95, 159, 0.2)" : "rgba(58, 45, 77, 0.06)",
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-sm text-white">{conv.sender_name || "Unknown"}</span>
                        <span className="text-xs" style={{ color: "#82749a" }}>
                          {Math.min((conv.messages ?? []).length, 10)} msgs
                        </span>
                      </div>
                      {(conv.messages ?? []).length > 0 && selectedConv?.id !== conv.id && (
                        <p className="text-[11px] mt-1.5 truncate" style={{ color: "#8d80a0" }}>
                          {conv.messages[conv.messages.length - 1]?.text || ""}
                        </p>
                      )}
                      {selectedConv?.id === conv.id && (
                        <div className="mt-3 space-y-2">
                          {(conv.messages ?? []).slice(-10).map((msg: any, i: number) => (
                            <div
                              key={msg.id || `${msg.sent_at}-${i}`}
                              className="flex gap-2 text-xs"
                              style={{ justifyContent: msg.role === "cindy" ? "flex-end" : "flex-start" }}
                            >
                              <div
                                className="max-w-[80%] px-3 py-2 rounded-xl leading-relaxed"
                                style={{
                                  background: msg.role === "cindy" ? "rgba(156, 95, 159, 0.15)" : "rgba(58, 45, 77, 0.05)",
                                  color: msg.role === "cindy" ? "#9c5f9f" : "#3a2d4d",
                                }}
                              >
                                {msg.text}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─────────────────── AUTO-REPLY TAB ─────────────────── */}
        {activeTab === "auto-reply" && (
          <div className="animate-fade-in max-w-3xl mx-auto">
            <div className="mb-8">
              <h1 className="text-2xl font-extrabold tracking-tight text-white mb-2">
                Auto-Reply{" "}
                <span
                  className="bg-clip-text text-transparent"
                  style={{ backgroundImage: CINDY_GRADIENT }}
                >
                  Engine
                </span>
              </h1>
              <p className="text-sm" style={{ color: "#82749a" }}>
                When enabled, Cindy checks every {cronInterval} seconds for new unread
                LinkedIn messages and automatically generates & sends
                professional replies.
              </p>
            </div>

            {/* Status Card */}
            <div
              className="p-6 rounded-2xl border mb-6"
              style={{
                background: "rgba(255, 255, 255, 0.75)",
                borderColor: cronRunning
                  ? "rgba(156, 95, 159, 0.2)"
                  : "rgba(58, 45, 77, 0.06)",
              }}
            >
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                  <div
                    className="w-12 h-12 rounded-xl flex items-center justify-center"
                    style={{
                      background: cronRunning
                        ? "rgba(156, 95, 159, 0.12)"
                        : "rgba(196, 72, 106, 0.08)",
                      border: `1px solid ${
                        cronRunning
                          ? "rgba(156, 95, 159, 0.25)"
                          : "rgba(196, 72, 106, 0.15)"
                      }`,
                    }}
                  >
                    {cronRunning ? (
                      <Zap size={22} className="text-emerald-400" />
                    ) : (
                      <Power size={22} className="text-red-400" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">
                      {cronRunning
                        ? "Cron is Active"
                        : "Cron is Off"}
                    </h3>
                    <p className="text-sm text-gray-500">
                      {cronRunning
                        ? `Checking for new messages every ${cronInterval} seconds.`
                        : "Start the cron to enable automatic replies."}
                    </p>
                    <p id="relay-status" className="mt-1 flex items-center gap-1.5 text-xs" style={{ color: relayActive ? "#b075b0" : "#b0761f" }}>
                      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: relayActive ? "#b075b0" : "#b0761f" }} />
                      {relayActive
                        ? `Chrome extension connected${relayLastSeen ? ` (last seen ${formatTime(relayLastSeen)})` : ""}`
                        : "Chrome extension not connected — the cron only runs while Chrome is open with the extension enabled."}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={runNow}
                  disabled={runningNow}
                  id="cron-run-now-btn"
                  className="px-4 py-3 rounded-xl font-bold text-sm transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2 border"
                  style={{ background: "rgba(58, 45, 77, 0.04)", borderColor: "rgba(58, 45, 77, 0.12)", color: "#4e3f63" }}
                  title="Check the inbox, reply to new messages and send due follow-ups once, right now"
                >
                  {runningNow ? <RefreshCw size={16} className="animate-spin" /> : <Zap size={16} />}
                  {runningNow ? "Running…" : "Run now"}
                </button>
                <button
                  onClick={toggleCron}
                  disabled={cronLoading}
                  id="cron-toggle-main-btn"
                  className="px-6 py-3 rounded-xl font-bold text-sm transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2"
                  style={{
                    background: cronRunning
                      ? "rgba(196, 72, 106, 0.08)"
                      : "rgba(156, 95, 159, 0.1)",
                    borderColor: cronRunning
                      ? "rgba(196, 72, 106, 0.2)"
                      : "rgba(156, 95, 159, 0.3)",
                    color: cronRunning ? "#c4486a" : "#9c5f9f",
                  }}
                >
                  {cronLoading ? (
                    <RefreshCw size={16} className="animate-spin" />
                  ) : cronRunning ? (
                    <>
                      <Square size={16} />
                      Stop Cron
                    </>
                  ) : (
                    <>
                      <Play size={16} />
                      Start Cron
                    </>
                  )}
                </button>
                </div>
              </div>

              {/* Stats Grid */}
              <div
                className="grid grid-cols-3 gap-3 p-4 rounded-xl"
                style={{
                  background: "rgba(58, 45, 77, 0.02)",
                  border: "1px solid rgba(58, 45, 77, 0.04)",
                }}
              >
                <div className="text-center">
                  <p className="text-2xl font-black text-white">
                    {cronProcessedCount}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">Replies Sent</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-black text-white">{cronInterval}s</p>
                  <p className="text-xs text-gray-500 mt-1">Check Interval</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-black text-white">
                    {cronLastRun ? formatTime(cronLastRun) : "—"}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">Last Check</p>
                </div>
              </div>



              <CronSettingsManager 
                botId="cindy" 
                accentColor="#9c5f9f" 
                onUpdate={fetchCronStatus} 
              />
            </div>

            {/* Activity Log Section */}
            <div
              className="rounded-2xl border overflow-hidden mb-6"
              style={{ borderColor: "rgba(58, 45, 77, 0.06)" }}
            >
              <div
                onClick={() => setShowCronLogs(!showCronLogs)}
                className="w-full flex items-center justify-between px-5 py-4 transition-all cursor-pointer"
                style={{ background: "rgba(58, 45, 77, 0.03)" }}
                role="button"
                tabIndex={0}
              >
                <span className="flex items-center gap-2 font-semibold text-sm text-white">
                  <Terminal size={14} className="text-emerald-400" /> Activity Log ({cronLogs.length})
                </span>
                <div className="flex items-center gap-2">
                  {cronLogs.length > 0 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowClearLogsConfirm(true);
                      }}
                      className="flex items-center justify-center p-1.5 rounded-lg transition-all cursor-pointer mr-1"
                      style={{
                        background: "rgba(196, 72, 106, 0.1)",
                        color: "#c4486a",
                        border: "1px solid rgba(196, 72, 106, 0.2)",
                      }}
                      title="Clear all activity logs"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                  {showCronLogs ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </div>
              </div>

              {showCronLogs && (
                <div className="max-h-64 overflow-y-auto p-3 space-y-1" style={{ background: "rgba(255, 255, 255, 0.75)" }}>
                  {cronLogs.length === 0 ? (
                    <p className="text-xs text-center py-4 text-gray-500">No logs yet.</p>
                  ) : (
                    [...cronLogs].reverse().map((log, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs font-mono">
                        <span className="text-gray-600 min-w-[70px] shrink-0">{formatTime(log.time)}</span>
                        <span style={{ color: logColor(log.type) }}>{log.message}</span>
                      </div>
                    ))
                  )}
                  <div ref={cronLogEndRef} />
                </div>
              )}
            </div>

            {/* How it works */}
            <div
              className="p-6 rounded-2xl border"
              style={{
                background: "rgba(255, 255, 255, 0.65)",
                borderColor: "rgba(58, 45, 77, 0.06)",
              }}
            >
              <h3 className="text-sm font-bold text-gray-300 mb-4 flex items-center gap-2">
                <Zap size={14} className="text-emerald-400" />
                How Auto-Reply Works
              </h3>
              <div className="space-y-3">
                {[
                  {
                    step: "1",
                    title: "Fetch Conversations",
                    desc: "The Session Manager extension fetches conversations inside your existing LinkedIn Chrome tab. The optional cron runs no more often than every five minutes.",
                  },
                  {
                    step: "2",
                    title: "Detect Unread Messages",
                    desc: "Parses responses to find new unread messages from other people (not your own).",
                  },
                  {
                    step: "3",
                    title: "Generate AI Reply",
                    desc: "OpenAI generates a professional, warm, and brief reply on your behalf.",
                  },
                  {
                    step: "4",
                    title: "Send Automatically",
                    desc: "The extension sends one reply at a time from your existing LinkedIn Chrome tab; the server never reuses your session for messaging by default.",
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="flex items-start gap-3 p-3 rounded-xl"
                    style={{
                      background: "rgba(58, 45, 77, 0.02)",
                      border: "1px solid rgba(58, 45, 77, 0.04)",
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-black"
                      style={{
                        background: "rgba(156, 95, 159, 0.12)",
                        color: "#9c5f9f",
                        border: "1px solid rgba(156, 95, 159, 0.2)",
                      }}
                    >
                      {item.step}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-200">
                        {item.title}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {item.desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === "knowledge-base" && (
          <div className="animate-fade-in" style={{ maxWidth: 760 }}>
            <div className="mb-6">
              <h1 className="text-2xl font-extrabold tracking-tight text-white mb-1">
                Knowledge{" "}
                <span className="bg-clip-text text-transparent" style={{ backgroundImage: CINDY_GRADIENT }}>
                  Base
                </span>
              </h1>
              <p className="text-sm" style={{ color: "#82749a" }}>
                Manage company policies, FAQs, and guidelines Cindy uses to answer LinkedIn queries.
              </p>
            </div>
            <KnowledgeBasePanel botId="cindy" accentColor="#9c5f9f" />
          </div>
        )}

        {activeTab === "escalation" && (
          <div className="animate-fade-in" style={{ maxWidth: 760 }}>
            <div className="mb-6">
              <h1 className="text-2xl font-extrabold tracking-tight text-white mb-1">
                Human{" "}
                <span className="bg-clip-text text-transparent" style={{ backgroundImage: CINDY_GRADIENT }}>
                  Escalations
                </span>
              </h1>
              <p className="text-sm" style={{ color: "#82749a" }}>
                Conversations Cindy could not handle — requires your attention.
              </p>
            </div>
            <EscalationPanel botId="cindy" accentColor="#9c5f9f" />
          </div>
        )}

        {activeTab === "follow-ups" && (
          <div className="animate-fade-in" style={{ maxWidth: 860 }}>
            <div className="mb-6">
              <h1 className="text-2xl font-extrabold tracking-tight text-white mb-1">
                Automated{" "}
                <span className="bg-clip-text text-transparent" style={{ backgroundImage: CINDY_GRADIENT }}>
                  Follow-Ups
                </span>
              </h1>
              <p className="text-sm" style={{ color: "#82749a" }}>
                Track unanswered messages and auto-send follow-ups at scheduled intervals.
              </p>
            </div>
            <FollowUpManager botName="cindy" accentColor="#9c5f9f" />
          </div>
        )}
      </main>

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={showClearLogsConfirm}
        onClose={() => setShowClearLogsConfirm(false)}
        onConfirm={handleClearLogs}
        title="Clear Activity Logs"
        message="Are you sure you want to clear all execution logs for Cindy? This action cannot be undone."
        color="#c4486a"
      />
    </div>
  );
}

const styles = `
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
  
  .bg-mesh {
    position: fixed; top: 0; left: 0; width: 100%; height: 100%; z-index: 0;
    background-image: 
      radial-gradient(at 0% 0%, rgba(156, 95, 159, 0.08) 0, transparent 50%),
      radial-gradient(at 100% 100%, rgba(135, 73, 138, 0.05) 0, transparent 50%);
    pointer-events: none;
  }
  
  .animate-fade-in { animation: fadeIn 0.4s ease-out; }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

  .no-scrollbar::-webkit-scrollbar { display: none; }
  .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }

  /* Custom scrollbar for logs */
  .max-h-64::-webkit-scrollbar {
    width: 4px;
  }
  .max-h-64::-webkit-scrollbar-track {
    background: transparent;
  }
  .max-h-64::-webkit-scrollbar-thumb {
    background: rgba(58, 45, 77, 0.05);
    border-radius: 10px;
  }
  .max-h-64::-webkit-scrollbar-thumb:hover {
    background: rgba(58, 45, 77, 0.1);
  }
`;

if (typeof document !== "undefined") {
  const styleEl = document.createElement("style");
  styleEl.innerHTML = styles;
  document.head.appendChild(styleEl);
}

export default function CindyPage() {
  return (
    <Suspense fallback={
      <div style={{ minHeight: "100vh", background: "#fcf8fb", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "#9c5f9f transparent" }} />
      </div>
    }>
      <CindyContent />
    </Suspense>
  );
}

