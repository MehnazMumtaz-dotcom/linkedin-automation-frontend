"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface SessionAlert {
  botId: string;
  platform: string;
}

export interface CronStatus {
  running: boolean;
  suspended: boolean;
  lastRun: string | null;
  relayActive?: boolean;
  relayCronEnabled?: boolean;
  engine?: "extension" | "python";
}

export interface CronStatuses {
  inbox: Record<string, CronStatus>;
  grow: Record<string, CronStatus>;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  timestamp: number;
  read: boolean;
  type: "session" | "escalation" | "info";
  botId?: string;
  platform?: string;
}

interface SSEContextValue {
  /** Currently pending (unresolved) session alerts */
  sessionAlerts: SessionAlert[];
  /** Latest cron status snapshot, null before first SSE message */
  cronStatuses: CronStatuses | null;
  /** Whether the SSE connection is open */
  isConnected: boolean;
  /** Force-refresh cron status from the server (REST fallback) */
  refreshCronStatus: () => Promise<void>;
  /** Active escalations */
  escalations: any[];
  setEscalations: (items: any[]) => void;
  /** Legacy Append-only Notifications (for one-off alerts if needed) */
  notifications: AppNotification[];
  addNotification: (notif: Omit<AppNotification, "id" | "timestamp" | "read">) => void;
  clearNotifications: () => void;
  markAllAsRead: () => void;
  /** Last bot whose session was renewed via extension — auth pages can watch this */
  lastRenewedBot: string | null;
  /** Timestamp of the latest renewal — changes on EVERY renewal (lastRenewedBot
   *  stays "cindy", so effects depending on it only fired the first time). */
  sessionRenewedAt: number;
}

// ── Context ───────────────────────────────────────────────────────────────────

const SSEContext = createContext<SSEContextValue>({
  sessionAlerts: [],
  cronStatuses: null,
  isConnected: false,
  refreshCronStatus: async () => {},
  escalations: [],
  setEscalations: () => {},
  notifications: [],
  addNotification: () => {},
  clearNotifications: () => {},
  markAllAsRead: () => {},
  lastRenewedBot: null,
  sessionRenewedAt: 0,
});

const BOT_LABELS: Record<string, string> = {
  cindy:   "LinkedIn (Cindy)",
  cara:    "LinkedIn (Cara)",
  ceevee:  "LinkedIn (Ceevee)",
  scraper: "LinkedIn (Scraper)",
};

const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

// NEXT_PUBLIC_EXPRESS_URL:
//   http://localhost:3005  → browser connects straight to Express (local default)
//   proxy                  → same-origin /api/events through the Next.js proxy
//                            (use this when the app is opened through ngrok)
const RAW_EXPRESS_URL = (process.env.NEXT_PUBLIC_EXPRESS_URL ?? "").trim();
const EXPRESS_URL =
  RAW_EXPRESS_URL.toLowerCase() === "proxy"
    ? ""
    : (RAW_EXPRESS_URL || "http://localhost:3005").replace(/\/$/, "");

// ── Provider ──────────────────────────────────────────────────────────────────

