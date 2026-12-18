"use client";

import { useConnectedAccount } from "@/lib/connectedAccount";
import { readAccountScoped, storedOwner, writeAccountScoped } from "@/lib/accountStorage";
import { checkAuth as checkBackendAuth } from "@/lib/authCheck";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { parseProfileUrls } from "@/lib/linkedinUrls";

// Keep batches small: every profile is a real LinkedIn visit on the user's session.
const MAX_PROFILES_PER_RUN = 20;
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { 
  Linkedin, 
  Search, 
  Mail, 
  MessageSquare, 
  Zap, 
  Trash2, 
  AlertTriangle, 
  PlayCircle, 
  Activity, 
  Check, 
  Download,
  ShieldCheck,
  ShieldAlert,
  ShieldOff,
} from "lucide-react";

interface Profile {
  name: string;
  headline: string;
  location: string;
  profileUrl: string;
  vanityName: string;
}

interface Post {
  urn: string;
  text: string;
  postedDate: string;
  reactionsCount: number;
  commentsCount: number;
  repostsCount: number;
  postUrl: string;
  imageUrls: string[];
  videoUrl: string | null;
  articleUrl: string | null;
}

interface ScrapeResultItem {
  profile: Profile;
  posts: Post[];
  /** Missing on results saved before post links were fixed; those links are unreliable. */
  postsStatus?: PostsStatus;
  scrapedAt: string;
  /** True once the database has it. */
  saved?: boolean;
}

const DB_PROBLEMS: Record<string, string> = {
  "table-missing": "Posts are saved only in this browser for now. Run supabase/migrations/20261213010000_scraper_results.sql in the Supabase SQL editor, then reload this page.",
  "db-error": "Could not reach the database. Posts are kept in this browser and will be saved when the page is reloaded.",
  "account": "The connected LinkedIn account could not be confirmed. Reload this page to save these posts.",
};

type ProfileRunState = "waiting" | "running" | "done" | "warning" | "failed";

interface ProfileRun {
  url: string;
  state: ProfileRunState;
  message: string;
}

const RUN_STYLE: Record<ProfileRunState, { label: string; className: string }> = {
  waiting: { label: "Waiting", className: "text-white/40" },
  running: { label: "Scraping…", className: "text-[#9a74c0]" },
  done: { label: "Complete", className: "text-emerald-400" },
  warning: { label: "Finished", className: "text-amber-400" },
  failed: { label: "Failed", className: "text-red-400" },
};

const profileSlug = (url: string) => {
  const slug = url.replace(/\/$/, "").split("/in/")[1] || url;
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
};

import { extractVanityName } from "@/lib/linkedin";
import { BotSwitcher } from "@/components/BotSwitcher";
import { SessionPill } from "@/components/SessionPill";
import { readSSEStream } from "@/lib/sse";
import { getPostLink, type PostsStatus } from "@/lib/postLinks";
import { clearScrapes, isEmptyFailure, mergeScrapes, saveScrape, scrapeKey, syncScrapes } from "@/lib/scraperHistory";

// ── Helpers ───────────────────────────────────────────────────────────────────

const formatDisplayName = (name: string) => {
  if (!name) return "Unknown";
  // If it's a messy LinkedIn slug like m-ammar-sharif-...
  if (name.includes("-") && /^[a-z0-9\-\.]+$/.test(name)) {
    let cleaned = name.replace(/^(m|in)-/, "");
    cleaned = cleaned.replace(/-[0-9a-zA-Z]{5,}$/, "").replace(/-[0-9]+$/, "");
    return cleaned
      .replace(/[\-\.]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || name;
  }
  return name;
};

export default function ScraperPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><div className="bg-mesh" /><div className="spinner-lg spinner" /></div>}>
      <ScraperPageInner />
    </Suspense>
  );
}

function cleanScraperError(raw: string): string {
  if (!raw) return "An unexpected error occurred. Please try again.";
  // Strip Python traceback — keep only the last Exception message
  const traceIdx = raw.indexOf("Traceback (most recent call last)");
  const cleaned = traceIdx !== -1 ? raw.slice(0, traceIdx).trim() : raw.trim();
  // Map known error patterns to user-friendly messages
  if (cleaned.toLowerCase().includes("authwall") || cleaned.toLowerCase().includes("/login") || cleaned.toLowerCase().includes("authentication failed")) {
    return "LinkedIn authentication failed. Your session cookies appear invalid — please re-copy fresh cookies from your browser.";
  }
  if (cleaned.toLowerCase().includes("err_too_many_redirects") || cleaned.toLowerCase().includes("redirect loop")) {
    return "LinkedIn is blocking the scraper (redirect loop). Your cookies may be stale — please re-copy them from your browser and try again.";
  }
  if (cleaned.toLowerCase().includes("timeout") || cleaned.toLowerCase().includes("timed out")) {
    return "LinkedIn took too long to respond. Please try again in a few seconds.";
  }
  // Return the first line of the cleaned message (most readable part)
  return cleaned.split("\n")[0].slice(0, 200) || "Scraping failed. Please try again.";
}

