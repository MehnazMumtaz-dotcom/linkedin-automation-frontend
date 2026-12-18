"use client";

import { useState, useEffect, useCallback } from "react";
import { AlertTriangle, CheckCircle, Bell, RefreshCw, User, Trash2, X, ChevronRight } from "lucide-react";
import { useSSE } from "@/contexts/SSEContext";

interface Escalation {
  id: string;
  botId: string;
  platform: string;
  conversationId: string;
  senderName: string;
  senderUsername?: string;
  lastMessage: string;
  reason: string;
  status: "pending" | "resolved" | "reminded";
  createdAt: string;
  resolvedAt?: string;
  reminderSentAt?: string;
}

interface Props {
  botId: "cindy";
  accentColor: string;
}

// ── Confirm Dialog ─────────────────────────────────────────────────────────────
interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmDialog({ open, title, message, confirmLabel = "Delete", onConfirm, onCancel }: ConfirmDialogProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center p-4"
      style={{ background: "rgba(76, 58, 102, 0.34)", backdropFilter: "blur(6px)" }}
      onClick={onCancel}
    >
      <div
        className="relative w-full max-w-md rounded-2xl border shadow-2xl animate-in fade-in zoom-in-95 duration-200"
        style={{
          background: "linear-gradient(135deg, #ffffff, #fbf6fc)",
          borderColor: "rgba(58, 45, 77, 0.1)",
          boxShadow: "0 25px 60px rgba(103, 72, 138, 0.132), 0 0 0 1px rgba(58, 45, 77, 0.05)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top accent bar */}
        <div className="absolute top-0 left-6 right-6 h-[1px]" style={{ background: "linear-gradient(90deg, transparent, rgba(196, 72, 106, 0.5), transparent)" }} />

        <div className="p-6">
          {/* Icon + Title */}
          <div className="flex items-start gap-4 mb-4">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 shadow-lg"
              style={{ background: "rgba(196, 72, 106, 0.12)", border: "1px solid rgba(196, 72, 106, 0.25)" }}>
              <Trash2 size={20} className="text-red-400" />
            </div>
            <div className="flex-1 min-w-0 pt-0.5">
              <h3 className="text-base font-bold text-white mb-1">{title}</h3>
              <p className="text-sm text-gray-400 leading-relaxed">{message}</p>
            </div>
            <button
              onClick={onCancel}
              className="p-1.5 rounded-lg text-gray-600 hover:text-gray-400 hover:bg-white/5 transition-all shrink-0"
            >
              <X size={16} />
            </button>
          </div>

          {/* Divider */}
          <div className="h-px bg-white/[0.06] mb-5" />

          {/* Actions */}
          <div className="flex items-center justify-end gap-3">
            <button
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-sm font-semibold text-gray-400 hover:text-white border border-white/10 hover:border-white/20 hover:bg-white/5 transition-all"
            >
              Cancel
            </button>
            <button
              onClick={onConfirm}
              className="px-5 py-2 rounded-xl text-sm font-bold text-white flex items-center gap-2 hover:opacity-90 active:scale-95 transition-all shadow-lg"
              style={{ background: "linear-gradient(135deg, #c4486a, #96294a)", boxShadow: "0 4px 16px rgba(196, 72, 106, 0.3)" }}
            >
              <Trash2 size={14} />
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export function EscalationPanel({ botId, accentColor }: Props) {
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ all: 0, pending: 0, resolved: 0 });
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | "pending" | "resolved">("pending");
  const [deleting, setDeleting] = useState(false);

  // Dialog state
  const [dialog, setDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }>({ open: false, title: "", message: "", confirmLabel: "Delete", onConfirm: () => {} });

  const cardBg = "rgba(58, 45, 77, 0.04)";
  const borderColor = "rgba(58, 45, 77, 0.08)";
  const accentAlpha = accentColor + "22";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ botId });
      if (filter !== "all") params.set("status", filter);
      const res = await fetch(`/api/escalation?${params}`);
      const data = await res.json();
      if (data.success) {
        setEscalations(data.escalations);
        if (data.counts) setCounts(data.counts);
      }
    } finally {
      setLoading(false);
    }
  }, [botId, filter]);

  // Reload by itself when an escalation arrives or changes while the tab is open.
  const { escalations: live, setEscalations: setLive } = useSSE();
  const liveKey = live.filter((e) => e.botId === botId).map((e) => `${e.id}:${e.lastMessage}`).join("|");
  useEffect(() => { load(); }, [load, liveKey]);

  // Keep the badge and the inbox labels in step with what was closed here.
  const forget = (id: string) => {
    const closed = escalations.find((e) => e.id === id);
    if (closed) setLive((prev) => prev.filter((e) => !(e.botId === botId && e.senderName === closed.senderName)));
  };

  function closeDialog() {
    setDialog((d) => ({ ...d, open: false }));
  }

  const resolve = async (id: string) => {
    await fetch("/api/escalation", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status: "resolved" }),
    });
    forget(id);
    load();
  };

  const deleteEscalation = (id: string) => {
    setDialog({
      open: true,
      title: "Delete Escalation",
      message: "Are you sure you want to permanently delete this escalation record? This action cannot be undone.",
      confirmLabel: "Delete",
      onConfirm: async () => {
        closeDialog();
        await fetch(`/api/escalation?id=${id}`, { method: "DELETE" });
        setEscalations((prev) => prev.filter((e) => e.id !== id));
        forget(id);
        load();
      },
    });
  };

  const deleteAllResolved = () => {
    setDialog({
      open: true,
      title: "Clear All Resolved",
      message: "Are you sure you want to permanently delete ALL resolved escalations for this bot? This action cannot be undone.",
      confirmLabel: "Clear All",
      onConfirm: async () => {
        closeDialog();
        setDeleting(true);
        try {
          await fetch(`/api/escalation?botId=${botId}&deleteAllResolved=true`, { method: "DELETE" });
          load();
        } finally {
          setDeleting(false);
        }
      },
    });
  };

  const statusColor: Record<string, string> = {
    pending: "#b0761f",
    reminded: "#c2628f",
    resolved: "#9c5f9f",
  };

  const statusIcon: Record<string, React.ReactNode> = {
    pending: <AlertTriangle size={12} />,
    reminded: <Bell size={12} />,
    resolved: <CheckCircle size={12} />,
  };

  const pending = escalations.filter((e) => e.status === "pending" || e.status === "reminded").length;

  return (
    <>
      {/* Confirm Dialog */}
      <ConfirmDialog
        open={dialog.open}
        title={dialog.title}
        message={dialog.message}
        confirmLabel={dialog.confirmLabel}
        onConfirm={dialog.onConfirm}
        onCancel={closeDialog}
      />

      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <AlertTriangle size={18} color="#b0761f" />
            <span style={{ color: "rgba(58, 45, 77, 0.9)", fontWeight: 600, fontSize: 15 }}>
              Escalations
            </span>
            {pending > 0 && (
              <span style={{
                background: "rgba(176, 118, 31, 0.2)", color: "#b0761f",
                fontSize: 11, fontWeight: 700, borderRadius: 20, padding: "2px 8px",
              }}>{pending} need attention</span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              onClick={load}
              disabled={loading}
              style={{
                background: "rgba(58, 45, 77, 0.05)", border: "1px solid rgba(58, 45, 77, 0.1)",
                borderRadius: 8, padding: "6px 10px", cursor: "pointer",
                color: "rgba(58, 45, 77, 0.72)", display: "flex", alignItems: "center", gap: 6,
              }}
            >
              <RefreshCw size={13} style={{ animation: loading ? "spin 1s linear infinite" : "none" }} />
              <span style={{ fontSize: 12 }}>Refresh</span>
            </button>

            {counts.resolved > 0 && (
              <button
                onClick={deleteAllResolved}
                disabled={deleting}
                style={{
                  background: "rgba(196, 72, 106, 0.08)", border: "1px solid rgba(196, 72, 106, 0.2)",
                  borderRadius: 8, padding: "6px 10px", cursor: "pointer",
                  color: "#c4486a", fontSize: 12, fontWeight: 600,
                  display: "flex", alignItems: "center", gap: 6,
                }}
              >
                <Trash2 size={13} />
                <span>Clear Resolved</span>
              </button>
            )}
          </div>
        </div>

        {/* Info box */}
        <div style={{
          background: "rgba(176, 118, 31, 0.06)", border: "1px solid rgba(176, 118, 31, 0.15)",
          borderRadius: 12, padding: "12px 16px", fontSize: 12, color: "rgba(58, 45, 77, 0.72)",
          lineHeight: 1.6,
        }}>
          Escalations are created when the bot cannot confidently answer from the knowledge base.
          Resolve them by replying to the customer directly, then mark as resolved here.
          Escalations older than 12 hours are automatically reminded.
        </div>

        {/* Filter tabs */}
        <div style={{ display: "flex", gap: 6 }}>
          {(["all", "pending", "resolved"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              style={{
                background: filter === f ? accentAlpha : "rgba(58, 45, 77, 0.04)",
                border: `1px solid ${filter === f ? accentColor + "44" : "rgba(58, 45, 77, 0.08)"}`,
                borderRadius: 8, padding: "5px 12px", cursor: "pointer",
                color: filter === f ? accentColor : "rgba(58, 45, 77, 0.62)",
                fontSize: 12, fontWeight: 600, textTransform: "capitalize",
                display: "flex", alignItems: "center", gap: 6,
              }}
            >
              {f === "pending" ? "Action Needed" : f}
              <span style={{
                background: filter === f ? accentColor + "33" : "rgba(58, 45, 77, 0.06)",
                fontSize: 10, padding: "1px 6px", borderRadius: 4,
                color: filter === f ? accentColor : "rgba(58, 45, 77, 0.52)"
              }}>{counts[f] || 0}</span>
            </button>
          ))}
        </div>

        {/* Escalation list */}
        {loading && escalations.length === 0 ? (
          <div style={{ textAlign: "center", color: "rgba(58, 45, 77, 0.52)", padding: 30, fontSize: 13 }}>
            Loading...
          </div>
        ) : escalations.length === 0 ? (
          <div style={{
            background: cardBg, border: `1px dashed ${borderColor}`,
            borderRadius: 14, padding: 30, textAlign: "center",
            color: "rgba(58, 45, 77, 0.47)", fontSize: 13,
          }}>
            {filter === "pending" ? "No pending escalations. Bots are handling everything." : "No escalations found."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {escalations.map((esc) => (
              <div key={esc.id} style={{
                background: esc.status === "pending"
                  ? "rgba(176, 118, 31, 0.04)"
                  : esc.status === "reminded"
                  ? "rgba(194, 98, 143, 0.04)"
                  : cardBg,
                border: `1px solid ${
                  esc.status === "pending"
                    ? "rgba(176, 118, 31, 0.15)"
                    : esc.status === "reminded"
                    ? "rgba(194, 98, 143, 0.15)"
                    : borderColor
                }`,
                borderRadius: 12, padding: 16,
              }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {/* Sender + status */}
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                      <div style={{
                        background: "rgba(58, 45, 77, 0.08)", borderRadius: "50%",
                        width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center",
                        flexShrink: 0,
                      }}>
                        <User size={13} color="rgba(58, 45, 77, 0.72)" />
                      </div>
                      <span style={{ color: "rgba(58, 45, 77, 0.85)", fontWeight: 600, fontSize: 13 }}>
                        {esc.senderName}
                        {esc.senderUsername && esc.senderUsername !== esc.senderName && (
                          <span style={{ color: "rgba(58, 45, 77, 0.57)", fontWeight: 400, marginLeft: 4 }}>
                            @{esc.senderUsername}
                          </span>
                        )}
                      </span>
                      <span style={{
                        background: (statusColor[esc.status] || "#888") + "22",
                        color: statusColor[esc.status] || "#888",
                        fontSize: 10, fontWeight: 700, borderRadius: 6,
                        padding: "2px 7px", display: "flex", alignItems: "center", gap: 4,
                        textTransform: "uppercase",
                      }}>
                        {statusIcon[esc.status]}
                        {esc.status}
                      </span>
                      <span style={{ color: "rgba(58, 45, 77, 0.47)", fontSize: 11 }}>
                        {esc.platform} · {new Date(esc.createdAt).toLocaleString()}
                      </span>
                    </div>

                    {/* Last message */}
                    <div style={{
                      background: "rgba(58, 45, 77, 0.04)", borderRadius: 8,
                      padding: "8px 12px", marginBottom: 8,
                      color: "rgba(58, 45, 77, 0.77)", fontSize: 12, lineHeight: 1.5,
                      borderLeft: "2px solid rgba(58, 45, 77, 0.1)",
                    }}>
                      <span style={{ color: "rgba(58, 45, 77, 0.47)", fontSize: 10, fontWeight: 600, display: "block", marginBottom: 3 }}>
                        LAST MESSAGE
                      </span>
                      <span style={{ whiteSpace: "pre-line" }}>{esc.lastMessage.length > 600 ? esc.lastMessage.slice(0, 600) + "..." : esc.lastMessage}</span>
                    </div>

                    {/* Reason */}
                    <div style={{ color: "rgba(176, 118, 31, 0.7)", fontSize: 11, display: "flex", alignItems: "center", gap: 5 }}>
                      <AlertTriangle size={10} />
                      <span>Reason: {esc.reason}</span>
                    </div>

                    {esc.reminderSentAt && (
                      <div style={{ color: "rgba(194, 98, 143, 0.6)", fontSize: 11, marginTop: 4, display: "flex", alignItems: "center", gap: 5 }}>
                        <Bell size={10} />
                        <span>Reminder sent at {new Date(esc.reminderSentAt).toLocaleString()}</span>
                      </div>
                    )}
                  </div>

                  {/* Action buttons */}
                  <div style={{ display: "flex", gap: 8 }}>
                    {esc.status !== "resolved" ? (
                      <button
                        onClick={() => resolve(esc.id)}
                        className="group"
                        style={{
                          background: "rgba(111, 116, 189, 0.08)", 
                          border: "1px solid rgba(111, 116, 189, 0.2)",
                          borderRadius: 8, padding: "6px 12px", cursor: "pointer",
                          color: "#6f6ab5", fontSize: 12, fontWeight: 600,
                          display: "flex", alignItems: "center", gap: 6, flexShrink: 0,
                          whiteSpace: "nowrap",
                          transition: "all 0.2s",
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = "rgba(111, 116, 189, 0.15)";
                          e.currentTarget.style.borderColor = "rgba(111, 116, 189, 0.4)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "rgba(111, 116, 189, 0.08)";
                          e.currentTarget.style.borderColor = "rgba(111, 116, 189, 0.2)";
                        }}
                      >
                        <span>Solve Escalation</span>
                        <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                      </button>
                    ) : (
                      <button
                        onClick={() => deleteEscalation(esc.id)}
                        style={{
                          background: "rgba(196, 72, 106, 0.08)", border: "1px solid rgba(196, 72, 106, 0.2)",
                          borderRadius: 8, padding: "6px 12px", cursor: "pointer",
                          color: "#c4486a", fontSize: 12, fontWeight: 600,
                          display: "flex", alignItems: "center", gap: 5, flexShrink: 0,
                        }}
                      >
                        <Trash2 size={12} />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
