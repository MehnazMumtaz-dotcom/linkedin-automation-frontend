"use client";

import { useCallback, useState } from "react";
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

const BROWSER_ITEMS_FALLBACK = ["Scraper results", "Latest Ceevee report", "Scraper → Ceevee hand-off"];

function dbBadge(db?: StorageStatus["database"]): { label: string; color: string } {
  if (!db) return { label: "Checking…", color: "rgba(255,255,255,0.4)" };
  if (!db.configured) return { label: "Not configured", color: "#f59e0b" };
  if (!db.reachable) return { label: "Unreachable", color: "#f87171" };
  if (!db.suiteBotReady) return { label: "Run migrations", color: "#f59e0b" };
  return { label: "Connected", color: "#34d399" };
}

/**
 * Small "i" badge in the bottom-left corner. The storage details only appear on
 * hover / keyboard focus, so it never clutters the screen.
 */
export function StorageInfo() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [failed, setFailed] = useState(false);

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
    setOpen(true);
    void load();
  };

  const badge = failed ? { label: "Backend offline", color: "#f87171" } : dbBadge(status?.database);
  const browserItems = status?.browser.items ?? BROWSER_ITEMS_FALLBACK;

  return (
    <div
      className="fixed bottom-6 left-6 z-[9998]"
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
      onFocus={show}
      onBlur={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label="Storage information"
        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-[#0d0d0f]/80 text-white/40 backdrop-blur-md transition-colors hover:text-white focus:text-white focus:outline-none cursor-help"
      >
        <Info size={14} />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute bottom-9 left-0 w-72 rounded-2xl border border-white/[0.08] bg-[#0d0d0f]/95 p-4 text-left shadow-[0_20px_50px_-12px_rgba(0,0,0,0.7)] backdrop-blur-2xl"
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
              {(status?.database.items ?? ["LinkedIn session", "Cindy inbox, KB, escalations, follow-ups", "Cara personas"]).map((item) => (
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
