"use client";

import { useEffect, useState } from "react";
import { useSSE } from "@/contexts/SSEContext";
import { dueEscalationAlerts, type AlertMemory, type PendingEscalation } from "@/lib/escalationAlerts";

const ESCALATION_POLL_MS = 120_000;
const ALERT_MEMORY_KEY = "escalation_alerts";

interface EscalationRow extends PendingEscalation {
  platform: string;
  senderName: string;
  lastMessage?: string;
  reason: string;
}

const BOT_PATHS: Record<string, string> = {
  cindy: "/cindy",
};

export function EscalationNotifier() {
  const { sessionAlerts, setEscalations, escalationSignal } = useSSE();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // ── Escalation polling (separate from session SSE) ────────────────────────
  // The only place that raises escalation pop-ups. A live "new-escalation"
  // event bumps escalationSignal, which re-runs this and fetches straight away.
  useEffect(() => {
    let cancelled = false;

    function fireNotification(title: string, body: string, tag: string) {
      if (
        typeof window === "undefined" ||
        !("Notification" in window) ||
        Notification.permission !== "granted"
      )
        return;

      // Prefer service worker — works even when user is in VS Code / Slack / etc.
      navigator.serviceWorker?.ready
        .then((reg) => {
          reg.active?.postMessage({ type: "SHOW_NOTIFICATION", title, body, tag, icon: "/favicon.ico" });
        })
        .catch(() => {
          new Notification(title, { body, icon: "/favicon.ico", tag });
        });
    }

    function alertPending(pending: EscalationRow[]) {
      let memory: AlertMemory = {};
      try {
        memory = JSON.parse(localStorage.getItem(ALERT_MEMORY_KEY) || "{}");
      } catch {}

      const due = dueEscalationAlerts(pending, memory, Date.now());
      for (const { escalation: esc, id, reminder } of due.alerts) {
        const title = reminder ? "Reminder — Unresolved Escalation" : `Escalation — ${esc.platform}`;
        const body = `${esc.senderName}: "${String(esc.lastMessage ?? "").slice(0, 80)}..."\n\nReason: ${esc.reason}`;
        fireNotification(title, body, `esc_${id}`);
      }

      try {
        localStorage.setItem(ALERT_MEMORY_KEY, JSON.stringify(due.memory));
      } catch {}
    }

    let consecutiveFailures = 0;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    function scheduleNext(delay = ESCALATION_POLL_MS) {
      if (cancelled) return;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = setTimeout(pollEscalations, delay);
    }

    function backOff() {
      consecutiveFailures++;
      scheduleNext(Math.min(ESCALATION_POLL_MS * Math.pow(2, consecutiveFailures - 1), 30 * 60 * 1000));
    }

    async function pollEscalations() {
      try {
        const res = await fetch("/api/escalation?status=pending", {
          cache: "no-store",
        });
        if (cancelled) return;

        // Route doesn't exist on backend — stop spamming, back off
        if (res.status === 404 || res.status === 502 || res.status === 503) return backOff();

        consecutiveFailures = 0; // reset on success
        if (!res.ok) return scheduleNext();
        const data = await res.json();
        if (cancelled || !data.success) return scheduleNext();

        const pending: EscalationRow[] = data.escalations ?? [];
        setEscalations(pending);
        // "scope" means no LinkedIn account is connected: keep what was already alerted.
        if (!data.scope) alertPending(pending);
        scheduleNext();
      } catch {
        backOff();
      }
    }

    pollEscalations();

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        // Cancel any pending timer so we don't fire twice (once immediately, once from the old timer)
        if (pollTimer) clearTimeout(pollTimer);
        pollEscalations();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [escalationSignal, setEscalations]);

  // ── Reset dismissed list when alerts change (new alert appeared) ──────────
  useEffect(() => {
    if (sessionAlerts.length === 0) {
      // Nothing pending — clear dismissed to avoid stale entries
      setDismissed((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    setDismissed((prev) => {
      if (prev.size === 0) return prev; // Nothing dismissed, no cleanup needed
      const stillPending = new Set(sessionAlerts.map((a) => a.botId));
      // Only create a new Set if something was actually removed
      const hasStale = [...prev].some((id) => !stillPending.has(id));
      if (!hasStale) return prev; // Same content — keep reference stable
      return new Set([...prev].filter((id) => stillPending.has(id)));
    });
  }, [sessionAlerts]);

  const visible = sessionAlerts.filter((s) => !dismissed.has(s.botId));
  if (visible.length === 0) return null;

  return (
    <div
      style={{
        position: "fixed",
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        background: "rgba(253, 240, 243, 0.97)",
        borderTop: "1px solid rgba(196, 72, 106, 0.4)",
        padding: "10px 16px",
        display: "flex",
        alignItems: "center",
        gap: "12px",
        flexWrap: "wrap",
        fontFamily: "inherit",
        backdropFilter: "blur(8px)",
      }}
    >
      {/* Badge count */}
      <span
        style={{
          color: "#c4486a",
          fontWeight: 700,
          fontSize: "12px",
          letterSpacing: "0.05em",
          textTransform: "uppercase",
          whiteSpace: "nowrap",
          display: "flex",
          alignItems: "center",
          gap: "6px",
        }}
      >
        <span
          style={{
            background: "#c4486a",
            color: "#fff",
            borderRadius: "9999px",
            fontSize: "10px",
            fontWeight: 800,
            minWidth: "18px",
            height: "18px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "0 5px",
          }}
        >
          {visible.length}
        </span>
        SESSION EXPIRED
      </span>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", flex: 1 }}>
        {visible.map((s) => (
          <a
            key={s.botId}
            href={`${BOT_PATHS[s.botId] ?? "/"}?tab=inbox`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 12px",
              borderRadius: "6px",
              background: "rgba(196, 72, 106, 0.12)",
              border: "1px solid rgba(196, 72, 106, 0.35)",
              color: "#ad3657",
              fontSize: "12px",
              fontWeight: 600,
              textDecoration: "none",
            }}
            onMouseEnter={(e) =>
              ((e.currentTarget as HTMLAnchorElement).style.background =
                "rgba(196, 72, 106, 0.22)")
            }
            onMouseLeave={(e) =>
              ((e.currentTarget as HTMLAnchorElement).style.background =
                "rgba(196, 72, 106, 0.12)")
            }
          >
            {s.platform} — re-authenticate →
          </a>
        ))}
      </div>

      <button
        onClick={() => setDismissed(new Set(visible.map((s) => s.botId)))}
        style={{
          background: "none",
          border: "none",
          color: "#82749a",
          cursor: "pointer",
          fontSize: "18px",
          lineHeight: 1,
          padding: "2px 4px",
          flexShrink: 0,
        }}
        title="Dismiss"
      >
        ×
      </button>
    </div>
  );
}
