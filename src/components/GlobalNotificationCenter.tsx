"use client";

import { useState, useEffect, useRef } from "react";
import { Bell, BellOff, CheckCircle, AlertCircle, Info, Trash2 } from "lucide-react";
import { useSSE } from "@/contexts/SSEContext";
import { bellKey, isOverdue, readCleared, writeCleared } from "@/lib/escalationAlerts";

export function GlobalNotificationCenter() {
  const { sessionAlerts, escalations, notifications, clearNotifications, markAllAsRead } = useSSE();
  const [isOpen, setIsOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  // What "Clear All" hid. Escalations stay hidden after a reload; a session
  // alert comes back on reload because the session still needs attention.
  const [cleared, setCleared] = useState<string[]>(() => (typeof window === "undefined" ? [] : readCleared()));
  const [clearedSessions, setClearedSessions] = useState<string[]>([]);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const menuRef = useRef<HTMLDivElement>(null);

  // Derive active items
  const activeSessionBots = new Set(sessionAlerts.map(a => a.botId));

  // Combine real-time active states with the dismissible UI history
  const displayItems = [
    // 1. All currently active Session Expirations
    ...sessionAlerts.filter((s) => !clearedSessions.includes(s.botId)).map((s, idx) => ({
      id: `session-active-${s.botId}`,
      title: `Session Expired — ${s.platform}`,
      body: `${s.platform} session has expired. Action required.`,
      type: "session",
      botId: s.botId,
      platform: s.platform,
      timestamp: Date.now() - (idx * 1000), // simulate recent
      read: false,
      isActive: true
    })),
    // 2. All currently pending Escalations
    ...escalations.filter((e) => !cleared.includes(bellKey(e))).map((e) => ({
      id: `esc-active-${e.id ?? e._id}`,
      title: isOverdue(e.createdAt, openedAt) ? "Reminder — Unresolved Escalation" : `Escalation — ${e.platform}`,
      body: `${e.senderName}: "${e.lastMessage?.slice(0, 80) || ''}..."\n\nReason: ${e.reason}`,
      type: "escalation",
      botId: e.botId,
      platform: e.platform,
      timestamp: new Date(e.createdAt).getTime(),
      read: false,
      isActive: true
    })),
    // 3. Historical notifications (filter out ones that are currently active to prevent duplicates)
    ...notifications.filter(n => 
      !(n.type === "session" && activeSessionBots.has(n.botId as string))
    ).map(n => ({ ...n, isActive: false }))
  ].sort((a, b) => b.timestamp - a.timestamp);

  const unreadCount = displayItems.filter(n => !n.read && n.isActive).length;

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setPermission(Notification.permission);
    }
  }, []);

  const requestPermission = async () => {
    if (typeof window !== "undefined" && "Notification" in window) {
      const result = await Notification.requestPermission();
      setPermission(result);
    }
  };

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const toggleOpen = () => {
    if (!isOpen) {
      markAllAsRead();
      setOpenedAt(Date.now());
    }
    setIsOpen(!isOpen);
  };

  // Empties the list. Escalations are only hidden here, not resolved.
  const clearAll = () => {
    setCleared((previous) => writeCleared([...previous, ...escalations.map((e) => bellKey(e))]));
    setClearedSessions(sessionAlerts.map((s) => s.botId));
    clearNotifications();
  };

  const getIcon = (type: string) => {
    switch(type) {
      case "session": return <AlertCircle className="text-red-500 w-5 h-5 flex-shrink-0" />;
      case "escalation": return <Info className="text-amber-500 w-5 h-5 flex-shrink-0" />;
      default: return <Bell className="text-blue-400 w-5 h-5 flex-shrink-0" />;
    }
  };

  const timeAgo = (ts: number) => {
    const diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 60) return `Just now`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  };

  return (
    <div className="fixed top-4 right-4 z-[10000]" ref={menuRef}>
      {/* Bell Button */}
      <button 
        onClick={toggleOpen}
        className="relative w-9 h-9 flex items-center justify-center rounded-xl bg-[#ffffff]/40 border border-white/10 backdrop-blur-xl shadow-[0_8px_32px_rgba(103, 72, 138, 0.11)] transition-all duration-300 hover:bg-white/5 hover:scale-105 hover:border-white/20 cursor-pointer text-white group"
      >
        <Bell size={16} className={`transition-transform duration-300 group-hover:rotate-12 ${unreadCount > 0 ? "animate-pulse text-indigo-400" : "text-gray-400"}`} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[8px] font-black text-white border-2 border-[#ffffff] shadow-[0_0_10px_rgba(196, 72, 106, 0.5)]">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Notification Panel */}
      {isOpen && (
        <div className="absolute top-12 right-0 w-[340px] max-h-[80vh] flex flex-col bg-[#ffffff]/95 backdrop-blur-2xl border border-white/[0.08] rounded-2xl shadow-[0_25px_50px_-12px_rgba(103, 72, 138, 0.132)] overflow-hidden animate-in fade-in slide-in-from-top-3 duration-200">
          
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/[0.05] bg-white/[0.02]">
            <div className="flex flex-col">
              <h3 className="text-[9px] font-black text-white/30 uppercase tracking-[0.2em]">
                System Feed
              </h3>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xs font-bold text-white/90">Notifications</span>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/10 text-indigo-400 text-[9px] font-bold border border-indigo-500/20">{unreadCount} Active</span>
                )}
              </div>
            </div>
            {displayItems.length > 0 && (
              <button 
                onClick={clearAll}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.02] text-white/40 hover:bg-red-500/10 hover:text-red-400 text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer border border-white/[0.05] hover:border-red-500/20"
              >
                <Trash2 size={10} /> Clear All
              </button>
            )}
          </div>

          {/* OS Permission Banner */}
          {permission !== "granted" && (
            <div className="bg-indigo-500/5 border-b border-white/[0.05] px-4 py-3 flex flex-col gap-2">
              <div className="flex items-start gap-2.5">
                <BellOff className="text-indigo-400/80 mt-0.5" size={14} />
                <div className="flex-1">
                  <p className="text-[11px] font-black text-white/80 uppercase tracking-wider">System Alerts</p>
                  <p className="text-[10px] text-white/40 leading-tight mt-0.5">Enable OS notifications for critical bot state changes.</p>
                </div>
              </div>
              <button 
                onClick={requestPermission}
                className="w-full py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 text-[10px] font-black tracking-wide uppercase transition-all cursor-pointer"
              >
                Enable Notifications
              </button>
            </div>
          )}
          {permission === "granted" && (
             <div className="bg-emerald-500/5 border-b border-white/[0.05] px-4 py-2 flex items-center justify-between">
                <span className="text-[9px] text-emerald-400/60 font-black tracking-widest uppercase flex items-center gap-2"><CheckCircle size={10}/> Deskop Notifications Active</span>
             </div>
          )}

          {/* Notification List */}
          <div className="flex-1 overflow-y-auto w-full max-h-[50vh] p-3 space-y-2 scrollbar-none pb-5">
            {displayItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
                <div className="w-12 h-12 rounded-xl bg-white/[0.03] flex items-center justify-center mb-3">
                  <CheckCircle size={24} className="text-emerald-500/40" />
                </div>
                <p className="text-white/60 text-xs font-bold tracking-tight">All Caught Up</p>
                <p className="text-white/20 text-[10px] mt-1 uppercase tracking-widest font-black">{escalations.length > 0 ? `${escalations.length} still open in the Escalations tab` : "No active escalations"}</p>
              </div>
            ) : (
              displayItems.map((notif) => (
                <div 
                  key={notif.id} 
                  className={`flex flex-col px-4 py-4 rounded-xl transition hover:bg-white/[0.04] border ${notif.isActive ? 'bg-indigo-500/[0.03] border-indigo-500/15 shadow-sm' : 'border-transparent'}`}
                >
                  <div className="flex gap-3">
                    <div className="mt-0.5">
                      {getIcon(notif.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <p className="text-[11px] font-bold text-white/90 truncate uppercase tracking-tight">{notif.title}</p>
                        <span className="text-[9px] whitespace-nowrap text-white/20 font-bold uppercase tracking-widest">
                          {timeAgo(notif.timestamp)}
                        </span>
                      </div>
                      <p className="text-[11px] text-white/40 leading-normal line-clamp-2">
                        {notif.body}
                      </p>
                      
                      {/* Action Buttons */}
                      {notif.isActive && notif.botId && (
                        <div className="flex gap-2 mt-3">
                          {notif.type === "session" ? (
                            <a 
                              href={`/${notif.botId}?tab=inbox`}
                              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-red-500/10 text-red-500 hover:bg-red-500/20 text-[10px] font-black uppercase tracking-widest border border-red-500/20 transition-all cursor-pointer shadow-lg shadow-red-500/10"
                            >
                              Connect Now →
                            </a>
                          ) : (
                            <a 
                              href={`/${notif.botId}?tab=${
                                notif.type === 'escalation' ? 'escalation' : 
                                notif.type === 'followup' ? 'follow-ups' : 
                                'inbox'
                              }`}
                              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 text-[10px] font-black uppercase tracking-widest border border-amber-500/20 transition-all cursor-pointer shadow-lg shadow-amber-500/10"
                            >
                              {notif.type === 'followup' ? 'View Follow-Up →' : 'Solve Escalation →'}
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
