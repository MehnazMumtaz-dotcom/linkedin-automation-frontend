"use client";

import { useConnectedAccount } from "@/lib/connectedAccount";
import { readAccountScoped, writeAccountScoped } from "@/lib/accountStorage";
import { loadHistory, saveToHistory, keepReport, syncHistory, deleteReport, mergeReports, reportId } from "@/lib/ceeveeHistory";
import { checkAuth } from "@/lib/authCheck";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { parseProfileUrls } from "@/lib/linkedinUrls";
import { 
  Search, 
  ShieldCheck, 
  ShieldOff, 
  RotateCcw, 
  Copy, 
  Check, 
  FileText, 
  ExternalLink, 
  MessageSquare, 
  AlertCircle,
  Headphones,
  UserCheck,
  ShieldAlert
} from "lucide-react";

import { BotSwitcher } from "@/components/BotSwitcher";
import { SessionPill } from "@/components/SessionPill";

// ── Types ──────────────────────────────────────────────────────────────────────

interface RawExperience {
  position_title?: string;
  institution_name?: string;
  linkedin_url?: string;
  from_date?: string;
  to_date?: string;
  duration?: string;
  location?: string;
  description?: string;
}

interface RawEducation {
  institution_name?: string;
  degree?: string;
  linkedin_url?: string;
  from_date?: string;
  to_date?: string;
  description?: string;
}

interface RawAccomplishment {
  category: string;
  title: string;
  issuer?: string;
  issued_date?: string;
  credential_id?: string;
  credential_url?: string;
}

interface RawInterest {
  name: string;
  category: string;
  linkedin_url?: string;
}

interface RawContact {
  type: string;
  value: string;
  label?: string;
}

interface Profile {
  name: string;
  headline: string;
  location: string;
  profileUrl: string;
  vanityName?: string;
  about?: string;
  open_to_work?: boolean;
  profile_picture_url?: string;
  skills?: string[];
  experiences?: RawExperience[];
  educations?: RawEducation[];
  accomplishments?: RawAccomplishment[];
  interests?: RawInterest[];
  contacts?: RawContact[];
}

interface PostSummary {
  text: string;
  reactionsCount: number;
  commentsCount: number;
  repostsCount: number;
  postedDate: string;
  postUrl: string;
}

interface TopicInsight {
  topic: string;
  frequency: string;
  stance: string;
  evidence: string;
}

interface ConversationStarter {
  approach: string;
  message: string;
  rationale: string;
  confidence: number;
}

interface ProspectReport {
  executiveSummary: string;
  profileAnalysis: {
    roleLevel: string;
    industryFocus: string[];
    areasOfExpertise: string[];
    estimatedCompanyStage: string;
  };
  careerTrajectory: {
    currentFocus: string;
    keyTransitions: string;
    notableCompanies: string[];
    awardsAndCertifications: string[];
    educationBackground: string;
  };
  contentAnalysis: {
    primaryTopics: TopicInsight[];
    contentStyle: string;
    postingPatterns: string;
    topPerformingContent: string;
  };
  professionalInsights: {
    currentFocus: string;
    challengesMentioned: string[];
    achievementsMentioned: string[];
    toolsAndTechnologies: string[];
    networkAndInfluence: string;
  };
  personalityProfile: {
    communicationStyle: string;
    values: string[];
    petPeeves: string[];
    motivations: string[];
  };
  conversationStarters: ConversationStarter[];
  keyReferences: {
    quotableLines: string[];
    topicsToAvoid: string[];
    commonGround: string[];
  };
}

interface CeeveeResponse {
  success: boolean;
  profile: Profile;
  posts: PostSummary[];
  report: ProspectReport;
  meta: {
    postsAnalyzed: number;
    generatedAt: string;
    poweredBy: string;
  };
}

// ── Copy Button ────────────────────────────────────────────────────────────────

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className="ceevee-copy-btn"
      style={{
        background: copied ? "rgba(102, 120, 184, 0.08)" : "rgba(58, 45, 77, 0.04)",
        borderColor: copied ? "rgba(102, 120, 184, 0.25)" : "rgba(58, 45, 77, 0.08)",
        color: copied ? "#6678b8" : "#6c5e80",
      }}
    >
      {copied ? (
        <>
          <Check size={12} strokeWidth={2.5} />
          Copied
        </>
      ) : (
        <>
          <Copy size={12} />
          {label || "Copy"}
        </>
      )}
    </button>
  );
}

// ── Confidence Badge ───────────────────────────────────────────────────────────

function ConfidenceBadge({ score }: { score: number }) {
  let color = "#6c5e80";
  let label = "Fair";
  if (score >= 90) { color = "#6678b8"; label = "Excellent"; }
  else if (score >= 80) { color = "#9a74c0"; label = "Strong"; }
  else if (score >= 70) { color = "#a86aae"; label = "Good"; }

  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold"
      style={{ color, background: `${color}15`, border: `1px solid ${color}30` }}
    >
      {score}% {label}
    </span>
  );
}

// ── Section Header ─────────────────────────────────────────────────────────────

function SectionHeader({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="flex items-center gap-3 mb-5">
      <div
        className="flex items-center justify-center rounded-lg shrink-0"
        style={{ width: 36, height: 36, background: "rgba(118, 86, 168, 0.1)", border: "1px solid rgba(118, 86, 168, 0.2)" }}
      >
        {icon}
      </div>
      <div>
        <h3 className="text-[15px] font-bold text-white">{title}</h3>
        {subtitle && <p className="text-[11px] mt-0.5" style={{ color: "#82749a" }}>{subtitle}</p>}
      </div>
    </div>
  );
}

// ── Loading States ────────────────────────────────────────────────────────────

const LOADING_STEPS = [
  "Initializing...",
  "Launching browser",
  "Scraping profile",
  "Scraping posts & comments",
  "Processing scraped data",
  "Analyzing with AI...",
  "Generating dossier...",
];

