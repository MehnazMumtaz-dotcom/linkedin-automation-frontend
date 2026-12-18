"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Info, HardDrive, Database } from "lucide-react";

interface StorageStatus {
  browser: { provider: string; items: string[] };
  database: {
    provider: string;
    configured: boolean;
    reachable: boolean;
    suiteBotReady: boolean;
    error?: string;
    items: string[];
  };
}

const BROWSER_ITEMS_FALLBACK = ["Latest Ceevee report", "Scraper → Ceevee hand-off"];

function dbBadge(db?: StorageStatus["database"]): { label: string; color: string } {
  if (!db) return { label: "Checking…", color: "rgba(58, 45, 77, 0.62)" };
  if (!db.configured) return { label: "Not configured", color: "#b0761f" };
  if (!db.reachable) return { label: "Unreachable", color: "#c4486a" };
  if (!db.suiteBotReady) return { label: "Run migrations", color: "#b0761f" };
  return { label: "Connected", color: "#b075b0" };
}

/**
 * Small "i" badge in the bottom-left corner. The storage details only appear on
 * hover / keyboard focus, so it never clutters the screen.
 */
export function StorageInfo() {
  // Hover/focus shows the panel; a click/tap pins it open until Escape or an
  // outside click (so clicking the badge never closes what hovering opened).
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/storage", { cache: "no-store" });
      const data = await res.json();
      if (data?.success) {
        setStatus(data as StorageStatus);
        setFailed(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
  }, []);

  const show = () => {
    setHovered(true);
    void load();
  };
  const close = () => {
    setHovered(false);
    setPinned(false);
  };

  const badge = failed ? { label: "Backend offline", color: "#c4486a" } : dbBadge(status?.database);
  const browserItems = status?.browser.items ?? BROWSER_ITEMS_FALLBACK;

  // Close on Escape / outside click when opened by click or tap.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [open]);

  // Status dot on the badge itself, so DB problems are visible without hovering.
  useEffect(() => {
    void load();
  }, [load]);

  return (
    // z-index above every other fixed layer (notification centre uses 10000),
    // and a visible, high-contrast button. The old badge was 28px, 40% white on
    // a near-black background and sat under other layers, so it was effectively
    // invisible; the session-expired banner (z 9999, bottom-left) also
    // covered it completely. It now sits above that banner. An invisible strip bridges the gap to the tooltip so it no
    // longer closes while the mouse moves onto it.
    <div
      ref={rootRef}
      className="fixed bottom-16 left-5 z-[10050]"
      onMouseEnter={show}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label="Storage information"
        aria-expanded={open}
        onClick={() => {
          setPinned((p) => !p);
          void load();
        }}
        onFocus={show}
        onBlur={() => setHovered(false)}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-sky-400/40 bg-[#ffffff] text-sky-300 shadow-lg shadow-black/50 transition-colors hover:border-sky-300 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
      >
        <Info size={18} />
        <span
          aria-hidden
          className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-[#ffffff]"
          style={{ background: badge.color }}
        />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 h-3 w-72" aria-hidden />
      )}
      {open && (
        <div
          role="tooltip"
          className="absolute bottom-full left-0 mb-3 w-72 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-white/[0.08] bg-[#ffffff]/95 p-4 text-left shadow-[0_20px_50px_-12px_rgba(103, 72, 138, 0.154)] backdrop-blur-2xl"
        >
          <p className="mb-3 text-[9px] font-black uppercase tracking-[0.2em] text-white/30">Storage</p>

          <div className="mb-3">
            <div className="mb-1 flex items-center gap-2">
              <HardDrive size={12} className="text-sky-400" />
              <span className="text-[11px] font-bold text-white/85">Browser (local storage)</span>
            </div>
            <ul className="ml-5 list-disc space-y-0.5 text-[10px] text-white/50">
              {browserItems.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <p className="mt-1 ml-5 text-[9.5px] leading-snug text-white/35">
              Kept on this device only — lightweight content, cleared with browser data.
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-2">
              <Database size={12} className="text-emerald-400" />
              <span className="text-[11px] font-bold text-white/85">Database (Supabase)</span>
              <span className="ml-auto text-[9.5px] font-bold" style={{ color: badge.color }}>● {badge.label}</span>
            </div>
            <ul className="ml-5 list-disc space-y-0.5 text-[10px] text-white/50">
              {(status?.database.items ?? ["LinkedIn session", "Scraper results", "Cindy inbox, KB, escalations, follow-ups", "Cara personas"]).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <p className="mt-3 border-t border-white/[0.06] pt-2 text-[9.5px] leading-snug text-white/35">
            Next release: browser items move to Supabase too, so they sync across devices.
          </p>
        </div>
      )}
    </div>
  );
}
