"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { useSSE } from "@/contexts/SSEContext";
import { AccountMenu } from "@/components/AccountMenu";

/**
 * Header pill showing the LinkedIn session state. It follows the live SSE
 * session alerts, so it flips to "Session Expired" the moment the backend
 * detects an expired session — the old pills only checked once on page load
 * and kept saying "Session Connected" while every LinkedIn call was failing.
 */
export function SessionPill() {
  const { sessionAlerts } = useSSE();
  const [expired, setExpired] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <SessionStatus onExpiredChange={setExpired} />
      <AccountMenu expired={expired || sessionAlerts.some((a) => a.botId === "cindy")} />
    </div>
  );
}

function SessionStatus({ onExpiredChange }: { onExpiredChange: (expired: boolean) => void }) {
  const router = useRouter();
  const { sessionAlerts } = useSSE();
  const [sessionActive, setSessionActive] = useState<boolean | null>(null);
  const expired = sessionAlerts.some((a) => a.botId === "cindy") || sessionActive === false;
  useEffect(() => { onExpiredChange(expired); }, [expired, onExpiredChange]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const res = await fetch("/api/bots", { cache: "no-store" });
        const data = await res.json().catch(() => null);
        // Only a real answer from the backend changes the state. A timeout, a
        // backend restart or a 5xx is "unknown" — keep showing the last state
        // instead of flashing "Session Expired".
        if (mounted && res.ok && data?.success && data.bots) setSessionActive(data.bots.cindy?.status === "active");
      } catch {
        /* network blip — keep the last known state */
      }
    };
    void load();
    const timer = window.setInterval(load, 30_000);
    // Background tabs get their timers throttled — re-check as soon as the tab is back.
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { mounted = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [sessionAlerts]);

  if (expired) {
    return (
      <button
        type="button"
        onClick={() => router.push("/")}
        title="LinkedIn rejected the saved session — refresh it with the extension (Replace in DB) or paste new cookies"
        className="hidden sm:flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-red-500/15"
        style={{ background: "rgba(196, 72, 106, 0.08)", borderColor: "rgba(196, 72, 106, 0.3)", color: "#c4486a" }}
      >
        <ShieldAlert size={16} />
        <span className="font-semibold">Session Expired — reconnect</span>
      </button>
    );
  }

  if (sessionActive === null) {
    return (
      <div
        className="hidden sm:flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border"
        style={{ background: "rgba(108, 94, 128, 0.08)", borderColor: "rgba(108, 94, 128, 0.2)", color: "#4e3f63" }}
      >
        <ShieldAlert size={16} />
        <span className="font-semibold">Checking session</span>
      </div>
    );
  }

  return (
    <div
      className="hidden sm:flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border"
      style={{ background: "rgba(176, 117, 176, 0.08)", borderColor: "rgba(176, 117, 176, 0.2)", color: "#b075b0" }}
    >
      <ShieldCheck size={16} />
      <span className="font-semibold">Session Connected</span>
    </div>
  );
}
