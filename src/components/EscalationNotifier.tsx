"use client";

import { useEffect, useRef, useState } from "react";
import { useSSE } from "@/contexts/SSEContext";

const REMINDER_INTERVAL_MS = 12 * 60 * 60 * 1000;
const ESCALATION_POLL_MS = 120_000;

const BOT_PATHS: Record<string, string> = {
  cindy: "/cindy",
};

export function EscalationNotifier() {
  const { sessionAlerts, addNotification, setEscalations } = useSSE();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // ── Escalation polling (separate from session SSE) ────────────────────────
  const notifiedEscIds = useRef<Set<string>>(new Set());
  const lastReminderCheck = useRef(0);

  useEffect(() => {
    // Restore dedup state from localStorage
    try {
      const stored = localStorage.getItem("escalation_notified_ids");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) notifiedEscIds.current = new Set(parsed);
      }
    } catch {}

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

    let consecutiveFailures = 0;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    async function pollEscalations() {
      try {
        const res = await fetch("/api/escalation?status=pending", {
          cache: "no-store",
        });

        // Route doesn't exist on backend — stop spamming, back off
        if (res.status === 404 || res.status === 502 || res.status === 503) {
          consecutiveFailures++;
          const backoffMs = Math.min(ESCALATION_POLL_MS * Math.pow(2, consecutiveFailures - 1), 30 * 60 * 1000);
          pollTimer = setTimeout(pollEscalations, backoffMs);
          return;
        }

        consecutiveFailures = 0; // reset on success
        if (!res.ok) { scheduleNext(); return; }
        const data = await res.json();
        if (!data.success) { scheduleNext(); return; }

        const pending: any[] = data.escalations ?? [];
        setEscalations(pending);
        let dirty = false;

        for (const esc of pending) {
          const id = String(esc.id || esc._id);
          if (notifiedEscIds.current.has(id)) continue;
          notifiedEscIds.current.add(id);
          dirty = true;
          
          const title = `Escalation — ${esc.platform}`;
          const body = `${esc.senderName}: "${esc.lastMessage.slice(0, 80)}..."\n\nReason: ${esc.reason}`;
          
          fireNotification(title, body, id);
          addNotification({
            title,
            body,
            type: "escalation",
            botId: esc.botId,
            platform: esc.platform
          });
        }

        if (dirty) {
          try {
            localStorage.setItem(
              "escalation_notified_ids",
              JSON.stringify(Array.from(notifiedEscIds.current))
            );
          } catch {}
        }
      } catch {
        consecutiveFailures++;
        const backoffMs = Math.min(ESCALATION_POLL_MS * Math.pow(2, consecutiveFailures - 1), 30 * 60 * 1000);
        pollTimer = setTimeout(pollEscalations, backoffMs);
        return;
      }

      // 12-hour reminders
      const now = Date.now();
      if (now - lastReminderCheck.current > REMINDER_INTERVAL_MS) {
        lastReminderCheck.current = now;
        try {
          const res = await fetch("/api/escalation/reminder", {
            cache: "no-store",
          });
          if (res.ok) {
            const data = await res.json();
            let dirty = false;
            for (const esc of data.escalations ?? []) {
              const tag = `reminder_${esc.id}`;
              if (notifiedEscIds.current.has(tag)) continue;
              notifiedEscIds.current.add(tag);
              dirty = true;
              
              const title = `Reminder — Unresolved Escalation (${esc.botId})`;
              const body = `${esc.senderName} has been waiting since ${new Date(
                esc.createdAt
              ).toLocaleString()}.\n\nReason: ${esc.reason}`;
              
              fireNotification(title, body, tag);
              addNotification({
                title,
                body,
                type: "escalation",
                botId: esc.botId,
                platform: esc.platform || "unknown"
              });
            }
            if (dirty) {
              try {
                localStorage.setItem(
                  "escalation_notified_ids",
                  JSON.stringify(Array.from(notifiedEscIds.current))
                );
              } catch {}
            }
          }
      } catch {}
      }

      scheduleNext();
    }

    function scheduleNext() {
      pollTimer = setTimeout(pollEscalations, ESCALATION_POLL_MS);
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
      if (pollTimer) clearTimeout(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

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
        background: "rgba(15, 10, 10, 0.97)",
        borderTop: "1px solid rgba(239,68,68,0.4)",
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
          color: "#f87171",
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
            background: "#ef4444",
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
              background: "rgba(239,68,68,0.12)",
              border: "1px solid rgba(239,68,68,0.35)",
              color: "#fca5a5",
              fontSize: "12px",
              fontWeight: 600,
              textDecoration: "none",
            }}
            onMouseEnter={(e) =>
              ((e.currentTarget as HTMLAnchorElement).style.background =
                "rgba(239,68,68,0.22)")
            }
            onMouseLeave={(e) =>
              ((e.currentTarget as HTMLAnchorElement).style.background =
                "rgba(239,68,68,0.12)")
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
          color: "#6b7280",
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