function LoadingOverlay({ step, elapsedSec, liveDetail, livePct, onCancel }: { step: number; elapsedSec: number; liveDetail?: string; livePct?: number; onCancel?: () => void }) {
  const formatElapsed = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  // Use actual SSE pct when available, otherwise fall back to step-based
  const progressPct = (livePct && livePct > 0)
    ? Math.max(5, livePct)
    : Math.max(5, ((step + 1) / LOADING_STEPS.length) * 100);

  return (
    <div className="max-w-md mx-auto mt-16 animate-fade-in">
      <div className="p-8 rounded-2xl border border-white/10 bg-black/40 backdrop-blur-xl text-center">
        <div
          className="mx-auto mb-6 flex items-center justify-center rounded-2xl"
          style={{
            width: 64,
            height: 64,
            background: "linear-gradient(135deg, #8766b8, #6660ab)",
            boxShadow: "0 0 40px rgba(135, 102, 184, 0.3)",
            animation: "ceevee-pulse 2s ease-in-out infinite",
          }}
        >
          <Search size={28} />
        </div>

        <h3 className="text-lg font-bold text-white mb-1">Researching Prospect</h3>
        <div className="flex items-center justify-center gap-3 mb-5">
          <span className="text-sm text-gray-400">Elapsed</span>
          <span className="text-sm font-mono font-bold text-[#8766b8] bg-[#8766b8]/10 px-2 py-0.5 rounded-md">
            {formatElapsed(elapsedSec)}
          </span>
          {livePct != null && livePct > 0 && (
            <span className="text-sm font-mono font-bold text-[#8766b8]">{livePct}%</span>
          )}
        </div>

        <div className="space-y-2 mb-5">
          {LOADING_STEPS.map((label, i) => (
            <div
              key={i}
              className="flex items-center gap-3 px-4 py-2 rounded-lg transition-all duration-500"
              style={{
                background: i === step ? "rgba(135, 102, 184, 0.08)" : "transparent",
                opacity: i <= step ? 1 : 0.3,
              }}
            >
              <div className="w-5 h-5 flex items-center justify-center shrink-0">
                {i < step ? (
                  <Check size={14} stroke="#6678b8" strokeWidth={2.5} />
                ) : i === step ? (
                  <div className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                ) : (
                  <div className="w-1.5 h-1.5 rounded-full bg-gray-600" />
                )}
              </div>
              <span className="text-sm text-left flex-1" style={{ color: i <= step ? "#3a2d4d" : "#82749a" }}>
                {label}
              </span>
            </div>
          ))}
        </div>

        {liveDetail && (
          <p className="text-xs text-[#8766b8]/70 mb-4 font-mono truncate">{liveDetail}</p>
        )}

        {/* Progress bar — driven by real SSE pct */}
        <div className="h-1.5 rounded-full bg-white/5 overflow-hidden ring-1 ring-white/10 mb-5">
          <div
            className="h-full rounded-full transition-all duration-700 ease-out relative"
            style={{
              width: `${progressPct}%`,
              background: "linear-gradient(135deg, #8766b8, #6660ab)",
            }}
          >
            <div className="absolute inset-0 bg-white/20 animate-pulse"></div>
          </div>
        </div>

        {onCancel && (
          <button
            onClick={onCancel}
            className="text-xs text-red-400/70 hover:text-red-400 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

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

// ── Main Page ──────────────────────────────────────────────────────────────────

export default function CeeveePage() {
  const router = useRouter();

  const [checking, setChecking] = useState(true);
  const [profileUrl, setProfileUrl] = useState("");
  const [postsLimit, setPostsLimit] = useState(10);
  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [data, setData] = useState<CeeveeResponse | null>(null);
  const [history, setHistory] = useState<CeeveeResponse[]>([]);
  const [confirmRemove, setConfirmRemove] = useState("");
  const [storageProblem, setStorageProblem] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [activeSection, setActiveSection] = useState(0);

  const showToast = useCallback((message: string, type: "success" | "error") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const [isAuthenticated, setIsAuthenticated] = useState(false);

  // Auth check
  useEffect(() => {
    // Only an explicit "not authenticated" goes to the login page; a backend
    // blip (restart, tab waking up) keeps the user here.
    void checkAuth().then((auth) => {
      if (auth.status === "unauthenticated") {
        router.push("/"); // stay in "checking" while redirecting so data effects don't fire
        return;
      }
      setIsAuthenticated(true);
      setChecking(false);
    });
  }, [router]);



  // Check for pre-scraped data from scraper page
  // The saved report belongs to the connected LinkedIn account: restore it only
  // for that account, and clear it if a different account connects.
  const { account: connectedAccount, loading: accountLoading } = useConnectedAccount();
  const accountKey = connectedAccount?.viewerUrn ?? "";
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  useEffect(() => {
    if (accountLoading || restoredFor === accountKey) return;
    if (restoredFor !== null) setData(null);
    const saved = readAccountScoped<{ data?: CeeveeResponse }>("ceevee_state", accountKey);
    if (saved?.data) setData(saved.data);
    // A report made before history existed is added to it once.
    if (accountKey && !localStorage.getItem(`ceevee_adopted:${accountKey}`)) {
      if (saved?.data) saveToHistory(accountKey, saved.data);
      localStorage.setItem(`ceevee_adopted:${accountKey}`, "1");
    }
    setHistory(loadHistory<CeeveeResponse>(accountKey));
    setRestoredFor(accountKey);
  }, [accountKey, accountLoading, restoredFor]);

  // Persist report locally so it survives navigation between suite tools
  useEffect(() => {
    if (data && restoredFor === accountKey) writeAccountScoped("ceevee_state", accountKey, { data });
  }, [data, accountKey, restoredFor]);

  // Load the saved research history from the database
  useEffect(() => {
    if (restoredFor === null) return;
    let stale = false;
    void syncHistory<CeeveeResponse>(restoredFor).then((result) => {
      if (stale) return;
      setHistory(result.reports);
      setStorageProblem(result.problem);
    });
    return () => { stale = true; };
  }, [restoredFor]);

  // Show a new report and save it to the history
  function showNewReport(report: CeeveeResponse) {
    setData(report);
    setHistory((previous) => mergeReports([report], previous));
    void keepReport(accountKey, report).then(setStorageProblem);
  }

  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveDetail, setLiveDetail] = useState("");
  const [livePct, setLivePct] = useState(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Stage-to-loadingStep mapping for SSE events
  const stageToStep: Record<string, number> = useMemo(() => ({
    init: 0,
    browser: 1,
    profile: 2,
    posts: 3,
    posts_nav: 3,
    posts_loading: 3,
    posts_found: 3,
    posts_scraping: 3,
    comments: 3,
    done: 4,
    ai: 5,
    ai_done: 6,
  }), []);

  // Elapsed timer — starts with loading
  useEffect(() => {
    if (!loading) {
      setElapsedSec(0);
      return;
    }
    timerRef.current = setInterval(() => setElapsedSec(s => s + 1), 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loading]);

  function handleCancelAnalyze() {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setLoading(false);
    setLiveDetail("");
    setLivePct(0);
    showToast("Analysis cancelled", "error");
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setFieldErrors({});
    setData(null);
    setLoadingStep(0);
    setLiveDetail("");
    setLivePct(0);

    const parsed = parseProfileUrls(profileUrl);
    if (parsed.valid.length === 0) {
      const bad = parsed.invalid[0];
      setFieldErrors({
        profileUrl: bad
          ? `${bad.reason}. Example: https://www.linkedin.com/in/username`
          : "Please enter a LinkedIn profile URL (e.g. https://www.linkedin.com/in/username)",
      });
      return;
    }
    if (parsed.valid.length > 1) {
      setFieldErrors({ profileUrl: "Ceevee analyzes one profile at a time — please enter a single profile URL." });
      return;
    }
    const url = parsed.valid[0];

    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/ceevee-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileUrl: url, postsLimit }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: res.statusText }));
        if (res.status === 401) {
          // Don't log out (that would expire the shared session for every bot):
          // tell the user how to refresh it and keep their work on screen.
          showToast("LinkedIn rejected the saved session. Open linkedin.com in this Chrome, press \u201cReplace in DB\u201d in the extension, then try again.", "error");
          return;
        }
        setError(data.error || "Failed to start analysis");
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setError("Stream unavailable. Please try again.");
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith("data: ")) continue;

            try {
              const evt = JSON.parse(trimmed.slice(6));
              console.log(`[ceevee] SSE [${evt.stage}] ${evt.detail || ""}`);

              if (evt.stage === "result") {
                const result = evt.data;
                if (result?.error) {
                  if (result.error.includes("Not logged in") || result.error.includes("authenticate")) {
                    // Don't log out (that would expire the shared session for every bot):
                    // tell the user how to refresh it and keep their work on screen.
                    showToast("LinkedIn rejected the saved session. Open linkedin.com in this Chrome, press \u201cReplace in DB\u201d in the extension, then try again.", "error");
                  } else {
                    setError(result.error);
                  }
                } else if (result) {
                  showNewReport(result as CeeveeResponse);
                  showToast("Prospect dossier generated successfully", "success");
                }
                return;
              } else if (evt.stage === "error") {
                if (evt.detail?.includes("Not logged in") || evt.detail?.includes("authenticate")) {
                  // Don't log out (that would expire the shared session for every bot):
                  // tell the user how to refresh it and keep their work on screen.
                  showToast("LinkedIn rejected the saved session. Open linkedin.com in this Chrome, press \u201cReplace in DB\u201d in the extension, then try again.", "error");
                } else {
                  setError(evt.detail || "Analysis error");
                }
                return;
              } else if (evt.stage === "heartbeat") {
                // keep-alive, ignore
              } else {
                // Progress update
                setLiveDetail(evt.detail || "");
                setLivePct(evt.pct || 0);
                const step = stageToStep[evt.stage];
                if (step !== undefined) setLoadingStep(step);
              }
            } catch (parseErr) {
              console.error("[ceevee] SSE parse error:", parseErr);
            }
          }
        }
      } catch (readErr: any) {
        if (readErr?.name !== "AbortError") {
          console.error("[ceevee] Stream read error:", readErr);
          setError("Connection lost. Please try again.");
        }
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        console.error("[ceevee] Fetch error:", err);
        setError("Network error. Please try again.");
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  // Handle pre-scraped data flow from scraper
  async function handleAnalyzeFromScraper() {
    setError("");
    setData(null);
    setLoadingStep(0);
    setLoading(true);

    try {
      const payload = readAccountScoped<{ profiles?: unknown[]; posts?: unknown[] }>("scraper_payload", accountKey);
      if (!payload) {
        setError("No scraped data found. Please scrape a profile first.");
        setLoading(false);
        return;
      }

      if (!payload.profiles || payload.profiles.length === 0) {
        setError("No profile data found.");
        setLoading(false);
        return;
      }

      const res = await fetch("/api/ceevee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: payload.profiles[0],
          posts: payload.posts,
        }),
      });

      const result = await res.json();

      if (!res.ok) {
        if (res.status === 401) {
          // Don't log out (that would expire the shared session for every bot):
          // tell the user how to refresh it and keep their work on screen.
          showToast("LinkedIn rejected the saved session. Open linkedin.com in this Chrome, press \u201cReplace in DB\u201d in the extension, then try again.", "error");
          return;
        }
        setError(result.error || "Failed to generate report");
        return;
      }

      showNewReport(result as CeeveeResponse);
      showToast("Prospect dossier generated successfully", "success");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleReset() {
    setData(null);
    setProfileUrl("");
    setError("");
    localStorage.removeItem("ceevee_state");
  }

  function handleOpenReport(saved: CeeveeResponse) {
    setError("");
    setActiveSection(0);
    setData(saved);
  }

  async function handleRemoveReport(id: string) {
    if (confirmRemove !== id) {
      // First click asks for confirmation.
      setConfirmRemove(id);
      setTimeout(() => setConfirmRemove((current) => (current === id ? "" : current)), 4000);
      return;
    }
    setConfirmRemove("");
    if (!(await deleteReport(accountKey, id, storageProblem))) {
      showToast("Could not remove it from the database. Please try again.", "error");
      return;
    }
    // Otherwise a reload would restore it from the last-opened report.
    localStorage.removeItem("ceevee_state");
    setHistory((previous) => previous.filter((item) => reportId(item) !== id));
  }

  if (checking) {
    return (
      <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center" }}>
        <div className="bg-mesh" />
        <div className="spinner-lg spinner" />
      </div>
    );
  }

  const report = data?.report;
  const personalityProfile = report?.personalityProfile;
  const hasScraperData = typeof window !== "undefined" && restoredFor !== null && readAccountScoped("scraper_payload", accountKey) !== null;

  // ── Report Section Tabs ────────────────────────────────────────────────────

  const SECTIONS = [
    { label: "Overview", id: "overview" },
    { label: "Content", id: "content" },
    { label: "Career", id: "career" },
    { label: "Professional", id: "professional" },
    { label: "Personality", id: "personality" },
    { label: "Messages", id: "messages" },
    { label: "References", id: "references" },
  ];

  return (
    <div className="relative min-h-screen" style={{ background: "#fcf8fb" }}>
      <div className="bg-mesh" />

      {/* ── Toast ── */}
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-50 animate-fade-in flex items-center gap-3 px-5 py-3 rounded-xl border text-sm font-semibold shadow-2xl"
          style={{
            background: toast.type === "success" ? "rgba(102, 120, 184, 0.1)" : "rgba(196, 72, 106, 0.1)",
            color: toast.type === "success" ? "#6678b8" : "#c4486a",
            borderColor: toast.type === "success" ? "rgba(102, 120, 184, 0.2)" : "rgba(196, 72, 106, 0.2)",
            backdropFilter: "blur(12px)",
          }}
        >
          {toast.message}
        </div>
      )}

      {/* ── Header ── */}
      <header
        className="sticky top-0 z-50 border-b"
        style={{
          background: "rgba(252, 248, 251, 0.85)",
          backdropFilter: "blur(16px)",
          borderColor: "rgba(58, 45, 77, 0.06)",
        }}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-y-3 px-4 sm:px-6 pr-16 sm:pr-20 py-3.5">
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex items-center justify-center rounded-lg shadow-lg" style={{ width: 32, height: 32, background: "linear-gradient(135deg, #7656a8, #9a74c0)" }}>
              <Search size={16} stroke="white" />
            </div>
            <div>
              <p className="text-sm font-bold" style={{ color: "#3a2d4d", lineHeight: 1.2 }}>Ceevee</p>
              <p className="text-[11px]" style={{ color: "#8d80a0" }}>Prospect Research Bot</p>
            </div>
            
            <BotSwitcher currentBotId="ceevee" />
          </div>

          <div className="flex items-center gap-3">
            {data && (
              <button
                onClick={handleReset}
                className="text-sm px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 font-medium transition-all border border-white/10 cursor-pointer"
              >
                <RotateCcw size={14} className="mr-2 inline" />
                New Research
              </button>
            )}

            {/* Session pill */}
            <SessionPill />
          </div>
        </div>
      </header>

      {/* ── Main ── */}
      <main className="relative z-10 mx-auto max-w-6xl px-6 py-10">
        {loading ? (
          <LoadingOverlay step={loadingStep} elapsedSec={elapsedSec} liveDetail={liveDetail} livePct={livePct} onCancel={handleCancelAnalyze} />
        ) : !data ? (
          /* ── Input View ── */
          <div className="max-w-2xl mx-auto mt-8 animate-fade-in">
            <div className="text-center mb-10">
              <p
                className="text-[11px] font-bold uppercase tracking-widest mb-3"
                style={{ color: "#9a74c0" }}
              >
                AI-Powered Prospect Intelligence
              </p>
              <h1
                className="text-4xl font-extrabold tracking-tight leading-tight mb-4"
                style={{ color: "#3a2d4d" }}
              >
                Know your prospect{" "}
                <span className="bg-clip-text text-transparent bg-gradient-to-r from-cyan-400 to-blue-500">
                  before you message.
                </span>
              </h1>
              <p className="text-[15px] leading-relaxed mx-auto max-w-lg" style={{ color: "#6c5e80" }}>
                Paste a LinkedIn profile URL. Ceevee will scrape their profile and posts, then use AI to generate a
                comprehensive research dossier with personalized conversation starters.
              </p>
            </div>

            <form
              onSubmit={handleAnalyze}
              className="p-8 rounded-2xl border bg-black/40 backdrop-blur-xl border-white/10 shadow-2xl"
            >
              <div className="mb-5">
                <label htmlFor="ceevee-url" className="mb-2 block text-sm font-medium text-gray-200">
                  LinkedIn Profile URL
                </label>
                <input
                  id="ceevee-url"
                  type="url"
                  className={`premium-input ${fieldErrors.profileUrl ? "border-red-500/60 focus:border-red-500 bg-red-500/5" : ""}`}
                  placeholder="https://linkedin.com/in/username"
                  value={profileUrl}
                  onChange={(e) => {
                    setProfileUrl(e.target.value);
                    setFieldErrors({});
                  }}
                  required
                  autoFocus
                />
                {fieldErrors.profileUrl && (
                  <p className="text-red-400 text-xs mt-1.5 font-medium flex items-center gap-1">
                    <AlertCircle size={12} className="shrink-0" />
                    {fieldErrors.profileUrl}
                  </p>
                )}
              </div>

              <div className="mb-6">
                <label htmlFor="ceevee-limit" className="mb-2 block text-sm font-medium text-gray-200">
                  Posts to analyze
                </label>
                <div className="flex items-center gap-4">
                  <input
                    id="ceevee-limit"
                    type="range"
                    min={2}
                    max={30}
                    value={postsLimit}
                    onChange={(e) => setPostsLimit(Number(e.target.value))}
                    className="flex-1"
                    style={{
                      accentColor: "#8766b8",
                      height: 4,
                    }}
                  />
                  <span className="text-sm font-mono font-bold text-white min-w-[40px] text-right">{postsLimit}</span>
                </div>
                <p className="mt-1.5 text-xs" style={{ color: "#82749a" }}>
                  More posts = deeper analysis, but takes longer
                </p>
              </div>

              <button
                type="submit"
                disabled={loading || !profileUrl.trim()}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-bold text-[15px] transition-all cursor-pointer disabled:opacity-50"
                style={{
                  background: "linear-gradient(135deg, #8766b8, #6660ab)",
                  color: "white",
                  boxShadow: "0 4px 14px 0 rgba(135, 102, 184, 0.39)",
                }}
              >
                  <Search size={18} />
                Research This Prospect
              </button>

              {error && <p className="text-red-400 text-sm mt-4">{error}</p>}
            </form>

            {/* Divider: OR use scraped data */}
            {hasScraperData && (
              <div className="mt-8">
                <div className="flex items-center gap-4 mb-6">
                  <div className="flex-1 h-px bg-white/10" />
                  <span className="text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Or use scraped data
                  </span>
                  <div className="flex-1 h-px bg-white/10" />
                </div>
                <button
                  onClick={handleAnalyzeFromScraper}
                  className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-bold text-[15px] transition-all cursor-pointer border"
                  style={{
                    background: "rgba(58, 45, 77, 0.03)",
                    borderColor: "rgba(58, 45, 77, 0.1)",
                    color: "#3a2d4d",
                  }}
                >
                  <FileText size={16} />
                  Analyze Previously Scraped Profile
                </button>
              </div>
            )}

            {/* Past reports */}
            {history.length > 0 && (
              <div id="ceevee-history" className="mt-10">
                <h2 className="text-sm font-bold text-white mb-1">Previous research ({history.length})</h2>
                <p className="text-xs mb-4" style={{ color: "#82749a" }}>
                  {!storageProblem
                    ? "Saved in your database. Click a profile to open its report."
                    : storageProblem === "table-missing"
                      ? "Saved in this browser only for now. Run the ceevee_reports SQL in Supabase once, then reload this page."
                      : "The database could not be reached, so only reports saved in this browser are listed."}
                </p>
                <ul className="space-y-2">
                  {history.map((item) => {
                    const id = reportId(item);
                    return (
                      <li key={id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/30">
                        <button
                          type="button"
                          onClick={() => handleOpenReport(item)}
                          className="flex-1 min-w-0 text-left px-4 py-3 rounded-xl hover:bg-white/5 transition-all cursor-pointer"
                        >
                          <span className="block text-sm font-semibold text-white truncate">
                            {formatDisplayName(item.profile.name)}
                          </span>
                          {item.profile.headline && (
                            <span className="block text-xs text-gray-400 truncate">{item.profile.headline}</span>
                          )}
                          <span className="block text-[11px] mt-1" style={{ color: "#82749a" }}>
                            {new Date(item.meta.generatedAt).toLocaleString()} · {item.meta.postsAnalyzed} posts analyzed
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveReport(id)}
                          aria-label={`Remove research for ${item.profile.name}`}
                          className="shrink-0 mr-3 text-xs px-3 py-1.5 rounded-lg border border-white/10 cursor-pointer"
                          style={{ color: confirmRemove === id ? "#c4486a" : "#6c5e80" }}
                        >
                          {confirmRemove === id ? "Confirm?" : "Remove"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        ) : (
          /* ── Report View ── */
          <div className="animate-fade-in">
            {/* Report Header */}
            <div className="mb-8 p-6 rounded-2xl border border-white/10 bg-black/30 backdrop-blur-xl">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-4 flex-1 min-w-0">
                  {/* Avatar: initials */}
                  <div
                    className="flex items-center justify-center rounded-xl text-lg font-bold text-white shrink-0"
                    style={{
                      width: 64,
                      height: 64,
                      background: "linear-gradient(135deg, #8766b8, #6660ab)",
                      boxShadow: "0 4px 16px rgba(135, 102, 184, 0.3)",
                    }}
                  >
                    {formatDisplayName(data.profile.name)
                      .split(" ")
                      .map((n: string) => n[0])
                      .join("")
                      .slice(0, 2)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-2xl font-bold text-white">{formatDisplayName(data.profile.name)}</h2>
                      {data.profile.open_to_work && (
                        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-green-500/15 text-green-400 border border-green-500/25">
                          Open to Work
                        </span>
                      )}
                    </div>
                    {data.profile.headline && (
                      <p className="text-sm text-gray-300 mt-1 leading-relaxed italic border-l-2 border-blue-500/30 pl-3 py-0.5">
                        {data.profile.headline}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-3">
                      {data.profile.location && (
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white/5 text-gray-400 border border-white/10">
                          {data.profile.location}
                        </span>
                      )}
                      {report?.profileAnalysis?.roleLevel && (
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                          {report.profileAnalysis.roleLevel}
                        </span>
                      )}
                      {report?.profileAnalysis?.industryFocus?.map((ind) => (
                        <span
                          key={ind}
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-400 border border-purple-500/20"
                        >
                          {ind}
                        </span>
                      ))}
                      {data.profile.skills && data.profile.skills.length > 0 && (
                        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                          {data.profile.skills.length} skills
                        </span>
                      )}
                    </div>
                    {/* About snippet */}
                    {data.profile.about && (
                      <p className="text-sm text-gray-400 mt-3 leading-relaxed line-clamp-3 max-w-2xl">{data.profile.about}</p>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[11px] text-gray-500 mb-1">Posts analyzed</p>
                  <p className="text-2xl font-bold text-white">{data?.meta?.postsAnalyzed || 0}</p>
                  <a
                    href={data.profile.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-blue-400 hover:underline mt-2 inline-block"
                  >
                    View Profile
                  </a>
                </div>
              </div>
            </div>

            {/* Section Tabs */}
            <div className="flex gap-1 mb-8 p-1 rounded-xl bg-white/[0.03] border border-white/5 overflow-x-auto">
              {SECTIONS.map((s, i) => (
                <button
                  key={s.id}
                  onClick={() => setActiveSection(i)}
                  className="px-4 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer whitespace-nowrap"
                  style={{
                    background: activeSection === i ? "rgba(135, 102, 184, 0.12)" : "transparent",
                    color: activeSection === i ? "#8766b8" : "#82749a",
                    border: activeSection === i ? "1px solid rgba(135, 102, 184, 0.2)" : "1px solid transparent",
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* ── Section: Overview ── */}
            {activeSection === 0 && (
              <div className="space-y-6 animate-fade-in">
                {/* About (raw from profile) */}
                {data?.profile?.about && (
                  <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-3">About</p>
                    <p className="text-sm text-gray-300 leading-relaxed whitespace-pre-wrap">{data.profile.about}</p>
                  </div>
                )}

                {/* AI Executive Summary */}
                {report && (
                <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                  <SectionHeader
                    icon={
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="16" y1="13" x2="8" y2="13" />
                        <line x1="16" y1="17" x2="8" y2="17" />
                      </svg>
                    }
                    title="Executive Summary"
                    subtitle="High-level briefing on this prospect"
                  />
                  <p className="text-[15px] leading-relaxed text-gray-300">{report.executiveSummary}</p>
                </div>
                )}

                {/* Profile Analysis Grid */}
                {report && (
                <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-2">Areas of Expertise</p>
                    <div className="flex flex-wrap gap-2">
                      {report.profileAnalysis.areasOfExpertise.map((area) => (
                        <span
                          key={area}
                          className="text-xs font-medium px-2.5 py-1 rounded-lg bg-cyan-500/8 text-cyan-400 border border-cyan-500/15"
                        >
                          {area}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-2">Company Stage</p>
                    <p className="text-sm text-gray-300">{report.profileAnalysis.estimatedCompanyStage}</p>
                  </div>
                </div>

                {/* Current Focus */}
                <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-2">Current Focus</p>
                  <p className="text-sm text-gray-300 leading-relaxed">{report.professionalInsights.currentFocus}</p>
                </div>

                {/* Achievements + Challenges */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {report.professionalInsights.achievementsMentioned.length > 0 && (
                    <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-green-400/60 mb-3">
                        Achievements Mentioned
                      </p>
                      <ul className="space-y-2">
                        {report.professionalInsights.achievementsMentioned.map((a, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm text-gray-300">
                            <span className="text-green-400 shrink-0 mt-1">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            </span>
                            {a}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {report.professionalInsights.challengesMentioned.length > 0 && (
                    <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/60 mb-3">
                        Challenges Identified
                      </p>
                      <ul className="space-y-2">
                        {report.professionalInsights.challengesMentioned.map((c, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm text-gray-300">
                            <span className="text-amber-400 shrink-0 mt-1">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <circle cx="12" cy="12" r="10" />
                                <line x1="12" y1="8" x2="12" y2="12" />
                                <line x1="12" y1="16" x2="12.01" y2="16" />
                              </svg>
                            </span>
                            {c}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                </>
                )}
              </div>
            )}

            {/* ── Section: Content Analysis ── */}
            {activeSection === 1 && report && (
              <div className="space-y-6 animate-fade-in">
                {/* Content Style */}
                <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                  <SectionHeader
                    icon={
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                      </svg>
                    }
                    title="Content Strategy"
                    subtitle="How they create and share content"
                  />
                  <div className="space-y-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Writing Style</p>
                      <p className="text-sm text-gray-300 leading-relaxed">{report.contentAnalysis.contentStyle}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Posting Patterns</p>
                      <p className="text-sm text-gray-300 leading-relaxed">{report.contentAnalysis.postingPatterns}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Top Performing Content</p>
                      <p className="text-sm text-gray-300 leading-relaxed">{report.contentAnalysis.topPerformingContent}</p>
                    </div>
                  </div>
                </div>

                {/* Primary Topics */}
                <div className="space-y-4">
                  <h3 className="text-[15px] font-bold text-white">Topics They Post About</h3>
                  {report.contentAnalysis.primaryTopics.map((t, i) => (
                    <div
                      key={i}
                      className="p-5 rounded-xl border border-white/8 bg-white/[0.02] hover:bg-white/[0.04] transition-colors"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="text-sm font-semibold text-gray-200">{t.topic}</h4>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                          {t.frequency}
                        </span>
                      </div>
                      <p className="text-sm text-gray-400 leading-relaxed mb-3">{t.stance}</p>
                      <div className="p-3 rounded-lg bg-black/30 border-l-2 border-l-blue-500/50">
                        <p className="text-[11px] font-medium text-gray-500 uppercase tracking-wider mb-1">Evidence</p>
                        <p className="text-xs text-gray-300 italic leading-relaxed">"{t.evidence}"</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── Section: Career Trajectory ── */}
            {activeSection === 2 && (
              <div className="space-y-6 animate-fade-in">
                {/* AI Career Analysis */}
                {report && ("careerTrajectory" in report) && (
                  <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                    <SectionHeader
                      icon={
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                          <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
                        </svg>
                      }
                      title="Career Trajectory"
                      subtitle="AI analysis of work history and transitions"
                    />
                    <div className="space-y-4">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Current Focus</p>
                        <p className="text-sm text-gray-300 leading-relaxed">{(report as any).careerTrajectory.currentFocus}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Key Transitions</p>
                        <p className="text-sm text-gray-300 leading-relaxed">{(report as any).careerTrajectory.keyTransitions}</p>
                      </div>
                      {((report as any).careerTrajectory.educationBackground) && (
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Education Background</p>
                          <p className="text-sm text-gray-300 leading-relaxed">{(report as any).careerTrajectory.educationBackground}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Raw Experiences */}
                {data?.profile?.experiences && data.profile.experiences.length > 0 && (
                  <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-4">Work Experience</p>
                    <div className="space-y-4">
                      {data.profile.experiences.map((exp, i) => (
                        <div key={i} className="relative pl-4 border-l-2 border-blue-500/20">
                          <p className="text-sm font-semibold text-white">{exp.position_title || "Unknown Role"}</p>
                          <p className="text-xs text-blue-400 mt-0.5">{exp.institution_name || "Unknown Company"}</p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {[exp.from_date, exp.to_date].filter(Boolean).join(" – ")}
                            {exp.duration && <span className="ml-1">· {exp.duration}</span>}
                            {exp.location && <span className="ml-1">· {exp.location}</span>}
                          </p>
                          {exp.description && (
                            <p className="text-xs text-gray-400 mt-1.5 leading-relaxed line-clamp-3">{exp.description}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Raw Education */}
                {data?.profile?.educations && data.profile.educations.length > 0 && (
                  <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-4">Education</p>
                    <div className="space-y-4">
                      {data.profile.educations.map((edu, i) => (
                        <div key={i} className="relative pl-4 border-l-2 border-purple-500/20">
                          <p className="text-sm font-semibold text-white">{edu.institution_name || "Unknown Institution"}</p>
                          {edu.degree && <p className="text-xs text-purple-400 mt-0.5">{edu.degree}</p>}
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {[edu.from_date, edu.to_date].filter(Boolean).join(" – ")}
                          </p>
                          {edu.description && (
                            <p className="text-xs text-gray-400 mt-1.5 leading-relaxed line-clamp-2">{edu.description}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Notable Companies from AI */}
                {report && ((report as any).careerTrajectory?.notableCompanies?.length > 0) && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-blue-400/60 mb-3">
                      Notable Companies
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {((report as any).careerTrajectory.notableCompanies).map((c: string, i: number) => (
                        <span key={i} className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-blue-500/10 text-blue-300 border border-blue-500/20">
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Accomplishments / Certs */}
                {data?.profile?.accomplishments && data.profile.accomplishments.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-400/60 mb-3">
                      Certifications & Accomplishments
                    </p>
                    <ul className="space-y-3">
                      {data.profile.accomplishments.map((a, i) => (
                        <li key={i} className="flex items-start gap-3">
                          <span className="text-indigo-400 shrink-0 mt-0.5">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                          </span>
                          <div>
                            <p className="text-sm text-gray-300">{a.title}</p>
                            {(a.issuer || a.issued_date) && (
                              <p className="text-[11px] text-gray-500 mt-0.5">
                                {a.issuer && <span>{a.issuer}</span>}
                                {a.issuer && a.issued_date && <span> · </span>}
                                {a.issued_date && <span>{a.issued_date}</span>}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* ── Section: Professional Insights ── */}
            {activeSection === 3 && (
              <div className="space-y-6 animate-fade-in">
                {/* Skills */}
                {data?.profile?.skills && data.profile.skills.length > 0 && (
                  <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                    <SectionHeader
                      icon={
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                          <path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" />
                        </svg>
                      }
                      title="Skills"
                      subtitle={`${data.profile.skills.length} skills on their profile`}
                    />
                    <div className="flex flex-wrap gap-2">
                      {data.profile.skills.map((skill, i) => (
                        <span key={i} className="text-xs font-medium px-2.5 py-1 rounded-lg bg-cyan-500/8 text-cyan-300 border border-cyan-500/15">
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {report && (
                <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                  <SectionHeader
                    icon={
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                        <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                        <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                      </svg>
                    }
                    title="Professional Intelligence"
                    subtitle="Career insights and expertise indicators"
                  />

                  <div className="space-y-5">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Network and Influence</p>
                      <p className="text-sm text-gray-300 leading-relaxed">{report.professionalInsights.networkAndInfluence}</p>
                    </div>

                    {report.professionalInsights.toolsAndTechnologies.length > 0 && (
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-2">
                          Tools and Technologies
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {report.professionalInsights.toolsAndTechnologies.map((t) => (
                            <span
                              key={t}
                              className="text-xs font-medium px-2.5 py-1 rounded-lg bg-white/5 text-gray-300 border border-white/10"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                )}

                {/* Achievements Detail */}
                {report && report.professionalInsights.achievementsMentioned.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-green-400/60 mb-3">
                      Achievements and Milestones
                    </p>
                    <ul className="space-y-3">
                      {report.professionalInsights.achievementsMentioned.map((a, i) => (
                        <li key={i} className="flex items-start gap-3 text-sm text-gray-300 leading-relaxed">
                          <span className="text-green-400 shrink-0 mt-0.5">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          </span>
                          {a}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Challenges Detail */}
                {report && report.professionalInsights.challengesMentioned.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400/60 mb-3">
                      Challenges and Pain Points
                    </p>
                    <ul className="space-y-3">
                      {report.professionalInsights.challengesMentioned.map((c, i) => (
                        <li key={i} className="flex items-start gap-3 text-sm text-gray-300 leading-relaxed">
                          <span className="text-amber-400 shrink-0 mt-0.5">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="10" />
                              <line x1="12" y1="8" x2="12" y2="12" />
                              <line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                          </span>
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* ── Section: Personality Profile ── */}
            {activeSection === 4 && report && (
              <div className="space-y-6 animate-fade-in">
                <div className="p-6 rounded-2xl border border-white/10 bg-white/[0.02]">
                  <SectionHeader
                    icon={
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    }
                    title="Personality Profile"
                    subtitle="Communication style and behavioral patterns"
                  />

                  <div className="space-y-5">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">Communication Style</p>
                      <p className="text-sm text-gray-300 leading-relaxed">{personalityProfile?.communicationStyle}</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-blue-400/60 mb-3">Core Values</p>
                    <ul className="space-y-2">
                      {Array.isArray(personalityProfile?.values) && personalityProfile.values.map((v, i) => (
                        <li key={i} className="text-sm text-gray-300 flex items-start gap-2">
                          <span className="text-blue-400 shrink-0 mt-1">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                              <circle cx="12" cy="12" r="5" />
                            </svg>
                          </span>
                          {v}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-400/60 mb-3">Motivations</p>
                    <ul className="space-y-2">
                      {Array.isArray(personalityProfile?.motivations) && personalityProfile.motivations.map((m, i) => (
                        <li key={i} className="text-sm text-gray-300 flex items-start gap-2">
                          <span className="text-cyan-400 shrink-0 mt-1">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                            </svg>
                          </span>
                          {m}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-red-400/60 mb-3">Complaint</p>
                    <ul className="space-y-2">
                      {Array.isArray(personalityProfile?.petPeeves) && personalityProfile.petPeeves.map((p, i) => (
                        <li key={i} className="text-sm text-gray-300 flex items-start gap-2">
                          <span className="text-red-400 shrink-0 mt-1">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                              <line x1="18" y1="6" x2="6" y2="18" />
                              <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </span>
                          {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* ── Section: Conversation Starters ── */}
            {activeSection === 5 && report && (
              <div className="space-y-6 animate-fade-in">
                <SectionHeader
                  icon={
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                  }
                  title="Personalized Messages"
                  subtitle="Ready-to-send conversation starters, ranked by confidence"
                />

                {report.conversationStarters.map((cs, i) => (
                  <div
                    key={i}
                    className="p-6 rounded-2xl border border-white/10 bg-[#fbf6fc] shadow-xl hover:border-blue-500/20 transition-all"
                  >
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] font-bold text-gray-500">{String(i + 1).padStart(2, "0")}</span>
                        <h4 className="text-sm font-semibold text-gray-200">{cs.approach}</h4>
                      </div>
                      <ConfidenceBadge score={cs.confidence} />
                    </div>

                    <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 mb-4">
                      <p className="text-sm text-gray-200 leading-relaxed whitespace-pre-wrap">{cs.message}</p>
                    </div>

                    <div className="flex items-center justify-between">
                      <p className="text-[11px] text-gray-500 max-w-[65%] leading-relaxed">
                        <strong className="text-gray-400 font-medium">Why it works:</strong> {cs.rationale}
                      </p>
                      <CopyButton text={cs.message} label="Copy Message" />
                    </div>
                  </div>
                ))}

                {/* ── Cara CTA (next step: buyer understanding) ── */}
                <div className="ceevee-cta-card">
                  <div className="flex items-center gap-2 mb-2">
                    <div style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      width: 24, height: 24, borderRadius: 6,
                      background: "linear-gradient(135deg, #934066, #bc6288, #cd7f9f)",
                    }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" />
                      </svg>
                    </div>
                    <span className="text-sm font-bold" style={{ background: "linear-gradient(135deg, #934066, #bc6288, #cd7f9f)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Next Step: Cara Buyer Persona</span>
                  </div>
                  <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                    Build a buyer persona for this prospect and practice your pitch against an AI simulation before sending a real message.
                  </p>
                  <button
                    onClick={() => {
                      const url = data?.profile?.profileUrl;
                      router.push(url ? `/cara?tab=personas&profileUrl=${encodeURIComponent(url)}` : "/cara");
                    }}
                    className="group relative flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold text-white shadow-lg transition-all duration-300 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer overflow-hidden"
                    style={{ background: "linear-gradient(135deg, #934066, #bc6288, #cd7f9f)", boxShadow: "0 4px 20px rgba(188, 98, 136, 0.3)" }}
                  >
                    <div className="absolute inset-0 bg-white/20 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="z-10 relative">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" />
                    </svg>
                    <span className="z-10 relative">Build Persona &amp; Simulate Pitch with Cara</span>
                  </button>
                </div>
              </div>
            )}

            {/* ── Section: Key References ── */}

            {activeSection === 6 && (
              <div className="space-y-6 animate-fade-in">
                {report && (
                <SectionHeader
                  icon={
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8766b8" strokeWidth="2">
                      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                    </svg>
                  }
                  title="Quick Reference Guide"
                  subtitle="Key phrases to reference and topics to be aware of"
                />
                )}

                {/* Contact Info */}
                {data?.profile?.contacts && data.profile.contacts.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-blue-400/60 mb-3">
                      Contact Information
                    </p>
                    <ul className="space-y-2">
                      {data.profile.contacts.map((c, i) => (
                        <li key={i} className="flex items-center gap-3 text-sm">
                          <span className="text-[10px] font-bold uppercase text-gray-500 w-16 shrink-0">{c.type}</span>
                          {c.value.startsWith("http") ? (
                            <a href={c.value} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline truncate">
                              {c.value}
                            </a>
                          ) : (
                            <span className="text-gray-300">{c.value}</span>
                          )}
                          {c.label && <span className="text-[11px] text-gray-500">({c.label})</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Interests */}
                {data?.profile?.interests && data.profile.interests.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-purple-400/60 mb-3">
                      Interests & Follows
                    </p>
                    {(() => {
                      const byCategory: Record<string, RawInterest[]> = {};
                      for (const interest of data.profile.interests!) {
                        if (!byCategory[interest.category]) byCategory[interest.category] = [];
                        byCategory[interest.category].push(interest);
                      }
                      return Object.entries(byCategory).map(([cat, items]) => (
                        <div key={cat} className="mb-3 last:mb-0">
                          <p className="text-[10px] font-semibold uppercase text-gray-500 mb-2 capitalize">{cat}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {items.map((item, i) => (
                              <span key={i} className="text-xs px-2.5 py-1 rounded-lg bg-purple-500/8 text-purple-300 border border-purple-500/15">
                                {item.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}

                {/* Quotable Lines */}
                {report && report.keyReferences.quotableLines.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-400/60 mb-4">
                      Quotable Lines from Their Posts
                    </p>
                    <div className="space-y-3">
                      {report.keyReferences.quotableLines.map((q, i) => (
                        <div key={i} className="flex items-start gap-3">
                          <span className="text-cyan-400/40 text-xl font-serif leading-none shrink-0">"</span>
                          <p className="text-sm text-gray-300 italic leading-relaxed">{q}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Common Ground */}
                {report && report.keyReferences.commonGround.length > 0 && (
                  <div className="p-5 rounded-xl border border-white/8 bg-white/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-green-400/60 mb-3">
                      Potential Common Ground
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {report.keyReferences.commonGround.map((c, i) => (
                        <span
                          key={i}
                          className="text-xs font-medium px-3 py-1.5 rounded-lg bg-green-500/8 text-green-400 border border-green-500/15"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Topics to Avoid */}
                {report && report.keyReferences.topicsToAvoid.length > 0 && (
                  <div className="p-5 rounded-xl border border-red-500/10 bg-red-500/[0.02]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-red-400/60 mb-3">
                      Topics to Approach with Caution
                    </p>
                    <ul className="space-y-2">
                      {report.keyReferences.topicsToAvoid.map((t, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-gray-300">
                          <span className="text-red-400 shrink-0 mt-0.5">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                              <line x1="12" y1="9" x2="12" y2="13" />
                              <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                          </span>
                          {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