function ScraperPageInner() {
  const router = useRouter();
  const [userName, setUserName] = useState("");
  const [profileUrls, setProfileUrls] = useState("https://www.linkedin.com/in/imnaveedsarwar/?locale=en");
  const [postsLimit, setPostsLimit] = useState(2);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [results, setResults] = useState<ScrapeResultItem[]>([]);
  const [currentProfile, setCurrentProfile] = useState("");
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  // Real-time SSE progress
  const [liveStage, setLiveStage] = useState("");
  const [liveDetail, setLiveDetail] = useState("");
  const [livePct, setLivePct] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const cancelledRef = useRef(false);
  const failReasonRef = useRef("");
  const sessionRejectedRef = useRef(false);
  const [runs, setRuns] = useState<ProfileRun[]>([]);

  const parsedUrls = useMemo(() => parseProfileUrls(profileUrls), [profileUrls]);
  const urlListNeedsCleanup =
    parsedUrls.invalid.length > 0 ||
    parsedUrls.duplicates.length > 0 ||
    profileUrls.trim() !== parsedUrls.valid.join("\n");

  const showToast = useCallback(
    (message: string, type: "success" | "error") => {
      setToast({ message, type });
      setTimeout(() => setToast(null), 4000);
    },
    []
  );

  // Stage labels for display
  const stageLabels: Record<string, string> = {
    init: "Initializing",
    browser: "Launching browser",
    profile: "Scraping profile",
    posts: "Scraping posts",
    posts_nav: "Loading activity feed",
    posts_loading: "Waiting for posts",
    posts_found: "Posts detected",
    posts_scraping: "Extracting posts",
    done: "Complete",
    error: "Error",
    result: "Done",
  };

  // Check auth
  useEffect(() => {
    async function checkAuth() {
      try {
        // Only an explicit "not authenticated" goes to the login page.
        const auth = await checkBackendAuth();
        if (auth.status === "unauthenticated") {
          router.push("/");
          return;
        }
        if (auth.status === "authenticated") setUserName(auth.name);
      } finally {
        setChecking(false);
      }
    }
    checkAuth();
  }, [router]);

  // Saved results belong to the connected LinkedIn account. They live in the
  // database (with a copy in this browser) and stay on screen until "Clear".
  const { account: connectedAccount, loading: accountLoading } = useConnectedAccount();
  const accountKey = connectedAccount?.viewerUrn ?? "";
  const [owner, setOwner] = useState(""); // account whose results are on screen
  const ownerRef = useRef("");
  const syncedRef = useRef(""); // account already loaded from the database
  const clearCountRef = useRef(0);
  const [dbProblem, setDbProblem] = useState("");

  const loadSaved = useCallback(async (account: string, snapshot: ScrapeResultItem[]) => {
    const clearsBefore = clearCountRef.current;
    const { results: stored, problem } = await syncScrapes(account, snapshot);
    if (ownerRef.current !== account || clearCountRef.current !== clearsBefore) return;
    const alreadySaved = new Set(snapshot.filter((r) => r.saved).map(scrapeKey));
    setResults((prev) => mergeScrapes(prev.filter((r) => !(r.saved && alreadySaved.has(scrapeKey(r)))), stored));
    setDbProblem(problem);
  }, []);

  useEffect(() => {
    if (accountLoading) return;
    // While the account is unknown (disconnected, or not identified yet), keep
    // showing what was saved last: an empty screen must never replace it.
    const account = accountKey || owner || storedOwner("scraper_state");
    if (!account || owner === account) return;
    const state = readAccountScoped<{ profileUrls?: string; postsLimit?: number; results?: ScrapeResultItem[] }>("scraper_state", account);
    // Results saved by an earlier version have no date yet.
    const local = (state?.results ?? []).map((r, i) => (r.scrapedAt ? r : { ...r, scrapedAt: new Date(Date.now() - i * 1000).toISOString() }));
    // Anything scraped before the account was identified belongs to it.
    const known = mergeScrapes(owner ? [] : results, local);
    setResults(known);
    if (owner) { setRuns([]); setProfileUrls(""); setPostsLimit(10); }
    if (state?.profileUrls) setProfileUrls(state.profileUrls);
    if (state?.postsLimit) setPostsLimit(state.postsLimit);
    setOwner(account);
    ownerRef.current = account;
  }, [accountKey, accountLoading, owner, results]);

  // Once the account is confirmed, load its results from the database.
  useEffect(() => {
    if (!accountKey || owner !== accountKey || syncedRef.current === accountKey) return;
    syncedRef.current = accountKey;
    void loadSaved(accountKey, results);
  }, [accountKey, owner, results, loadSaved]);

  // Keep the browser copy up to date
  useEffect(() => {
    if (!owner) return; // nothing is written before the saved results are loaded
    if (profileUrls || results.length > 0) {
      writeAccountScoped("scraper_state", owner, { profileUrls, postsLimit, results });
    }
  }, [profileUrls, postsLimit, results, owner]);

  /** Save one scraped profile to the database. */
  async function keepResult(item: ScrapeResultItem) {
    const account = ownerRef.current;
    if (!account || isEmptyFailure(item)) return; // saved once the account is known
    const problem = await saveScrape(account, item);
    setDbProblem(problem);
    if (!problem) setResults((prev) => prev.map((r) => (r === item ? { ...r, saved: true } : r)));
  }

  const searchParams = useSearchParams();

  // Show welcome toast when redirected for a fresh analysis
  useEffect(() => {
    const reason = searchParams.get("reason");
    if (reason === "new_analysis") {
      showToast("Ready for a new analysis. Please enter a LinkedIn profile URL above to begin scraping viral content.", "success");
      // Remove query param to avoid re-triggering
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [searchParams, showToast]);

  // Elapsed time counter
  useEffect(() => {
    if (loading) {
      setElapsedSec(0);
      timerRef.current = setInterval(() => setElapsedSec(s => s + 1), 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [loading]);

  function formatElapsed(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }

  function handleCancel() {
    cancelledRef.current = true;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setLoading(false);
    setCurrentProfile("");
    setLiveStage("");
    setLiveDetail("");
    setLivePct(0);
    setRuns((prev) =>
      prev.map((r) => (r.state === "waiting" || r.state === "running" ? { ...r, state: "failed", message: "Cancelled" } : r))
    );
    showToast("Scraping cancelled", "error");
  }

  function handleCleanUrls() {
    setProfileUrls(parsedUrls.valid.join("\n"));
    setError("");
  }

  async function scrapeWithSSE(url: string): Promise<ScrapeResultItem | null> {
    return new Promise((resolve) => {
      const controller = new AbortController();
      abortRef.current = controller;

      setLiveStage("init");
      setLiveDetail("Starting...");
      setLivePct(0);
      failReasonRef.current = "";

      console.log(`[scraper] Starting SSE scrape for: ${url}`);

      fetch("/api/scrape-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileUrl: url, postsLimit }),
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) {
            const data = await res.json().catch(() => ({ error: res.statusText }));
            console.error("[scraper] SSE request failed:", res.status, data);
            if (res.status === 401) {
              // Don't log out (that would expire the shared session for every bot):
              // tell the user how to refresh it and keep their work on screen.
              sessionRejectedRef.current = true;
              failReasonRef.current = data.error || "LinkedIn session rejected";
              showToast("LinkedIn rejected the saved session. Open linkedin.com in this Chrome, press \u201cReplace in DB\u201d in the extension, then try again.", "error");
              resolve(null);
              return;
            }
            failReasonRef.current = data.error || res.statusText;
            showToast(`Error scraping ${url}: ${data.error || res.statusText}`, "error");
            resolve(null);
            return;
          }

          let resultReceived = false;

          try {
            for await (const evt of readSSEStream(res)) {
              console.log(`[scraper] SSE Event [${evt.stage}]:`, evt.detail || (evt.stage === 'result' ? 'Data received' : ''));

              if (evt.stage === "result") {
                const data = evt.data;
                if (data?.error) {
                  const msg = cleanScraperError(data.error);
                  failReasonRef.current = msg;
                  if (msg.startsWith("LinkedIn authentication failed")) sessionRejectedRef.current = true;
                  setError(msg);
                  showToast(msg, "error");
                  resolve(null);
                } else if (data) {
                  resultReceived = true;
                  resolve({
                    profile: data.profile,
                    posts: data.posts || [],
                    postsStatus: data.postsStatus,
                    scrapedAt: new Date().toISOString(),
                  });
                }
                return;
              } else if (evt.stage === "error") {
                const msg = cleanScraperError(evt.detail);
                failReasonRef.current = msg;
                setError(msg);
                showToast(msg, "error");
                resolve(null);
                return;
              } else if (evt.stage === "heartbeat") {
                // Keep-alive
              } else {
                // Progress update
                setLiveStage(evt.stage || "");
                setLiveDetail(evt.detail || "");
                setLivePct(evt.pct || 0);
              }
            }
          } catch (readErr) {
            if (controller.signal.aborted) {
              // The user pressed Cancel: stopping the stream is expected, not an error.
              resolve(null);
              return;
            }
            console.error("[scraper] Stream read error:", readErr);
          }

          // If we got here and didn't resolve with a result, resolve null
          if (!resultReceived) {
            console.warn("[scraper] Stream ended without receiving result event");
            resolve(null);
          }
        })
        .catch((err) => {
          if (err.name === "AbortError") {
            console.log("[scraper] Scrape aborted");
            resolve(null);
          } else {
            console.error("[scraper] SSE networking error:", err);
            failReasonRef.current = "Network error";
            showToast(`Network error scraping ${url}`, "error");
            resolve(null);
          }
        });
    });
  }

  async function handleScrape(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setRuns([]);

    const { valid: urls, invalid } = parsedUrls;

    if (urls.length === 0) {
      setError(
        invalid.length > 0
          ? `No valid profile link found. "${invalid[0].input}": ${invalid[0].reason}.`
          : "Please enter at least one LinkedIn profile URL (e.g. https://www.linkedin.com/in/username)"
      );
      return;
    }
    if (urls.length > MAX_PROFILES_PER_RUN) {
      setError(`Too many profiles (${urls.length}). Please scrape at most ${MAX_PROFILES_PER_RUN} at a time to keep your LinkedIn account safe.`);
      return;
    }
    if (invalid.length > 0) {
      showToast(`Skipping ${invalid.length} invalid link(s) — scraping ${urls.length} valid profile(s).`, "error");
    }

    cancelledRef.current = false;
    sessionRejectedRef.current = false;
    setLoading(true);
    setRuns(urls.map((url) => ({ url, state: "waiting", message: "" })));
    const updateRun = (index: number, state: ProfileRunState, message: string) =>
      setRuns((prev) => prev.map((r, n) => (n === index ? { ...r, state, message } : r)));
    setProgress({ current: 0, total: urls.length });
    const allResults: ScrapeResultItem[] = [];
    const failed: { url: string; reason: string }[] = [];

    for (let i = 0; i < urls.length; i++) {
      if (cancelledRef.current) break;
      const url = urls[i];
      setCurrentProfile(url);
      setProgress({ current: i + 1, total: urls.length });
      updateRun(i, "running", "");

      const result = await scrapeWithSSE(url);
      if (cancelledRef.current) break;

      if (result) {
        allResults.push(result);
        setResults((prev) => mergeScrapes([result], prev));
        void keepResult(result);
        const status = result.postsStatus;
        updateRun(
          i,
          !status || status.state === "complete" || (status.state === "fewer" && status.collected > 0) ? "done" : status.state === "failed" ? "failed" : "warning",
          status?.message || `${result.posts.length} posts collected`
        );
      } else {
        const reason = failReasonRef.current || "No data returned";
        failed.push({ url, reason });
        updateRun(i, "failed", reason);
        // Only a rejected session fails every remaining profile the same way. Any other
        // error belongs to this profile alone, so the next one still runs.
        if (sessionRejectedRef.current) {
          for (let n = i + 1; n < urls.length; n++) updateRun(n, "failed", "Not started: LinkedIn session rejected");
          break;
        }
      }

      // Brief delay between profiles
      if (i < urls.length - 1) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    setLoading(false);
    setCurrentProfile("");
    setLiveStage("");
    setLiveDetail("");
    setLivePct(0);

    if (cancelledRef.current) return;

    if (failed.length > 0) {
      setError(
        `${failed.length} of ${urls.length} profile(s) failed — ` +
          failed.map((f) => `${profileSlug(f.url)}: ${f.reason}`).join(" | ")
      );
    }

    if (allResults.length > 0) {
      showToast(
        `Scraped ${allResults.reduce((a, r) => a + r.posts.length, 0)} posts from ${allResults.length} profile(s)`,
        "success"
      );
    }
  }


  function generateCSV(): string {
    const headers = [
      "Profile Name",
      "Profile URL",
      "Post Text",
      "Posted Date",
      "Reactions",
      "Comments",
      "Reposts",
      "Post URL",
      "Post URN",
      "Scraped At",
    ];

    // Properly escape a CSV field
    const escapeCSV = (value: string): string => {
      if (value.includes(",") || value.includes('"') || value.includes("\n") || value.includes("\r")) {
        return `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    };

    const scrapedAt = new Date().toLocaleString();
    const rows = results.flatMap((r) =>
      r.posts.map((post) => [
        escapeCSV(r.profile.name || ""),
        escapeCSV(r.profile.profileUrl || ""),
        escapeCSV(post.text || ""),
        escapeCSV(post.postedDate || ""),
        String(post.reactionsCount || 0),
        String(post.commentsCount || 0),
        String(post.repostsCount || 0),
        escapeCSV((r.postsStatus && getPostLink(post.postUrl)) || ""),
        escapeCSV(post.urn || ""),
        escapeCSV(scrapedAt),
      ])
    );

    return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  }

  function handleDownloadCSV() {
    if (results.length === 0) return;

    const csv = generateCSV();
    const blob = new Blob(["\ufeff" + csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `linkedin_posts_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast("CSV downloaded successfully!", "success");
  }

  async function handleLogout() {
    localStorage.removeItem("scraper_state");
    localStorage.removeItem("scraper_payload");
    localStorage.removeItem("ceevee_state");
    await fetch("/api/auth", { method: "DELETE" });
    router.push("/");
  }

  async function handleClearData() {
    if (!confirmClear) {
      // First click — ask for confirmation
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 4000); // auto-reset after 4s
      return;
    }
    // Second click — actually clear everything, including the database copy
    setConfirmClear(false);
    if (results.length > 0 && ownerRef.current && !(await clearScrapes(ownerRef.current))) {
      showToast("Could not clear the saved results from the database. Please try again.", "error");
      return;
    }
    clearCountRef.current++;
    setDbProblem("");
    localStorage.removeItem("scraper_state");
    localStorage.removeItem("scraper_payload");
    setResults([]);
    setRuns([]);
    setProfileUrls("");
    setPostsLimit(10);
    setError("");
    showToast("All data cleared. Ready for a new profile.", "success");
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="bg-mesh" />
        <div className="spinner-lg spinner" />
      </div>
    );
  }

  const totalPosts = results.reduce((a, r) => a + r.posts.length, 0);

  return (
    <div className="relative min-h-screen">
      <div className="bg-mesh" />

      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-white/5 bg-[#fcf8fb]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-3 px-4 sm:px-6 pr-16 sm:pr-20 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-linear-to-br from-[#7a68b8] to-[#9a74c0]">
              <Linkedin size={18} fill="white" stroke="white" />
            </div>
            <div>
              <h1 className="text-base font-semibold">LinkedIn Scraper</h1>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                Profile &amp; Posts Scraper
              </p>
            </div>
            <BotSwitcher currentBotId="scraper" />
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {userName && <SessionPill />}

            {/* Clear data button */}
            {(results.length > 0 || profileUrls.trim()) && (
              <button
                onClick={handleClearData}
                disabled={loading}
                className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-all cursor-pointer disabled:opacity-40 active:scale-95 shadow-sm border whitespace-nowrap"
                style={{
                  color: confirmClear ? "#c4486a" : "rgba(58, 45, 77, 0.72)",
                  background: confirmClear ? "rgba(196, 72, 106, 0.1)" : "rgba(58, 45, 77, 0.05)",
                  borderColor: confirmClear ? "rgba(196, 72, 106, 0.2)" : "rgba(58, 45, 77, 0.1)",
                }}
              >
                {confirmClear ? (
                  <>
                    <AlertTriangle size={14} strokeWidth={2.5} />
                    Confirm?
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    Clear
                  </>
                )}
              </button>
            )}



            <button
              onClick={handleLogout}
              className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-all hover:bg-white/10 active:scale-95 whitespace-nowrap"
              style={{ color: "rgba(58, 45, 77, 0.62)" }}
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="relative z-10 mx-auto max-w-7xl px-6 py-8">
        <div className="grid gap-8 lg:grid-cols-[400px_1fr]">
          {/* Left panel: Input form */}
          <div className="space-y-6">
            <div className="animate-fade-in">
              <h2 className="text-xl font-bold">Scrape Profiles</h2>
              <p
                className="mt-1 text-sm"
                style={{ color: "var(--text-secondary)" }}
              >
                Enter LinkedIn profile URLs to scrape their posts
              </p>
            </div>

            <form
              onSubmit={handleScrape}
              className="glass-card p-6 space-y-5 animate-fade-in-delay-1"
            >
              <div>
                <label
                  htmlFor="profile-urls"
                  className="mb-2 block text-sm font-medium"
                >
                  Profile URLs
                </label>
                <textarea
                  id="profile-urls"
                  className="premium-textarea"
                  placeholder={`https://linkedin.com/in/username1\nhttps://linkedin.com/in/username2\nhttps://linkedin.com/in/username3`}
                  value={profileUrls}
                  onChange={(e) => setProfileUrls(e.target.value)}
                  rows={5}
                  required
                />
                <p
                  className="mt-1.5 text-xs"
                  style={{ color: "var(--text-muted)" }}
                >
                  One URL per line (spaces or commas also work). Up to {MAX_PROFILES_PER_RUN} profiles.
                </p>
                {profileUrls.trim() && (
                  <div id="url-validation" className="mt-2 space-y-1 text-xs">
                    <p className={parsedUrls.valid.length > 0 ? "text-emerald-400" : "text-red-400"}>
                      {parsedUrls.valid.length > 0 ? "✓" : "✕"} {parsedUrls.valid.length} valid profile
                      {parsedUrls.valid.length === 1 ? "" : "s"}
                      {parsedUrls.duplicates.length > 0 && (
                        <span className="text-amber-400"> · {parsedUrls.duplicates.length} duplicate(s) will be skipped</span>
                      )}
                      {parsedUrls.valid.length > MAX_PROFILES_PER_RUN && (
                        <span className="text-red-400"> · max {MAX_PROFILES_PER_RUN} per run</span>
                      )}
                    </p>
                    {parsedUrls.invalid.slice(0, 5).map((bad, i) => (
                      <p key={i} className="text-red-400 break-all">
                        ✕ {bad.input} — {bad.reason}
                      </p>
                    ))}
                    {parsedUrls.invalid.length > 5 && (
                      <p className="text-red-400">…and {parsedUrls.invalid.length - 5} more invalid</p>
                    )}
                    {urlListNeedsCleanup && parsedUrls.valid.length > 0 && !loading && (
                      <button
                        type="button"
                        id="clean-urls-btn"
                        onClick={handleCleanUrls}
                        className="underline text-[#9a74c0] hover:opacity-80"
                      >
                        Clean up list (one valid link per line)
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="posts-limit"
                  className="mb-2 block text-sm font-medium"
                >
                  Posts per profile
                </label>
                <input
                  id="posts-limit"
                  type="number"
                  className="premium-input"
                  min={1}
                  max={50}
                  required
                  // 0 = box is empty while typing; "required" blocks submitting it.
                  value={postsLimit || ""}
                  onChange={(e) => setPostsLimit(Math.min(50, Math.max(0, parseInt(e.target.value) || 0)))}
                />
                <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
                  Shows up to this many posts, or all of them if the person has fewer. Reposts are skipped.
                </p>
              </div>

              {error && (
                <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                  ⚠️ {error}
                </div>
              )}

              <button
                type="submit"
                className="btn-primary w-full"
                disabled={loading || parsedUrls.valid.length === 0}
              >
                {loading ? (
                  <>
                    <span className="spinner" />
                    Scraping {progress.current}/{progress.total}...
                  </>
                ) : (
                  <>
                    <PlayCircle size={18} />
                    Start Scraping
                  </>
                )}
              </button>
            </form>

            {/* Progress indicator — real-time SSE */}
            {loading && currentProfile && (
              <div className="glass-card p-5 animate-fade-in border border-[#9a74c0]/20 shadow-[0_0_30px_rgba(154, 116, 192, 0.1)]">
                <div className="flex items-start gap-4 mb-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#9a74c0]/10 text-[#9a74c0] shadow-inner mb-2 lg:mb-0">
                    <Activity size={20} strokeWidth={2.5} />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold bg-linear-to-r from-[#7a68b8] to-[#9a74c0] bg-clip-text text-transparent">
                        Scraping Profile {progress.current} of {progress.total}
                      </h3>
                      <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-white/5 text-white/70">
                        {formatElapsed(elapsedSec)}
                      </span>
                    </div>
                    <p
                      className="text-xs font-mono mt-0.5 truncate max-w-[280px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {currentProfile}
                    </p>
                  </div>
                </div>

                {/* Live Status */}
                <div className="mb-4 px-1">
                  <div className="flex items-center gap-3 text-sm">
                    <div className="spinner h-4 w-4 shrink-0" style={{ borderLeftColor: '#9a74c0', borderWidth: '2px' }} />
                    <div className="flex-1 min-w-0">
                      <span className="text-white font-medium">
                        {stageLabels[liveStage] || liveStage || "Starting..."}
                      </span>
                      {liveDetail && (
                        <p className="text-xs text-white/50 truncate mt-0.5">{liveDetail}</p>
                      )}
                    </div>
                    <span className="text-xs font-mono font-bold text-[#9a74c0]">
                      {livePct}%
                    </span>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-1.5 rounded-full bg-white/5 overflow-hidden ring-1 ring-white/10 mb-4">
                  <div
                    className="h-full rounded-full bg-linear-to-r from-[#7a68b8] to-[#9a74c0] transition-all duration-700 ease-out relative"
                    style={{
                      width: `${Math.max(3, livePct)}%`,
                    }}
                  >
                    <div className="absolute inset-0 bg-white/20 animate-pulse"></div>
                  </div>
                </div>

                {/* Cancel button */}
                <button
                  onClick={handleCancel}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer border"
                  style={{
                    background: "rgba(196, 72, 106, 0.05)",
                    borderColor: "rgba(196, 72, 106, 0.2)",
                    color: "#c4486a",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(196, 72, 106, 0.1)";
                    e.currentTarget.style.borderColor = "rgba(196, 72, 106, 0.4)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "rgba(196, 72, 106, 0.05)";
                    e.currentTarget.style.borderColor = "rgba(196, 72, 106, 0.2)";
                  }}
                >
                  Cancel Scraping
                </button>
              </div>
            )}

            {/* Outcome of every submitted profile */}
            {runs.length > 0 && (
              <div id="profile-runs" className="glass-card p-5 animate-fade-in">
                <h3 className="text-sm font-semibold mb-3">Profile status</h3>
                <ul className="space-y-2">
                  {runs.map((run) => (
                    <li key={run.url} className="text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate font-medium" title={run.url}>{profileSlug(run.url)}</span>
                        <span className={`shrink-0 font-semibold ${RUN_STYLE[run.state].className}`}>
                          {RUN_STYLE[run.state].label}
                        </span>
                      </div>
                      {run.message && (
                        <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>{run.message}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Download CSV + Ceevee CTA */}
            {results.length > 0 && !loading && (
              <div className="glass-card p-5 animate-fade-in">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold">Export Results</h3>
                    <p
                      className="text-xs"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {totalPosts} posts from {results.length} profile(s)
                    </p>
                  </div>
                  <div className="badge badge-success">Ready</div>
                </div>

                <button
                  onClick={handleDownloadCSV}
                  className="btn-success w-full"
                >
                  <Download size={18} />
                  Download CSV
                </button>

                {/* Clear data — secondary action in card */}
                <button
                  onClick={handleClearData}
                  className="mt-3 w-full flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition-all cursor-pointer"
                  style={{
                    background: confirmClear ? "rgba(196, 72, 106, 0.08)" : "rgba(58, 45, 77, 0.03)",
                    border: confirmClear ? "1px solid rgba(196, 72, 106, 0.3)" : "1px solid rgba(58, 45, 77, 0.07)",
                    color: confirmClear ? "#c4486a" : "var(--text-muted)",
                  }}
                >
                  {confirmClear ? (
                    <>
                      <AlertTriangle size={14} strokeWidth={2.5} />
                      Click again to delete saved results
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} />
                      Clear all data &amp; start fresh
                    </>
                  )}
                </button>

                {/* Ceevee CTA (next step: prospect intelligence) */}
                <div className="scraper-cta-card mt-4">
                  <div className="flex items-center gap-2 mb-2">
                    <div style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      width: 24, height: 24, borderRadius: 6,
                      background: "linear-gradient(135deg, #684a98, #8766b8, #a283cc)",
                    }}>
                      <Zap size={12} strokeWidth={2.5} />
                    </div>
                    <span className="text-sm font-bold" style={{ background: "linear-gradient(135deg, #684a98, #8766b8, #a283cc)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Next Step: Ceevee Prospect Report</span>
                  </div>
                  <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                    Turn {formatDisplayName(results[0].profile.name)}&apos;s profile and {results[0].posts.length} posts into a structured research report with conversation starters.
                  </p>
                  <button
                    onClick={() => {
                      // One prospect per report: the most recently scraped profile.
                      writeAccountScoped("scraper_payload", accountKey, {
                        profiles: [results[0].profile],
                        posts: results[0].posts,
                      });
                      router.push("/ceevee");
                    }}
                    className="group relative flex w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-[#684a98] via-[#8766b8] to-[#a283cc] px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-sky-500/20 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-sky-500/40 active:translate-y-0 cursor-pointer overflow-hidden"
                  >
                    <div className="absolute inset-0 bg-white/20 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
                    <Zap size={16} fill="currentColor" />
                    <span className="z-10 relative">Research Prospect with Ceevee</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right panel: Results */}
          <div className="space-y-6">
            {dbProblem && results.length > 0 && (
              <p className="text-xs text-amber-400">
                {DB_PROBLEMS[dbProblem.startsWith("account") ? "account" : dbProblem] ?? DB_PROBLEMS["db-error"]}
              </p>
            )}
            {results.length === 0 && !loading ? (
              <div className="flex h-96 items-center justify-center animate-fade-in-delay-2">
                <div className="text-center">
                  <div
                    className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl"
                    style={{ background: "rgba(58, 45, 77, 0.03)" }}
                  >

                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="32"
                      height="32"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                      <polyline points="10 9 9 9 8 9" />
                    </svg>
                  </div>
                  <h3
                    className="text-base font-medium"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    No results yet
                  </h3>
                  <p
                    className="mt-1 text-sm"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Enter profile URLs and click Start Scraping
                  </p>
                </div>
              </div>
            ) : (
              results.map((result, idx) => (
                <div
                  key={scrapeKey(result)}
                  className="glass-card overflow-hidden animate-fade-in"
                >
                  {/* Profile header */}
                  <div className="border-b border-white/5 p-5">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#7a68b8] to-[#9a74c0] text-sm font-bold text-white">
                             {formatDisplayName(result.profile.name)
                               .split(" ")
                               .map((n: string) => n[0])
                               .join("")
                               .slice(0, 2)}
                          </div>
                          <div>
                             <h3 className="text-base font-semibold">
                               {formatDisplayName(result.profile.name)}
                             </h3>
                            {result.profile.headline && (
                              <p
                                className="text-xs max-w-xs truncate"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                {result.profile.headline}
                              </p>
                            )}
                          </div>
                        </div>
                        {result.profile.location && (
                          <p
                            className="mt-2 text-xs"
                            style={{ color: "var(--text-muted)" }}
                          >
                            📍 {result.profile.location}
                          </p>
                        )}
                      </div>
                      <div className="badge badge-info">
                        {result.posts.length}
                        {result.postsStatus?.state === "partial" ? ` of ${result.postsStatus.requested}` : ""}
                        {result.postsStatus?.state === "fewer" && result.posts.length > 0 ? " total" : ""} posts
                      </div>
                    </div>
                    {result.postsStatus && result.postsStatus.state !== "complete" && (
                      <p className={`mt-3 text-xs ${result.postsStatus.state === "failed" ? "text-red-400" : result.postsStatus.state === "fewer" ? "text-emerald-400" : "text-amber-400"}`}>
                        {result.postsStatus.message}
                      </p>
                    )}
                    {!result.postsStatus && result.posts.length > 0 && (
                      <p className="mt-3 text-xs text-amber-400">
                        These posts were scraped by the old scraper code, so their links may be wrong. Restart the Python backend (port 8000), then scrape this profile again.
                      </p>
                    )}
                  </div>

                  {/* Posts table */}
                  <div className="overflow-x-auto">
                    <table className="results-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Post Text</th>
                          <th>Date</th>
                          <th>👍</th>
                          <th>💬</th>
                          <th>🔄</th>
                          <th>Link</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.posts.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="text-center py-8"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {result.postsStatus?.state === "failed"
                                ? "Posts could not be loaded for this profile"
                                : "No posts found for this profile"}
                            </td>
                          </tr>
                        ) : (
                          result.posts.map((post, pidx) => (
                            <tr key={post.urn || pidx}>
                              <td
                                className="text-center text-xs"
                                style={{ color: "var(--text-muted)" }}
                              >
                                {pidx + 1}
                              </td>
                              <td className="truncate-cell" title={post.text || ""}>
                                {post.text
                                  ? post.text.length > 120
                                    ? post.text.slice(0, 120) + "…"
                                    : post.text
                                  : "—"}
                              </td>
                              <td
                                className="truncate-cell text-xs"
                                style={{ color: "var(--text-secondary)", maxWidth: "150px" }}
                                title={post.postedDate}
                              >
                                {post.postedDate || "—"}
                              </td>
                              <td className="text-center text-sm">
                                {post.reactionsCount || 0}
                              </td>
                              <td className="text-center text-sm">
                                {post.commentsCount || 0}
                              </td>
                              <td className="text-center text-sm">
                                {post.repostsCount || 0}
                              </td>
                              <td className="whitespace-nowrap">
                                {result.postsStatus && getPostLink(post.postUrl) ? (
                                  <a
                                    href={getPostLink(post.postUrl)!}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[#8b72c2] hover:underline text-xs"
                                  >
                                    View →
                                  </a>
                                ) : (
                                  <span
                                    className="text-xs"
                                    style={{ color: "var(--text-muted)" }}
                                    title={
                                      result.postsStatus
                                        ? "LinkedIn did not provide a link for this post"
                                        : "Restart the Python backend, then scrape this profile again"
                                    }
                                  >
                                    Link unavailable
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </main>

      {/* Toast */}
      {toast && (
        <div className={`toast toast-${toast.type}`}>{toast.message}</div>
      )}
    </div>
  );
}
