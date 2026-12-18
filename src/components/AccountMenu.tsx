"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, KeyRound, AlertTriangle, Bot, RefreshCw, UserRound } from "lucide-react";
import { initials, refreshConnectedAccount, useConnectedAccount, type AccountIssue } from "@/lib/connectedAccount";

function Avatar({ name, pictureUrl, size }: { name?: string; pictureUrl?: string; size: number }) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  // Initials (or a person icon) show until the photo has loaded, and stay if it fails.
  return (
    <span
      className="relative rounded-full flex items-center justify-center font-bold text-white overflow-hidden shrink-0"
      style={{ ...style, background: name ? "linear-gradient(135deg,#7a68b8,#5a4b92)" : "rgba(58, 45, 77, 0.08)" }}
    >
      {name ? initials(name) : <UserRound size={Math.round(size * 0.55)} className="text-gray-400" />}
      {pictureUrl && !broken && (
        // LinkedIn photo URLs are signed and expire; onError keeps the initials.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={pictureUrl}
          alt=""
          referrerPolicy="no-referrer"
          ref={(el) => { if (el?.complete && el.naturalWidth > 0 && !loaded) setLoaded(true); }}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className="absolute inset-0 w-full h-full rounded-full object-cover transition-opacity duration-200"
          style={{ opacity: loaded ? 1 : 0 }}
        />
      )}
    </span>
  );
}

/** "M. Ammar Sharif" → "Ammar": skip initials so the header shows a real first name. */
function shortName(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.find((p) => p.replace(/\./g, "").length > 1) ?? parts[0] ?? name;
}

/** What to tell the user when the account name could not be read. */
function issueText(issue: AccountIssue): string {
  switch (issue) {
    case "extension-outdated":
      return "Your LinkedIn Session Manager extension is out of date. Open chrome://extensions, click Reload on it, then come back to this tab.";
    case "extension-missing":
      return "The LinkedIn Session Manager extension isn't reachable from this page. Enable it in chrome://extensions and open the dashboard at http://localhost:3000.";
    case "linkedin-logged-out":
      return "LinkedIn is logged out in this Chrome. Log in at linkedin.com, then press Retry.";
    default:
      return "Couldn't read the account name from LinkedIn right now. Open Cindy's inbox or press Retry.";
  }
}

function formatSince(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * Avatar of the LinkedIn account whose session every bot uses. Click → small
 * card with who it is, session state and which bots run on it.
 */
export function AccountMenu({ expired }: { expired: boolean }) {
  const router = useRouter();
  const { loading, connected, account, savedAt, usedBy, browserMismatch, issue } = useConnectedAccount();
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try { await refreshConnectedAccount({ askExtension: true }); } finally { setRetrying(false); }
  };
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const name = account?.name || (connected ? "LinkedIn account (name unknown)" : "No account");
  const live = connected && !expired;
  const dot = loading ? "#6c5e80" : live ? "#b075b0" : "#c4486a";
  const statusLabel = loading ? "Checking…" : !connected ? "Not connected" : expired ? "Session expired" : "Connected";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        id="account-menu-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Connected LinkedIn account: ${name} (${statusLabel})`}
        title={`${name} — ${statusLabel}`}
        onClick={() => setOpen((v) => !v)}
        className="relative flex items-center gap-2 rounded-full p-0.5 pr-0.5 sm:pr-3 border transition-colors cursor-pointer hover:bg-white/5"
        style={{ borderColor: "rgba(58, 45, 77, 0.1)", background: "rgba(58, 45, 77, 0.03)" }}
      >
        <span className="relative">
          <Avatar name={account?.name} pictureUrl={account?.pictureUrl} size={30} />
          <span
            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full"
            style={{ background: dot, boxShadow: "0 0 0 2px #fcf8fb" }}
          />
        </span>
        <span className="hidden sm:block max-w-[120px] truncate text-xs font-semibold text-gray-200">
          {account?.name ? shortName(account.name) : (loading ? "…" : connected ? "Account" : "Connect")}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Connected LinkedIn account"
          className="absolute right-0 top-full mt-2 w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border shadow-2xl z-[60] overflow-hidden animate-fade-in"
          style={{ background: "#ffffff", borderColor: "rgba(58, 45, 77, 0.1)" }}
        >
          <div className="p-4 flex items-start gap-3 border-b" style={{ borderColor: "rgba(58, 45, 77, 0.06)" }}>
            <Avatar name={account?.name} pictureUrl={account?.pictureUrl} size={48} />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Connected LinkedIn account</p>
              <p className="text-sm font-bold text-white truncate">
                {account?.name || (loading ? "Loading…" : connected ? "Session connected" : "No account connected")}
              </p>
              {!account && connected && !loading && <p className="text-xs text-gray-500 mt-0.5">Account name not available yet</p>}
              {account?.headline && <p className="text-xs text-gray-400 line-clamp-2 mt-0.5">{account.headline}</p>}
              {account?.profileUrl && (
                <a
                  href={account.profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#6f6ab5] hover:underline"
                >
                  {account.publicIdentifier ? `linkedin.com/in/${account.publicIdentifier}` : "View LinkedIn profile"} <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>

          <div className="p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-gray-500">Session</span>
              <span className="flex items-center gap-1.5 font-semibold" style={{ color: dot }}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: dot }} />
                {statusLabel}
              </span>
            </div>
            {savedAt && (
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Saved</span>
                <span className="text-gray-300">{formatSince(savedAt)}</span>
              </div>
            )}
            {usedBy.length > 0 && (
              <div>
                <p className="text-gray-500 mb-1.5 flex items-center gap-1.5"><Bot size={12} /> Used by</p>
                <div className="flex flex-wrap gap-1">
                  {usedBy.map((b) => (
                    <span key={b} className="px-2 py-0.5 rounded-md text-[10px] font-semibold border border-white/10 bg-white/5 text-gray-300">{b}</span>
                  ))}
                </div>
              </div>
            )}
            {connected && !account && !loading && !browserMismatch && (
              <div className="rounded-lg px-3 py-2.5 space-y-2" style={{ background: "rgba(58, 45, 77, 0.03)", border: "1px solid rgba(58, 45, 77, 0.06)" }}>
                <p className="flex items-start gap-2 text-[11px] leading-relaxed" style={{ color: issue === "extension-outdated" ? "#a86f1c" : "#6c5e80" }}>
                  {issue === "extension-outdated" && <AlertTriangle size={13} className="shrink-0 mt-0.5" />}
                  {issueText(issue)}
                </p>
                <button
                  type="button"
                  onClick={() => void retry()}
                  disabled={retrying}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6f6ab5] hover:underline disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw size={11} className={retrying ? "animate-spin" : ""} /> {retrying ? "Checking…" : "Retry"}
                </button>
              </div>
            )}
            {browserMismatch && (
              <p className="flex items-start gap-2 rounded-lg px-3 py-2 text-[11px] leading-relaxed" style={{ background: "rgba(176, 118, 31, 0.08)", color: "#a86f1c" }}>
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                This Chrome is logged in to a different LinkedIn account than the one saved for the bots. Press “Replace in DB” in the extension if you want the bots to use this account.
              </p>
            )}
          </div>

          <div className="px-4 pb-4">
            <button
              type="button"
              onClick={() => { setOpen(false); router.push("/"); }}
              className="w-full flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold border border-white/10 bg-white/5 text-gray-200 hover:bg-white/10 transition-colors cursor-pointer"
            >
              <KeyRound size={13} /> Manage session
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
