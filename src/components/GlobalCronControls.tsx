"use client";

import React, { useCallback, useState, useEffect, useRef } from "react";
import {
  Play,
  Square,
  Activity,
  MessageSquare,
  AlertCircle,
  RefreshCw,
  Bot,
  X,
  Zap,
} from "lucide-react";
import { useSSE, type CronStatus } from "@/contexts/SSEContext";

// ── helpers ───────────────────────────────────────────────────────────────────

function anyRunning(statuses: Record<string, CronStatus>) {
  return Object.values(statuses).some((s) => s.running);
}

/**
 * GlobalCronControls
 *
 * Cron state is delivered in real-time via SSEContext (no interval polling).
 * A 30-second fallback REST fetch is triggered after each user toggle action.
 */
export function GlobalCronControls() {
  const { cronStatuses, isConnected, refreshCronStatus } = useSSE();
  const [isExpanded, setIsExpanded] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Click outside to collapse
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsExpanded(false);
      }
    };

    if (isExpanded) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isExpanded]);

  const anyInboxRunning = cronStatuses ? anyRunning(cronStatuses.inbox) : false;

  const toggleSingleCron = useCallback(
    async (bot: string, type: "inbox") => {
      if (!cronStatuses) return;
      const currentStatus = cronStatuses[type][bot];
      if (!currentStatus) return;

      const action = currentStatus.running ? "stop" : "start";
      const url = `/api/${bot}/${type}/cron`;

      setToggling(`${bot}-${type}`);
      try {
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        await refreshCronStatus();
      } catch (err) {
        console.error(`Failed to ${action} ${bot} ${type}`, err);
      } finally {
        setToggling(null);
      }
    },
    [cronStatuses, refreshCronStatus],
  );

  const toggleCrons = useCallback(
    async (type: "inbox") => {
      if (!cronStatuses) return;
      setToggling(type);
      const action = anyInboxRunning ? "stop" : "start";

      const targets = ["/api/cindy/inbox/cron"];

      try {
        await Promise.all(
          targets.map((url) =>
            fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action }),
            }).catch((err) => console.error(`Failed to ${action} ${url}`, err)),
          ),
        );
        // SSE will push the updated cron-status; also do a REST fetch as fallback
        await refreshCronStatus();
      } finally {
        setToggling(null);
      }
    },
    [cronStatuses, anyInboxRunning, refreshCronStatus],
  );

  // Auto-refresh on mount if null
  useEffect(() => {
    if (!cronStatuses) {
      refreshCronStatus();
    }
  }, [cronStatuses, refreshCronStatus]);

  // Pretty names for the dashboard
  const botPrettyNames: Record<string, string> = {
    cindy: "Cindy (LinkedIn Inbox)",
  };

  return (
    <div 
      ref={containerRef}
      className="fixed bottom-6 right-6 z-[9999] flex flex-col items-end gap-3 pointer-events-none"
    >
      {/* Status Panel */}
      {isExpanded && (
        <div className="pointer-events-auto w-72 max-h-[60vh] overflow-y-auto bg-[#ffffff]/80 backdrop-blur-2xl border border-white/[0.08] rounded-[1.5rem] shadow-[0_20px_50px_-12px_rgba(103, 72, 138, 0.154)] p-4 mb-1 scrollbar-none animate-in fade-in zoom-in-95 slide-in-from-bottom-4 duration-300 ease-out">
          <div className="flex items-center justify-between mb-4 px-1">
            <div className="flex flex-col">
              <h3 className="text-[9px] font-black uppercase tracking-[0.2em] text-white/30">
                Network Status
              </h3>
              <div className="flex items-center gap-1.5 mt-0.5">
                <div
                  className={`w-1.5 h-1.5 rounded-full ${isConnected ? "bg-emerald-400 shadow-[0_0_8px_rgba(176, 117, 176, 0.5)]" : "bg-rose-500 animate-pulse"}`}
                />
                <span className="text-[10px] font-bold text-white/70">
                  {isConnected ? "Connected" : "Reconnecting..."}
                </span>
              </div>
            </div>
            <div className="p-1.5 rounded-lg bg-white/[0.03] border border-white/[0.05]">
              <Activity
                size={14}
                className={`text-indigo-400/80 ${anyInboxRunning ? "animate-pulse" : ""}`}
              />
            </div>
          </div>

          <div className="space-y-5">
            {/* Inbox Section */}
            <div>
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-[9px] font-black text-white/20 uppercase tracking-widest flex items-center gap-1.5">
                  <MessageSquare size={10} className="text-indigo-400/60" /> Inbox Ops
                </span>
                <div className="h-[1px] flex-1 ml-3 bg-white/[0.05]" />
              </div>
              <div className="flex flex-col gap-1.5">
                {cronStatuses ? (
                  Object.entries(cronStatuses.inbox).map(([bot, status]) => (
                    <div
                      key={bot}
                      className="group flex items-center gap-2.5 p-2 px-3 rounded-xl bg-white/[0.03] border border-white/[0.03] hover:bg-white/[0.06] hover:border-white/[0.06] transition-all duration-200"
                    >
                      <div
                        className={`w-1.5 h-1.5 rounded-full ${status.running ? (status.suspended ? "bg-amber-400" : "bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(176, 117, 176, 0.3)]") : "bg-white/10"}`}
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-[10px] font-semibold text-white/80 truncate group-hover:text-white transition-colors">
                          {botPrettyNames[bot] || bot}
                        </p>
                        {status.lastRun && (
                          <p className="text-[7.5px] text-white/30 font-medium">
                            Last:{" "}
                            {new Date(status.lastRun).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {status.suspended && (
                          <AlertCircle
                            size={10}
                            className="text-amber-400/80 animate-pulse"
                          />
                        )}
                        <button
                          disabled={!!toggling}
                          onClick={() => toggleSingleCron(bot, "inbox")}
                          className={`p-1.5 rounded-lg transition-all active:scale-95 cursor-pointer ${status.running ? "bg-rose-500/10 text-rose-400 hover:bg-rose-500/20" : "bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"} disabled:cursor-not-allowed`}
                        >
                          {toggling === `${bot}-inbox` ? (
                            <RefreshCw size={10} className="animate-spin" />
                          ) : status.running ? (
                            <Square size={10} fill="currentColor" />
                          ) : (
                            <Play size={10} fill="currentColor" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-4 text-center text-[10px] text-gray-600 font-bold animate-pulse">
                    Syncing Inbox Engine...
                  </div>
                )}
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Floating Action Buttons */}
      <div className="flex flex-col gap-2 pointer-events-auto">
        {/* Toggle Inbox Crons */}
        <button
          disabled={!!toggling}
          onClick={() => toggleCrons("inbox")}
          className={`h-9 px-5 rounded-full font-black text-[9px] uppercase tracking-widest shadow-xl transition-all active:scale-95 flex items-center gap-2.5 border cursor-pointer ${anyInboxRunning ? "bg-rose-500/10 border-rose-500/30 text-rose-500 hover:bg-rose-500/20" : "bg-indigo-500/10 border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/20 shadow-[0_0_20px_rgba(135, 102, 184, 0.15)]"} disabled:cursor-not-allowed`}
        >
          {toggling === "inbox" ? (
            <RefreshCw size={13} className="animate-spin" />
          ) : anyInboxRunning ? (
            <Square size={13} fill="currentColor" />
          ) : (
            <Play size={13} fill="currentColor" />
          )}
          Cindy Cron
        </button>

        {/* Visibility Toggle */}
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className={`group w-12 h-12 rounded-2xl shadow-2xl transition-all duration-300 flex items-center justify-center border self-end cursor-pointer relative overflow-hidden ${isExpanded ? "bg-white border-white text-black" : anyInboxRunning ? "bg-[#ffffff] border-emerald-500/50 text-white" : "bg-[#ffffff]/80 border-white/[0.08] text-white hover:bg-white/[0.05] backdrop-blur-md"}`}
        >
          {/* Professional Border Beam Animation */}
          {(anyInboxRunning) && !isExpanded && (
            <div className="border-beam-container">
              <div className="border-beam-line" style={{ offsetPath: 'rect(0 100% 100% 0 round 1rem)' }} />
            </div>
          )}

          {/* Active Glow Pulse */}
          {(anyInboxRunning) && !isExpanded && (
            <div className="absolute inset-0 bg-emerald-500/10 animate-pulse" />
          )}

          <div className="relative z-10">
            {isExpanded ? (
              <X size={20} />
            ) : anyInboxRunning ? (
              <Zap size={20} className="text-emerald-400" fill="currentColor" />
            ) : (
              <Bot size={20} className="group-hover:scale-110 transition-transform" />
            )}
          </div>

          {(anyInboxRunning) && !isExpanded && (
            <>
              <span className="absolute -inset-1 rounded-3xl bg-emerald-400/40 animate-ping opacity-30 shadow-[0_0_15px_rgba(176, 117, 176, 0.3)]" />
              <span className="absolute -inset-2 rounded-[2rem] border border-emerald-400/20 animate-pulse" />
              <div className="absolute inset-0 bg-emerald-400/20 animate-pulse pointer-events-none" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
