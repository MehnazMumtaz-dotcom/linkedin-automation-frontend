"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { useSSE } from "@/contexts/SSEContext";

/**
 * Header pill showing the LinkedIn session state. It follows the live SSE
 * session alerts, so it flips to "Session Expired" the moment the backend
 * detects an expired session — the old pills only checked once on page load
 * and kept saying "Session Connected" while every LinkedIn call was failing.
 */
export function SessionPill() {
  const router = useRouter();
  const { sessionAlerts } = useSSE();
  const [sessionActive, setSessionActive] = useState<boolean | null>(null);
  const expired = sessionAlerts.some((a) => a.botId === "cindy") || sessionActive === false;

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const res = await fetch("/api/bots", { cache: "no-store" });
        const data = await res.json();
        if (mounted) setSessionActive(res.ok && data?.bots?.cindy?.status === "active");
      } catch {
        if (mounted) setSessionActive(null);
      }
    };
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [sessionAlerts]);

  if (expired) {
    return (
      <button
        type="button"
        onClick={() => router.push("/")}
        title="LinkedIn rejected the saved session — refresh it with the extension (Replace in DB) or paste new cookies"
        className="hidden sm:flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-red-500/15"
        style={{ background: "rgba(239,68,68,0.08)", borderColor: "rgba(239,68,68,0.3)", color: "#f87171" }}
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
        style={{ background: "rgba(148,163,184,0.08)", borderColor: "rgba(148,163,184,0.2)", color: "#cbd5e1" }}
      >
        <ShieldAlert size={16} />
        <span className="font-semibold">Checking session</span>
      </div>
    );
  }

  return (
    <div
      className="hidden sm:flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border"
      style={{ background: "rgba(52,211,153,0.08)", borderColor: "rgba(52,211,153,0.2)", color: "#34d399" }}
    >
      <ShieldCheck size={16} />
      <span className="font-semibold">Session Connected</span>
    </div>
  );
}