export function SSEProvider({ children }: { children: React.ReactNode }) {
  const [sessionAlerts, setSessionAlerts] = useState<SessionAlert[]>([]);
  const [cronStatuses, setCronStatuses] = useState<CronStatuses | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [escalations, setEscalations] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [lastRenewedBot, setLastRenewedBot] = useState<string | null>(null);
  const [sessionRenewedAt, setSessionRenewedAt] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  const retryMsRef = useRef(INITIAL_RETRY_MS);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const permissionRequested = useRef(false);
  const notifiedBots = useRef<Set<string>>(new Set());
  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);

  // Keep a ref to sessionAlerts for use inside event handlers
  const sessionAlertsRef = useRef<SessionAlert[]>([]);
  sessionAlertsRef.current = sessionAlerts;

  // ── Service worker registration (enables off-platform notifications) ─────────
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => { swRegistrationRef.current = reg; })
      .catch(() => { /* SW unavailable — fall back to new Notification() */ });
  }, []);

  // ── Badge helper (updates browser tab title) ───────────────────────────────
  const updateBadge = useCallback((count: number) => {
    if (typeof document === "undefined") return;
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = count > 0 ? `(${count}) ${base}` : base;
  }, []);

  // ── Browser notification helper ────────────────────────────────────────────
  // Uses the service worker registration's showNotification() so alerts fire
  // even when the user is in VS Code, Slack, or any other app (as long as the
  // browser process is alive). This is more reliable than postMessage because
  // it doesn't require the SW to be the page controller.
  const fireNotification = useCallback(async (title: string, body: string, tag: string, requireInteraction = false) => {
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      Notification.permission !== "granted"
    )
      return;

    if ("serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        swRegistrationRef.current = reg;
        await reg.showNotification(title, {
          body,
          tag,
          icon: "/favicon.ico",
          requireInteraction,
        });
        return;
      } catch { /* SW unavailable — fall through to page-context Notification */ }
    }

    // Fallback: works when the tab is focused / Chrome is in the foreground
    new Notification(title, { body, icon: "/favicon.ico", tag });
  }, []);

  // ── Local In-App Notifications History ─────────────────────────────────────
  const addNotification = useCallback((notif: Omit<AppNotification, "id" | "timestamp" | "read">) => {
    setNotifications((prev) => {
      // Avoid exact duplicates in history (same title & body within last 24h)
      const now = Date.now();
      const isDuplicate = prev.some(
        p => p.title === notif.title && p.body === notif.body && (now - p.timestamp) < 86400000
      );
      if (isDuplicate) return prev;

      return [{
        ...notif,
        id: Math.random().toString(36).substring(2, 9),
        timestamp: now,
        read: false
      }, ...prev].slice(0, 50); // Keep last 50
    });
  }, []);

  const clearNotifications = useCallback(() => setNotifications([]), []);
  const markAllAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  // ── Fallback REST fetch for cron status ────────────────────────────────────
  const refreshCronStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/cron-control", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.statuses) setCronStatuses(data.statuses);
      }
    } catch { /* ignore */ }
  }, []);

  // ── SSE connect / reconnect ────────────────────────────────────────────────
  const connect = useCallback(() => {
    if (typeof window === "undefined") return;

    // Clean up previous connection
    esRef.current?.close();
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);

    const es = new EventSource(`${EXPRESS_URL}/api/events`);
    esRef.current = es;

    es.onopen = () => {
      setIsConnected(true);
      retryMsRef.current = INITIAL_RETRY_MS;
    };

    // ── initial snapshot ──────────────────────────────────────────────────
    es.addEventListener("connected", (e: MessageEvent) => {
      const data = JSON.parse(e.data) as {
        sessionAlerts: SessionAlert[];
        cronStatuses: CronStatuses;
      };
      const alerts = data.sessionAlerts ?? [];
      setSessionAlerts(alerts);
      if (data.cronStatuses) setCronStatuses(data.cronStatuses);
      updateBadge(alerts.length);

      // Fire notifications for any session alerts we haven't notified about yet
      // (covers the case where the tab was closed when the session expired)
      for (const alert of alerts) {
        if (!notifiedBots.current.has(alert.botId)) {
          notifiedBots.current.add(alert.botId);
          fireNotification(
            `Session Expired — ${alert.platform}`,
            `${BOT_LABELS[alert.botId] ?? alert.botId} session has expired. Click to re-authenticate.`,
            `session_${alert.botId}`,
            true
          );
          addNotification({
            title: `Session Expired — ${alert.platform}`,
            body: `${BOT_LABELS[alert.botId] ?? alert.botId} session has expired. Action required.`,
            type: "session",
            platform: alert.platform,
            botId: alert.botId,
          });
        }
      }
    });

    // ── session expired ───────────────────────────────────────────────────
    es.addEventListener("session-expired", (e: MessageEvent) => {
      const { botId, platform } = JSON.parse(e.data) as {
        botId: string;
        platform: string;
      };

      setSessionAlerts((prev) => {
        if (prev.some((a) => a.botId === botId)) return prev;
        const next = [...prev, { botId, platform }];
        updateBadge(next.length);
        return next;
      });

      if (!notifiedBots.current.has(botId)) {
        notifiedBots.current.add(botId);
        fireNotification(
          `Session Expired — ${platform}`,
          `${BOT_LABELS[botId] ?? botId} session has expired. Click to re-authenticate.`,
          `session_${botId}`,
          true
        );
        addNotification({
          title: `Session Expired — ${platform}`,
          body: `${BOT_LABELS[botId] ?? botId} session has expired. Action required.`,
          type: "session",
          platform,
          botId
        });
      }
    });

    // ── session restored ──────────────────────────────────────────────────
    es.addEventListener("session-restored", (e: MessageEvent) => {
      const { botId } = JSON.parse(e.data) as { botId: string };
      notifiedBots.current.delete(botId);
      setSessionAlerts((prev) => {
        const next = prev.filter((a) => a.botId !== botId);
        updateBadge(next.length);
        return next;
      });
    });

    // ── session renewed (extension updated cookies) ───────────────────────
    es.addEventListener("session-renewed", (e: MessageEvent) => {
      const { botName } = JSON.parse(e.data) as { botName: string };
      // Clear any alert for this bot
      notifiedBots.current.delete(botName);
      setSessionAlerts((prev) => {
        const next = prev.filter((a) => a.botId !== botName);
        updateBadge(next.length);
        return next;
      });
      // Signal consumers (e.g. auth page) that session is fresh
      setLastRenewedBot(botName);
      setSessionRenewedAt(Date.now());
    });

    // ── cron status ───────────────────────────────────────────────────────
    es.addEventListener("cron-status", (e: MessageEvent) => {
      setCronStatuses(JSON.parse(e.data) as CronStatuses);
    });

    // ── new escalation ────────────────────────────────────────────────────
    es.addEventListener("new-escalation", (e: MessageEvent) => {
      const data = JSON.parse(e.data);
      const { botId, platform, senderName, reason } = data;
      
      // Update escalations state to increment badge immediately
      setEscalations(prev => {
        // Avoid duplicates if SSE fires multiple times for same event
        if (prev.some(esc => esc.botId === botId && esc.senderName === senderName)) return prev;
        const syntheticId = `sse_${botId}_${senderName}_${Date.now()}`;
        return [...prev, { ...data, id: syntheticId, sender_name: senderName, senderName, status: "pending", created_at: new Date().toISOString() }];
      });

      fireNotification(
        `Escalation needed — ${platform}`,
        `${BOT_LABELS[botId] ?? botId}: ${senderName} requires assistance. Reason: ${reason}`,
        `esc_${botId}_${senderName}`,
        true
      );

      addNotification({
        title: `Escalation — ${platform}`,
        body: `${senderName} needs help on ${BOT_LABELS[botId] ?? botId}. Reason: ${reason}`,
        type: "escalation",
        platform,
        botId
      });
    });

    // ── follow-up sent ────────────────────────────────────────────────────
    es.addEventListener("followup-sent", (e: MessageEvent) => {
      const { botId, userName, followUpNumber } = JSON.parse(e.data);
      
      fireNotification(
        `Follow-up Sent — ${botId}`,
        `Follow-up #${followUpNumber} sent to ${userName}.`,
        `fw_${botId}_${userName}`
      );

      addNotification({
        title: `Follow-up Sent — ${botId}`,
        body: `Automated follow-up #${followUpNumber} delivered to ${userName}.`,
        type: "info",
        botId
      });
    });

    // ── error → reconnect with exponential backoff ────────────────────────
    es.onerror = () => {
      setIsConnected(false);
      es.close();
      retryTimerRef.current = setTimeout(() => {
        retryMsRef.current = Math.min(retryMsRef.current * 2, MAX_RETRY_MS);
        connect();
      }, retryMsRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fireNotification, updateBadge, addNotification]);

  // ── Mount ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    // Request notification permission on first user interaction.
    // Browsers (Chrome 71+) silently block requestPermission() calls that
    // are not triggered by a user gesture — calling it on mount does nothing.
    const requestOnInteraction = () => {
      if (
        "Notification" in window &&
        Notification.permission === "default" &&
        !permissionRequested.current
      ) {
        permissionRequested.current = true;
        Notification.requestPermission();
      }
      // Only need to run once
      document.removeEventListener("click", requestOnInteraction);
      document.removeEventListener("keydown", requestOnInteraction);
    };

    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        document.addEventListener("click", requestOnInteraction);
        document.addEventListener("keydown", requestOnInteraction);
      }
    }

    connect();

    return () => {
      document.removeEventListener("click", requestOnInteraction);
      document.removeEventListener("keydown", requestOnInteraction);
      esRef.current?.close();
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [connect]);

  const contextValue = useMemo(
    () => ({
      sessionAlerts,
      cronStatuses,
      isConnected,
      refreshCronStatus,
      escalations,
      setEscalations,
      notifications,
      addNotification,
      clearNotifications,
      markAllAsRead,
      lastRenewedBot,
      sessionRenewedAt,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionAlerts, cronStatuses, isConnected, escalations, notifications, lastRenewedBot, sessionRenewedAt],
  );

  return (
    <SSEContext.Provider value={contextValue}>
      {children}
    </SSEContext.Provider>
  );
}

// ── Consumer hook ─────────────────────────────────────────────────────────────

export function useSSE() {
  return useContext(SSEContext);
}
