"use client";

import { checkAuth } from "@/lib/authCheck";
import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Linkedin,
  Search,
  RefreshCw,
  UserCheck,
  Copy,
  ChevronLeft,
  MessageCircle,
  Lightbulb,
  FlaskConical,
  Users,
  Send,
  Brain,
  Shield,
  Target,
  TrendingUp,
  AlertTriangle,
  Sparkles,
  Plus,
  Trash2,
  Eye,
  X,
  Clock,
  Zap,
  MessageSquare,
  ShieldCheck,
  ShieldAlert,
  ShieldOff,
} from "lucide-react";
import { BotSwitcher } from "@/components/BotSwitcher";
import { SessionPill } from "@/components/SessionPill";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { normalizeProfileUrl } from "@/lib/linkedinUrls";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PersonaAnalysis {
  executiveSummary?: string;
  communicationStyle?: {
    sectionDescription?: string;
    linguisticPatterns?: string[];
    commentStyle?: string;
    shorthand?: string[];
    interactionModel?: string;
  };
  personalityProfile?: {
    sectionDescription?: string;
    tone?: string;
    values?: string[];
    motivations?: string[];
    petPeeves?: string[];
    personalityTraps?: string[];
    decisionMakingStyle?: string;
  };
  professionalInsights?: {
    sectionDescription?: string;
    currentRole?: string;
    currentFocus?: string;
    industryExpertise?: string[];
    areasOfExpertise?: string[];
    challenges?: string[];
    achievements?: string[];
    toolsAndTech?: string[];
    secretHooks?: string[];
  };
  buyerProfile?: {
    sectionDescription?: string;
    buyerType?: string;
    decisionFactors?: string[];
    likelyObjections?: string[];
    buyingTriggers?: string[];
    dealBreakers?: string[];
    warmthLevel?: number;
    trustBuilders?: string[];
  };
  salesApproach?: {
    sectionDescription?: string;
    bestApproach?: string;
    openingAngles?: string[];
    keyMessages?: string[];
    doThis?: string[];
    avoidThis?: string[];
    followUpStrategy?: string;
  };
}

interface Persona {
  id?: string;
  _id?: string;
  profileUrl: string;
  vanityName: string;
  name: string;
  headline: string;
  location: string;
  about?: string;
  analysis: PersonaAnalysis;
  postsAnalyzed?: number;
  scrapedAt: string;
  lastUpdated: string;
  lastSimulatedAt?: string;
}

interface SimMessage {
  role: "user" | "persona";
  content: string;
  timestamp: string;
}
interface SimSession {
  id?: string;
  _id?: string;
  sessionId: string;
  personaId: string;
  personaName: string;
  messages: SimMessage[];
  lastActivity: string;
  createdAt: string;
}

const CARA_GRADIENT = "linear-gradient(135deg, #bc6288, #a94f76, #934066)";
const CARA_COLOR = "#bc6288";
const PERSONA_GRADIENT = "linear-gradient(135deg, #8a72bf, #a08acb, #765fac)";

type TabId = "personas" | "staging" | "script-lab";

// Rows come straight from the DB (snake_case) — read both spellings.
function personaUrl(p: Persona): string {
  return (p as unknown as { profile_url?: string }).profile_url || p.profileUrl || "";
}

// Older personas were saved with LinkedIn's nav text ("0 notifications") as the headline.
function cleanHeadline(h?: string): string {
  return h && !/^\s*\d+\s+notifications?\s*$/i.test(h) ? h : "";
}

function isThinPersona(p: Persona): boolean {
  const a = p.analysis || {};
  const filled = [
    a.buyerProfile?.decisionFactors, a.buyerProfile?.likelyObjections,
    a.professionalInsights?.areasOfExpertise, a.professionalInsights?.challenges,
  ].filter((x) => Array.isArray(x) && x.length > 0).length;
  return !cleanHeadline(p.headline) || filled < 2;
}

function formatSessionTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export default function CaraPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><div className="bg-mesh" /><div className="spinner-lg spinner" /></div>}>
      <CaraInner />
    </Suspense>
  );
}

function CaraInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checking, setChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>(
    (searchParams.get("tab") as TabId) || "personas"
  );
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  // Sync activeTab with URL 'tab' param
  useEffect(() => {
    const tabParam = searchParams.get("tab") as TabId | null;
    if (tabParam && ["personas", "staging", "script-lab"].includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  const handleTabChange = useCallback((tabId: TabId) => {
    setActiveTab(tabId);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tabId);
    window.history.replaceState(null, "", `?${params.toString()}`);
  }, []);

  // Personas state
  const [personas, setPersonas] = useState<Persona[]>([]);
  // Why the list is empty when it is account-related ("account-unknown" | "migration-missing").
  const [personaScope, setPersonaScope] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPersona, setSelectedPersona] = useState<Persona | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add persona state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newProfileUrl, setNewProfileUrl] = useState("");
  const [postsLimit, setPostsLimit] = useState(10);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStep, setAnalyzeStep] = useState(0);
  // Shown inside the Add Persona form; a toast alone is easy to miss behind it.
  const [analyzeError, setAnalyzeError] = useState("");

  // Hand-off from Ceevee: /cara?profileUrl=... pre-fills the Add Persona form
  useEffect(() => {
    const incoming = searchParams.get("profileUrl");
    if (!incoming) return;
    setNewProfileUrl(incoming);
    setShowAddModal(true);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("profileUrl");
    window.history.replaceState(null, "", params.toString() ? `?${params.toString()}` : window.location.pathname);
  }, [searchParams]);

  // Staging / Simulation state
  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);
  const [simInput, setSimInput] = useState("");
  const [simSending, setSimSending] = useState(false);
  const [simSessionId, setSimSessionId] = useState<string | null>(null);
  const [simSessions, setSimSessions] = useState<SimSession[]>([]);
  const simPersonaRef = useRef("");
  const simTouchedRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback(
    (message: string, type: "success" | "error") => {
      setToast({ message, type });
      setTimeout(() => setToast(null), 4000);
    },
    [],
  );

  const [isAuthenticated, setIsAuthenticated] = useState(false);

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



  // ── Personas loading ──
  const loadPersonas = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/cara/personas");
      const data = await res.json();
      if (data.success) {
        setPersonas(data.personas || []);
        setPersonaScope(typeof data.scope === "string" ? data.scope : null);
      }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!checking) loadPersonas();
  }, [checking, loadPersonas]);

  // ── Analyze new profile ──
  const ANALYZE_STEPS = [
    "Connecting to LinkedIn...",
    "Scraping profile data...",
    "Scraping posts...",
    "Analyzing personality...",
    "Building buyer profile...",
    "Generating simulation guidelines...",
    "Saving persona to database...",
  ];

  const [reanalyzingId, setReanalyzingId] = useState<string | null>(null);

  async function analyzeProfile(opts?: { url?: string; force?: boolean }) {
    const raw = (opts?.url ?? newProfileUrl).trim();
    const normalized = normalizeProfileUrl(raw);
    if ("error" in normalized) {
      showToast(`${normalized.error}. Example: https://www.linkedin.com/in/username`, "error");
      return;
    }
    if (opts?.force) {
      setShowAddModal(true);
      setNewProfileUrl(normalized.url);
    }
    setAnalyzing(true);
    setAnalyzeStep(0);
    setAnalyzeError("");
    const fail = (message: string) => {
      setAnalyzeError(message);
      showToast(message, "error");
    };
    const stepMessages = [
      "Connecting to LinkedIn...",
      "Scraping profile data...",
      "Analyzing posts...",
      "Generating psychology profile...",
      "Saving persona...",
    ];

    try {
      const response = await fetch("/api/cara/analyze?stream=true", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileUrl: normalized.url, postsLimit, force: Boolean(opts?.force) }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Analysis failed (${response.status})`);
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("Stream not supported by browser");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const chunk = JSON.parse(line.slice(6));
              if (chunk.stage === "heartbeat") continue;
              
              if (chunk.stage === "scrape") setAnalyzeStep(1);
              else if (chunk.stage === "analyze") setAnalyzeStep(3);
              else if (chunk.stage === "save") setAnalyzeStep(5);
              
              if (chunk.stage === "done") {
                if (chunk.data?.isExisting) {
                  showToast(`${chunk.data?.persona?.name || "This profile"} already has a persona — opened it. Use "Re-analyze" to refresh it.`, "success");
                } else {
                  showToast(`Persona ${opts?.force ? "updated" : "created"} for ${chunk.data?.persona?.name || "prospect"}!`, "success");
                }
                setShowAddModal(false);
                setNewProfileUrl("");
                loadPersonas();
                if (chunk.data?.persona) {
                  setSelectedPersona(chunk.data.persona);
                  setShowDetail(true);
                }
                return;
              }

              if (chunk.stage === "error") {
                fail(chunk.message || "Analysis error");
                setAnalyzing(false);
                return;
              }
            } catch (e) {
              if (!(e instanceof SyntaxError)) throw e;
            }
          }
        }
      }
      // Every successful or failed run returns above; getting here means the connection dropped.
      fail("The connection ended before the persona was ready. Please try again.");
    } catch (err: any) {
      fail(err.message || "Network error during analysis");
    } finally {
      setAnalyzing(false);
      setReanalyzingId(null);
    }
  }

  // ── Delete persona ──
  async function deletePersona(id: string) {
    try {
      const res = await fetch(`/api/cara/personas?id=${id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (data.success) {
        showToast("Persona deleted", "success");
        loadPersonas();
        setShowDetail(false);
        setSelectedPersona(null);
      }
    } catch {
      showToast("Failed to delete", "error");
    }
  }

  // ── Staging simulation ──
  function startSimulation(persona: Persona | null) {
    setSelectedPersona(persona);
    simPersonaRef.current = persona?.id || persona?._id || "";
    simTouchedRef.current = false;
    setSimMessages([]);
    setSimSessions([]); // Clear previous persona's sessions immediately
    setSimInput("");
    setSimSending(false);

    if (persona) {
      setSimSessionId(
        `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      );
      handleTabChange("staging");
      const personaId = persona.id || persona._id || "";
      simPersonaRef.current = personaId;
      void loadSimSessions(personaId).then((sessions) => {
        const latest = sessions[0];
        // Show the last conversation, unless a new one was already started.
        if (!latest || simPersonaRef.current !== personaId || simTouchedRef.current) return;
        loadSession(latest);
      });
    } else {
      setSimSessionId(null);
    }
  }

  async function loadSimSessions(personaId: string): Promise<SimSession[]> {
    if (!personaId) return [];
    try {
      const res = await fetch(`/api/cara/simulate?personaId=${personaId}`);
      const data = await res.json();
      if (data.success && simPersonaRef.current === personaId) {
        setSimSessions(data.sessions || []);
        return data.sessions || [];
      }
    } catch {
      /* silent */
    }
    return [];
  }

  function loadSession(session: SimSession) {
    if (!session || !session.messages) return;
    // Set messages and update session ID to resume
    setSimMessages(session.messages);
    setSimSessionId(session.sessionId);
    // Smooth scroll to bottom after state update
    setTimeout(
      () => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }),
      100,
    );
  }

  async function sendSimMessage() {
    if (!simInput.trim() || !selectedPersona || simSending) return;
    simTouchedRef.current = true;
    const userMsg: SimMessage = {
      role: "user",
      content: simInput,
      timestamp: new Date().toISOString(),
    };
    const previous = simMessages;
    const newMessages = [...simMessages, userMsg];
    setSimMessages(newMessages);
    setSimInput("");
    setSimSending(true);
    setTimeout(
      () => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }),
      100,
    );
    try {
      const res = await fetch("/api/cara/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaId: selectedPersona.id || selectedPersona._id,
          message: userMsg.content,
          sessionId: simSessionId,
          conversationHistory: previous.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });
      const data = await res.json().catch(() => ({ error: `Server error (${res.status})` }));
      if (data.success) {
        if (data.sessionId) setSimSessionId(data.sessionId);
        const personaMsg: SimMessage = {
          role: "persona",
          content: data.response,
          timestamp: data.timestamp,
        };
        setSimMessages((prev) => [...prev, personaMsg]);
        // Refresh session list so the current session appears in history
        if (selectedPersona) loadSimSessions(selectedPersona.id || selectedPersona._id || "");
        setTimeout(
          () => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }),
          100,
        );
      } else {
        setSimMessages(previous);
        setSimInput(userMsg.content);
        showToast(data.error || "Simulation failed", "error");
      }
    } catch {
      setSimMessages(previous);
      setSimInput(userMsg.content);
      showToast("Network error — message not sent, please try again", "error");
    } finally {
      setSimSending(false);
    }
  }

  const copy = (t: string) => {
    navigator.clipboard.writeText(t);
    showToast("Copied!", "success");
  };
  const filteredPersonas = personas.filter((p) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      (p.headline && p.headline.toLowerCase().includes(q))
    );
  });

  if (checking) return null;

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "personas", label: "Personas", icon: <Users size={15} /> },
    {
      id: "staging",
      label: "Staging Environment",
      icon: <MessageCircle size={15} />,
    },
    { id: "script-lab", label: "Script Lab", icon: <FlaskConical size={15} /> },
  ];

  return (
    <div className="relative min-h-screen" style={{ background: "#fcf8fb" }}>
      <div className="bg-mesh" />

      {/* Toast */}
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[100] animate-fade-in flex items-center gap-3 px-5 py-3 rounded-xl border text-sm font-semibold shadow-2xl"
          style={{
            background:
              toast.type === "success"
                ? "rgba(102, 120, 184, 0.1)"
                : "rgba(196, 72, 106, 0.1)",
            color: toast.type === "success" ? "#6678b8" : "#c4486a",
            borderColor:
              toast.type === "success"
                ? "rgba(102, 120, 184, 0.2)"
                : "rgba(196, 72, 106, 0.2)",
            backdropFilter: "blur(12px)",
          }}
        >
          {toast.message}
        </div>
      )}

      {/* Header */}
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
            <button
              onClick={() => router.push("/scraper")}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border active:scale-95 shadow-sm whitespace-nowrap"
              style={{
                background: "rgba(10, 102, 194, 0.08)",
                borderColor: "rgba(10, 102, 194, 0.25)",
                color: "#0A66C2",
              }}
            >
              <Linkedin size={13} strokeWidth={3} />
              <span>Scraper</span>
            </button>

            <div className="flex items-center gap-2.5">
              <div
                className="flex items-center justify-center rounded-lg shadow-lg"
                style={{ width: 32, height: 32, background: CARA_GRADIENT }}
              >
                <UserCheck size={16} stroke="white" />
              </div>
              <div>
                <p
                  className="text-sm font-bold"
                  style={{ color: "#3a2d4d", lineHeight: 1.2 }}
                >
                  Cara
                </p>
                <p className="text-[11px]" style={{ color: "#8d80a0" }}>
                  Avatar Simulator
                </p>
              </div>
            </div>
            <BotSwitcher currentBotId="cara" />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-2 text-sm px-4 py-2.5 rounded-xl font-bold transition-all cursor-pointer active:scale-95 whitespace-nowrap"
              style={{
                background: CARA_GRADIENT,
                color: "white",
                boxShadow: "0 2px 10px rgba(188, 98, 136, 0.3)",
              }}
            >
              <Plus size={14} />
              <span>Add Persona</span>
            </button>
            <button
              onClick={loadPersonas}
              disabled={loading}
              className="flex items-center gap-2 text-sm px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 font-medium transition-all border border-white/10 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>

            {/* Session pill */}
            <SessionPill />
          </div>
        </div>
      </header>

      {/* Tab Bar */}
      <div className="relative z-10 mx-auto max-w-7xl px-6 pt-6">
        <div
          className="flex items-center gap-1 p-1 rounded-xl w-fit max-w-full overflow-x-auto shadow-sm"
          style={{
            background: "rgba(58, 45, 77, 0.03)",
            border: "1px solid rgba(58, 45, 77, 0.06)",
            msOverflowStyle: 'none',
            scrollbarWidth: 'none',
          }}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className="flex items-center gap-2.5 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 group active:scale-95 hover:bg-white/[0.04]"
              style={{
                background:
                  activeTab === tab.id ? "rgba(188, 98, 136, 0.12)" : "transparent",
                color:
                  activeTab === tab.id ? CARA_COLOR : "rgba(58, 45, 77, 0.72)",
                border:
                  activeTab === tab.id
                    ? "1px solid rgba(188, 98, 136, 0.2)"
                    : "1px solid transparent",
              }}
            >
              <span className={`transition-colors ${activeTab === tab.id ? "text-[#bc6288]" : "text-gray-500 group-hover:text-gray-300"}`}>
                {tab.icon}
              </span>
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <main className="relative z-10 mx-auto max-w-7xl px-6 py-6">
        {/* ═══ PERSONAS TAB ═══ */}
        {activeTab === "personas" && !showDetail && (
          <div className="animate-fade-in">
            <div className="mb-8">
              <h1 className="text-2xl font-extrabold tracking-tight text-white mb-2">
                Client Avatar{" "}
                <span
                  className="bg-clip-text text-transparent"
                  style={{ backgroundImage: CARA_GRADIENT }}
                >
                  Database
                </span>
              </h1>
              <p className="text-sm mt-1" style={{ color: "#82749a" }}>
                Analyze LinkedIn profiles independently. Each persona is saved
                for simulation practice.
              </p>
            </div>
            <input
              type="text"
              placeholder="Search personas..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full sm:max-w-md rounded-xl px-4 py-3 text-sm outline-none mb-6 border transition-all focus:border-[#bc6288]"
              style={{
                background: "rgba(255, 255, 255, 0.85)",
                borderColor: "rgba(58, 45, 77, 0.1)",
                color: "#3a2d4d",
              }}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredPersonas.map((p) => (
                <div
                  key={p.id || p._id || ""}
                  className="p-5 rounded-2xl border transition-all hover:-translate-y-1"
                  style={{
                    background: "rgba(255, 255, 255, 0.75)",
                    borderColor: "rgba(58, 45, 77, 0.06)",
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.borderColor = "rgba(188, 98, 136, 0.3)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.borderColor =
                      "rgba(58, 45, 77, 0.06)")
                  }
                >
                  <div className="flex flex-col gap-4">
                    {/* Top Row: Avatar + Name + Delete */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-4 min-w-0">
                        <div
                          className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center font-bold text-white shadow-xl text-lg"
                          style={{
                            background: PERSONA_GRADIENT,
                            border: "1px solid rgba(58, 45, 77, 0.1)",
                          }}
                        >
                          {p.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-extrabold text-white text-base truncate">
                            {p.name}
                          </h3>
                          <p className="text-xs text-gray-500 line-clamp-1 mt-0.5">
                            {cleanHeadline(p.headline)}
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => setConfirmDeleteId(p.id || p._id || null)}
                        className="p-2 rounded-lg text-gray-600 hover:text-red-400 hover:bg-red-400/10 transition-all shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {/* Stats Row: Badges */}
                    <div className="flex flex-wrap items-center gap-2">
                      {p.analysis?.buyerProfile?.buyerType && (
                        <BuyerTypeBadge
                          type={p.analysis.buyerProfile.buyerType}
                        />
                      )}
                      {p.analysis?.buyerProfile?.warmthLevel !== undefined && (
                        <WarmthBadge
                          level={p.analysis.buyerProfile.warmthLevel}
                        />
                      )}
                    </div>
                  </div>

                  <div className="mt-4 pt-4 border-t border-white/5">
                    {p.analysis?.executiveSummary && (
                      <p className="text-xs text-gray-400 mb-4 line-clamp-3 leading-relaxed">
                        {p.analysis.executiveSummary}
                      </p>
                    )}
                  {p.analysis?.professionalInsights?.areasOfExpertise && (
                    <div className="flex flex-wrap gap-1 mb-3">
                      {p.analysis.professionalInsights.areasOfExpertise
                        .slice(0, 3)
                        .map((e, i) => (
                          <span
                            key={i}
                            className="px-2 py-0.5 rounded-md text-[10px] font-semibold"
                            style={{
                              background: "rgba(188, 98, 136, 0.06)",
                              color: "#c4486a",
                              border: "1px solid rgba(188, 98, 136, 0.15)",
                            }}
                          >
                            {e}
                          </span>
                        ))}
                    </div>
                  )}
                </div>

                <div className="flex gap-2.5 mt-auto pt-2">
                    <button
                      onClick={() => {
                        setSelectedPersona(p);
                        setShowDetail(true);
                      }}
                      className="flex-1 py-2.5 rounded-xl text-xs cursor-pointer font-bold border transition-all flex items-center justify-center gap-1.5"
                      style={{
                        background: "rgba(58, 45, 77, 0.03)",
                        borderColor: "rgba(58, 45, 77, 0.1)",
                        color: "#3a2d4d",
                      }}
                    >
                      <Eye size={14} />
                      View Profile
                    </button>
                    <button
                      onClick={() => startSimulation(p)}
                      className="flex-1 py-2.5 rounded-xl text-xs cursor-pointer font-bold text-white border border-[#bc6288] bg-[#bc6288] hover:bg-[#a94f76] transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-rose-950/20"
                    >
                      <MessageCircle size={14} />
                      Simulate
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {filteredPersonas.length === 0 && !loading && (
              <div className="text-center py-16">
                <div
                  className="w-20 h-20 rounded-2xl flex items-center justify-center mb-4 mx-auto"
                  style={{
                    background: "rgba(188, 98, 136, 0.06)",
                    border: "1px solid rgba(188, 98, 136, 0.12)",
                  }}
                >
                  <Users size={36} className="text-[#bc6288]" />
                </div>
                <p className="text-gray-300 text-base font-semibold mb-1">
                  {personaScope === "account-unknown" ? "Identifying your LinkedIn account…" : personaScope === "migration-missing" ? "Database update needed" : "No personas yet"}
                </p>
                <p className="text-gray-500 text-sm max-w-md mx-auto">
                  {personaScope === "account-unknown"
                    ? "Personas are private to each LinkedIn account. Open Cindy\u2019s inbox once (or reload the LinkedIn Session Manager extension) so the dashboard knows which account is connected."
                    : personaScope === "migration-missing"
                      ? "Per-account data needs a one-time database update (supabase/migrations/20261211000000_account_scope.sql)."
                      : <>Click &quot;Add Persona&quot; to analyze a LinkedIn profile and create your first client avatar. Personas are private to the connected LinkedIn account.</>}
                </p>
                </div>
              )}
            </div>
          )}

        {/* ═══ PERSONA DETAIL VIEW ═══ */}
        {activeTab === "personas" && showDetail && selectedPersona && (
          <PersonaDetailView
            persona={selectedPersona}
            onBack={() => setShowDetail(false)}
            onSimulate={() => startSimulation(selectedPersona)}
            onReanalyze={() => {
              setReanalyzingId(selectedPersona.id || selectedPersona._id || "");
              analyzeProfile({ url: personaUrl(selectedPersona), force: true });
            }}
            reanalyzing={analyzing && !!reanalyzingId}
            copy={copy}
          />
        )}

        {/* ═══ STAGING ENVIRONMENT TAB ═══ */}
        {activeTab === "staging" && (
          <StagingTab
            key={selectedPersona?.id || selectedPersona?._id || "empty"}
            personas={personas}
            selectedPersona={selectedPersona}
            simMessages={simMessages}
            simInput={simInput}
            simSending={simSending}
            simSessions={simSessions}
            activeSessionId={simSessionId}
            chatEndRef={chatEndRef}
            onSelectPersona={startSimulation}
            setSimInput={setSimInput}
            onSend={sendSimMessage}
            onLoadSession={loadSession}
            onNewSession={() => {
              simTouchedRef.current = true;
              setSimMessages([]);
              setSimSessionId(
                `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              );
            }}
          />
        )}

        {/* ═══ SCRIPT LAB TAB ═══ */}
        {activeTab === "script-lab" && (
          <ScriptLabTab personas={personas} copy={copy} showToast={showToast} />
        )}
      </main>

      {/* ═══ CONFIRM DELETE DIALOG ═══ */}
      <ConfirmDialog
        isOpen={!!confirmDeleteId}
        title="Delete Persona"
        message="Are you sure you want to delete this persona? This action cannot be undone and all simulation sessions for this persona will be lost."
        confirmLabel="Delete Persona"
        cancelLabel="Keep Persona"
        onConfirm={() => {
          if (confirmDeleteId) deletePersona(confirmDeleteId);
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
        variant="danger"
      />

      {/* ═══ ADD PERSONA MODAL ═══ */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(76, 58, 102, 0.34)", backdropFilter: "blur(8px)" }}
        >
          <div
            className="w-full max-w-lg p-8 rounded-2xl border animate-fade-in"
            style={{
              background: "#ffffff",
              borderColor: "rgba(58, 45, 77, 0.1)",
            }}
          >
            {!analyzing ? (
              <>
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center"
                      style={{
                        background: "rgba(188, 98, 136, 0.12)",
                        border: "1px solid rgba(188, 98, 136, 0.25)",
                      }}
                    >
                      <Brain size={20} className="text-[#bc6288]" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white">
                        Add New Persona
                      </h3>
                      <p className="text-xs text-gray-500">
                        Analyze a LinkedIn profile independently
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => { setShowAddModal(false); setAnalyzeError(""); }}
                    className="text-gray-500 hover:text-white transition-all cursor-pointer"
                  >
                    <X size={20} />
                  </button>
                </div>
                <div className="mb-4">
                  <label className="text-sm font-medium text-gray-300 mb-2 block">
                    LinkedIn Profile URL
                  </label>
                  <input
                    type="url"
                    value={newProfileUrl}
                    onChange={(e) => { setNewProfileUrl(e.target.value); setAnalyzeError(""); }}
                    placeholder="https://linkedin.com/in/username"
                    className="w-full rounded-xl px-4 py-3 text-sm outline-none border transition-all focus:border-[#bc6288]"
                    style={{
                      background: "rgba(58, 45, 77, 0.03)",
                      borderColor: "rgba(58, 45, 77, 0.1)",
                      color: "#3a2d4d",
                    }}
                    autoFocus
                  />
                </div>
                <div className="mb-6">
                  <label className="text-sm font-medium text-gray-300 mb-2 block">
                    Posts to analyze
                  </label>
                  <div className="flex items-center gap-4">
                    <input
                      type="range"
                      min={2}
                      max={30}
                      value={postsLimit}
                      onChange={(e) => setPostsLimit(Number(e.target.value))}
                      className="flex-1"
                      style={{ accentColor: CARA_COLOR }}
                    />
                    <span className="text-sm font-mono font-bold text-white min-w-[40px] text-right">
                      {postsLimit}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-600">
                    More posts = deeper analysis, but takes longer
                  </p>
                </div>
                {analyzeError && (
                  <p id="persona-error" role="alert" className="mb-4 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                    {analyzeError}
                  </p>
                )}
                <button
                  onClick={() => analyzeProfile()}
                  disabled={!newProfileUrl.trim()}
                  className="w-full py-3.5 rounded-xl font-bold flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
                  style={{
                    background: CARA_GRADIENT,
                    color: "white",
                    boxShadow: "0 4px 14px rgba(188, 98, 136, 0.25)",
                  }}
                >
                  <Search size={18} />
                  Analyze &amp; Create Persona
                </button>
              </>
            ) : (
              <div className="text-center py-4">
                <div
                  className="mx-auto mb-6 flex items-center justify-center rounded-2xl"
                  style={{
                    width: 64,
                    height: 64,
                    background: CARA_GRADIENT,
                    boxShadow: "0 0 40px rgba(188, 98, 136, 0.3)",
                    animation: "ceevee-pulse 2s ease-in-out infinite",
                  }}
                >
                  <Brain size={28} stroke="white" />
                </div>
                <h3 className="text-lg font-bold text-white mb-1">
                  Analyzing Profile
                </h3>
                <p className="text-sm text-gray-400 mb-6">
                  Building comprehensive persona...
                </p>
                <div className="space-y-2 mb-5 text-left">
                  {ANALYZE_STEPS.map((label, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-3 px-4 py-2 rounded-lg transition-all"
                      style={{
                        background:
                          i === analyzeStep
                            ? "rgba(188, 98, 136, 0.08)"
                            : "transparent",
                        opacity: i <= analyzeStep ? 1 : 0.3,
                      }}
                    >
                      <div className="w-5 h-5 flex items-center justify-center shrink-0">
                        {i < analyzeStep ? (
                          <Sparkles size={14} stroke="#6678b8" />
                        ) : i === analyzeStep ? (
                          <div
                            className="spinner"
                            style={{ width: 14, height: 14, borderWidth: 2 }}
                          />
                        ) : (
                          <div className="w-1.5 h-1.5 rounded-full bg-gray-600" />
                        )}
                      </div>
                      <span
                        className="text-sm flex-1"
                        style={{
                          color: i <= analyzeStep ? "#3a2d4d" : "#82749a",
                        }}
                      >
                        {label}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="h-1.5 rounded-full bg-white/5 overflow-hidden ring-1 ring-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                        width: `${Math.max(5, ((analyzeStep + 1) / ANALYZE_STEPS.length) * 100)}%`,
                        background: CARA_GRADIENT,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
}

function PersonaDetailView({
  persona,
  onBack,
  onSimulate,
  onReanalyze,
  reanalyzing,
  copy,
}: {
  persona: Persona;
  onBack: () => void;
  onSimulate: () => void;
  onReanalyze: () => void;
  reanalyzing: boolean;
  copy: (t: string) => void;
}) {
  const thin = isThinPersona(persona);
  const a = persona.analysis || {};
  const cs = a.communicationStyle;
  const pp = a.personalityProfile || {};
  const pi = a.professionalInsights || {};
  const bp = a.buyerProfile || {};
  const sa = a.salesApproach || {};

  return (
    <div className="animate-fade-in max-w-5xl mx-auto">
      <button
        onClick={onBack}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-white cursor-pointer transition-all mb-6"
      >
        <ChevronLeft size={16} />
        Back to personas
      </button>

      {/* Header Card */}
      <div
        className="p-6 rounded-2xl border mb-6"
        style={{
          background: "rgba(255, 255, 255, 0.75)",
          borderColor: "rgba(58, 45, 77, 0.08)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className="w-14 h-14 rounded-xl flex items-center justify-center font-bold text-xl text-white shadow-2xl"
              style={{
                background: PERSONA_GRADIENT,
                border: "1px solid rgba(58, 45, 77, 0.1)",
              }}
            >
              {persona.name.charAt(0)}
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">{persona.name}</h2>
              <p className="text-sm text-gray-400">{cleanHeadline(persona.headline)}</p>
              <p className="text-xs text-gray-600 mt-1">{persona.location}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {bp.buyerType && <BuyerTypeBadge type={bp.buyerType} size="lg" />}
            {bp.warmthLevel !== undefined && (
              <WarmthBadge level={bp.warmthLevel} size="lg" />
            )}
            <button
              type="button"
              onClick={onReanalyze}
              disabled={reanalyzing}
              title="Scrape the profile again and rebuild this persona"
              className="px-3 py-2 rounded-lg text-sm font-semibold cursor-pointer transition-all flex items-center gap-2 border border-white/10 bg-white/5 text-gray-300 hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw size={14} className={reanalyzing ? "animate-spin" : ""} />
              Re-analyze
            </button>
            <button
              type="button"
              onClick={onSimulate}
              className="px-4 py-2 rounded-lg text-sm font-bold cursor-pointer transition-all flex items-center gap-2"
              style={{ background: CARA_GRADIENT, color: "white" }}
            >
              <MessageCircle size={14} />
              Start Simulation
            </button>
          </div>
        </div>
        {thin && (
          <div
            className="mt-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-xs"
            style={{ background: "rgba(176, 118, 31, 0.08)", borderColor: "rgba(176, 118, 31, 0.25)", color: "#a86f1c" }}
          >
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              This persona was built from incomplete profile data, so some sections are empty.
              Click <b>Re-analyze</b> to scrape the profile again and rebuild it.
            </p>
          </div>
        )}
        {a.executiveSummary && (
          <p className="text-sm text-gray-300 mt-4 leading-relaxed">
            {a.executiveSummary}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Communication Style (Conditional) */}
        {cs && (typeof cs === 'string' || (cs.commentStyle || (cs.linguisticPatterns && cs.linguisticPatterns.length > 0))) && (
          <DetailSection
            icon={<MessageSquare size={16} className="text-[#bc6288]" />}
            title="Communication Style"
            description={typeof cs === 'object' ? cs.sectionDescription : "Analysis of interaction patterns and verbal shorthand."}
          >
            {typeof cs === 'string' ? (
              <DetailItem label="Summary" value={cs} />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 mb-4">
                  {cs.commentStyle && (
                    <DetailItem label="Interaction Style" value={cs.commentStyle} />
                  )}
                  {cs.interactionModel && (
                    <DetailItem label="Engagement Model" value={cs.interactionModel} />
                  )}
                </div>
                <TagList label="Linguistic Patterns" items={cs.linguisticPatterns} color="#bc6288" />
                <TagList label="Shorthand & Slang" items={cs.shorthand} color="#8d67b9" />
              </>
            )}
          </DetailSection>
        )}

        {/* Personality */}
        <DetailSection
          icon={<Brain size={16} className="text-[#bc6288]" />}
          title="Personality Profile"
          description={pp.sectionDescription}
        >
          <div className="grid grid-cols-2 gap-4 mb-4">
            {pp.tone && <DetailItem label="Tone" value={pp.tone} />}
            {pp.decisionMakingStyle && (
              <DetailItem
                label="Decision Making"
                value={pp.decisionMakingStyle}
              />
            )}
          </div>
          <TagList label="Core Values" items={pp.values} color="#bc6288" />
          <TagList label="Motivations" items={pp.motivations} color="#9c5f9f" />
          <TagList label="Pet Peeves" items={pp.petPeeves} color="#c4486a" />
          <TagList
            label="Personality Traps"
            items={pp.personalityTraps}
            color="#b0761f"
          />
        </DetailSection>

        {/* Buyer Profile */}
        <DetailSection
          icon={<Target size={16} className="text-[#bc6288]" />}
          title="Buyer Profile"
          description={bp.sectionDescription}
        >
          <TagList
            label="Decision Factors"
            items={bp.decisionFactors}
            color="#8766b8"
          />
          <TagList
            label="Likely Objections"
            items={bp.likelyObjections}
            color="#c4486a"
          />
          <TagList
            label="Buying Triggers"
            items={bp.buyingTriggers}
            color="#9c5f9f"
          />
          <TagList label="Deal Breakers" items={bp.dealBreakers} color="#bc6288" />
          <TagList label="Trust Evidence" items={bp.trustBuilders} color="#8d67b9" />
        </DetailSection>

        {/* Professional */}
        <DetailSection
          icon={<TrendingUp size={16} className="text-[#bc6288]" />}
          title="Professional Insights"
          description={pi.sectionDescription}
        >
          <div className="grid grid-cols-2 gap-4 mb-2">
            {pi.currentRole && (
              <DetailItem label="Current Role" value={pi.currentRole} />
            )}
            {pi.currentFocus && (
              <DetailItem label="Current Focus" value={pi.currentFocus} />
            )}
          </div>
          <TagList label="Key Challenges" items={pi.challenges} color="#c4486a" />
          <TagList
            label="Top Achievements"
            items={pi.achievements}
            color="#9c5f9f"
          />
          <TagList
            label="Expertise"
            items={pi.areasOfExpertise}
            color="#8766b8"
          />
          <TagList label="Secret Hooks" items={pi.secretHooks} color="#bc6288" />
        </DetailSection>

        {/* Sales Approach */}
        <DetailSection
          icon={<Zap size={16} className="text-[#bc6288]" />}
          title="Sales Approach"
          description={sa.sectionDescription}
        >
          {sa.bestApproach && (
            <DetailItem label="Golden Strategy" value={sa.bestApproach} />
          )}
          <TagList label="Do This" items={sa.doThis} color="#9c5f9f" />
          <TagList label="Avoid This" items={sa.avoidThis} color="#c4486a" />
          {sa.openingAngles && sa.openingAngles.length > 0 && (
            <div className="mt-3">
              <p className="text-[10px] font-bold text-gray-500 uppercase mb-2">
                Opening Angles
              </p>
              {sa.openingAngles.map((angle: string, i: number) => (
                <div key={i} className="flex items-start gap-2 mb-2 p-2 rounded-lg bg-white/5">
                  <span className="text-[#bc6288] font-bold text-xs">
                    {i + 1}.
                  </span>
                  <p className="text-xs text-gray-300 line-clamp-1">{angle}</p>
                </div>
              ))}
            </div>
          )}
        </DetailSection>
      </div>
    </div>
  );
}


function BuyerTypeBadge({
  type,
  size = "sm",
}: {
  type: string;
  size?: "sm" | "lg";
}) {
  const getBuyerTypeDetail = (t: string) => {
    const lower = t.toLowerCase();
    if (lower.includes("analytical"))
      return {
        label: "Analytical",
        desc: "Data-driven and methodical. Values ROI, technical specs, and detailed proof. Avoid fluff.",
        color: "#8766b8",
      };
    if (lower.includes("driver"))
      return {
        label: "Driver",
        desc: "Results-oriented and decisive. Wants direct summaries and bottom-line impact. Be brief.",
        color: "#bc6288",
      };
    if (lower.includes("amiable"))
      return {
        label: "Amiable",
        desc: "Relationship-focused and cautious. Values trust, peer reviews, and connection. Don't be pushy.",
        color: "#8d67b9",
      };
    if (lower.includes("expressive"))
      return {
        label: "Expressive",
        desc: "Vision-driven and creative. Cares about innovation, prestige, and big-picture ideas. Be energetic.",
        color: "#b0761f",
      };
    return {
      label: t.length > 20 ? t.substring(0, 17) + "..." : t,
      desc: t.length > 20 ? t : "A unique professional persona with specific buying preferences and decision factors.",
      color: "#6c5e80",
    };
  };

  const detail = getBuyerTypeDetail(type);

  return (
    <div className="group relative">
      <span
        className={`${size === "lg" ? "px-3 py-1.5 rounded-lg text-xs" : "px-2 py-0.5 rounded-md text-[10px]"} font-bold transition-all cursor-help border uppercase tracking-wider`}
        style={{
          background: `${detail.color}10`,
          color: detail.color,
          borderColor: `${detail.color}20`,
        }}
      >
        {detail.label}
      </span>

      {/* Tooltip Content */}
      <div
        className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 p-3 rounded-xl border shadow-2xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 text-left"
        style={{
          background: "#ffffff",
          borderColor: "rgba(58, 45, 77, 0.1)",
          backdropFilter: "blur(12px)",
        }}
      >
        <div className="flex items-center gap-2 mb-1.5">
          <Target size={14} style={{ color: detail.color }} />
          <span className="text-[11px] font-bold text-white uppercase tracking-wider">
            {detail.label} Buyer
          </span>
        </div>
        <p className="text-[10px] leading-relaxed text-gray-400">
          {detail.desc}
        </p>
        <div
          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 border-r border-b"
          style={{
            background: "#ffffff",
            borderColor: "rgba(58, 45, 77, 0.1)",
          }}
        />
      </div>
    </div>
  );
}

function WarmthBadge({
  level,
  size = "sm",
}: {
  level: number;
  size?: "sm" | "lg";
}) {
  const getWarmthDetail = (l: number) => {
    if (l > 7)
      return {
        label: "Highly Receptive",
        desc: "This person is open to networking and likely to engage with personalized outreach.",
        color: "#9c5f9f",
      };
    if (l > 4)
      return {
        label: "Selective",
        desc: "Professional and focused. Requires a clear, value-driven approach to secure interest.",
        color: "#b0761f",
      };
    return {
      label: "Protective",
      desc: "Highly protective of their time. Requires significant trust-building and social proof.",
      color: "#c4486a",
    };
  };

  const detail = getWarmthDetail(level);

  return (
    <div className="group relative">
      <span
        className={`${size === "lg" ? "px-3 py-1.5 rounded-lg text-xs" : "px-2 py-0.5 rounded-md text-[10px]"} font-bold transition-all cursor-help border whitespace-nowrap`}
        style={{
          background: `${detail.color}10`,
          color: detail.color,
          borderColor: `${detail.color}20`,
        }}
      >
        Warmth: {typeof level === 'number' ? level : parseInt(String(level)) || 5}/10
      </span>

      {/* Tooltip Content */}
      <div
        className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 p-3 rounded-xl border shadow-2xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50"
        style={{
          background: "#ffffff",
          borderColor: "rgba(58, 45, 77, 0.1)",
          backdropFilter: "blur(12px)",
        }}
      >
        <div className="flex items-center gap-2 mb-1.5">
          <div
            className="w-1.5 h-1.5 rounded-full"
            style={{ background: detail.color }}
          />
          <span className="text-[11px] font-bold text-white uppercase tracking-wider">
            {detail.label}
          </span>
        </div>
        <p className="text-[10px] leading-relaxed text-gray-400">
          {detail.desc}
        </p>
        <div
          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 border-r border-b"
          style={{
            background: "#ffffff",
            borderColor: "rgba(58, 45, 77, 0.1)",
          }}
        />
      </div>
    </div>
  );
}

// Helper components
function DetailSection({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  const getFallbackDesc = (t: string) => {
    if (t.includes("Personality")) return "Core character traits and decision baselines.";
    if (t.includes("Buyer")) return "Purchasing behavior and decision criteria.";
    if (t.includes("Professional")) return "Career standing and immediate priorities.";
    if (t.includes("Sales")) return "Strategic opening angles and value props.";
    return "Prospect analysis detail.";
  };

  return (
    <div
      className="p-5 rounded-2xl border"
      style={{
        background: "rgba(255, 255, 255, 0.75)",
        borderColor: "rgba(58, 45, 77, 0.08)",
      }}
    >
      <div className="flex items-center gap-2 mb-1">
        <div
          className="w-8 h-8 rounded-lg flex items-center justify-center"
          style={{
            background: "rgba(188, 98, 136, 0.1)",
            border: "1px solid rgba(188, 98, 136, 0.2)",
          }}
        >
          {icon}
        </div>
        <h4 className="text-sm font-bold text-white">{title}</h4>
      </div>
      {description && (
        <p className="text-xs text-gray-400 mb-4 leading-relaxed">{description || getFallbackDesc(title)}</p>
      )}
      {children}
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string | string[] }) {
  if (!value) return null;
  const content = Array.isArray(value) ? value.join(" ") : value;
  
  // Hide if no real data
  const normalized = content.trim().toLowerCase();
  if (
    normalized === "n/a" || 
    normalized === "none" || 
    normalized === "not specified" || 
    normalized === "none provided" ||
    normalized === "unknown"
  ) {
    return null;
  }

  return (
    <div className="mb-4">
      <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">
        {label}
      </p>
      <div className="text-xs text-gray-300 leading-relaxed whitespace-pre-wrap">
        {content}
      </div>
    </div>
  );
}

function TagList({
  label,
  items,
  color,
}: {
  label: string;
  items?: string[];
  color: string;
}) {
  if (!items || items.length === 0) return null;

  // Filter out placeholders
  const validItems = items.filter(item => {
    const val = item.trim().toLowerCase();
    return val !== "n/a" && val !== "none" && val !== "not specified" && val !== "unknown";
  });

  if (validItems.length === 0) return null;

  return (
    <div className="mt-3">
      <p className="text-[10px] font-bold text-gray-500 uppercase mb-1.5">
        {label}
      </p>
      <div className="flex flex-wrap gap-1">
        {validItems.map((item, i) => (
          <span
            key={i}
            className="px-2 py-0.5 rounded-md text-[10px] font-semibold"
            style={{
              background: `${color}10`,
              color,
              border: `1px solid ${color}25`,
            }}
          >
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// STAGING TAB
// ═══════════════════════════════════════════════════════════════════════════════

function StagingTab({
  personas,
  selectedPersona,
  simMessages,
  simInput,
  simSending,
  simSessions,
  activeSessionId,
  chatEndRef,
  onSelectPersona,
  setSimInput,
  onSend,
  onLoadSession,
  onNewSession,
}: {
  personas: Persona[];
  selectedPersona: Persona | null;
  simMessages: SimMessage[];
  simInput: string;
  simSending: boolean;
  simSessions: SimSession[];
  activeSessionId: string | null;
  chatEndRef: React.RefObject<HTMLDivElement | null>;
  onSelectPersona: (p: Persona) => void;
  setSimInput: (v: string) => void;
  onSend: () => void;
  onLoadSession: (s: SimSession) => void;
  onNewSession: () => void;
}) {
  if (!selectedPersona) {
    return (
      <div className="animate-fade-in">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold tracking-tight text-white mb-2">
            Staging{" "}
            <span
              className="bg-clip-text text-transparent"
              style={{ backgroundImage: CARA_GRADIENT }}
            >
              Environment
            </span>
          </h1>
          <p className="text-sm" style={{ color: "#82749a" }}>
            Select a persona to start a practice conversation. Cara will
            roleplay as the prospect.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {personas.map((p) => (
            <div
              key={p._id || p.id}
              className="p-5 rounded-2xl border transition-all cursor-pointer hover:-translate-y-1"
              style={{
                background: "rgba(255, 255, 255, 0.75)",
                borderColor: "rgba(58, 45, 77, 0.06)",
              }}
              onClick={() => onSelectPersona(p)}
              onMouseEnter={(e) =>
                (e.currentTarget.style.borderColor = "rgba(188, 98, 136, 0.3)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.borderColor = "rgba(58, 45, 77, 0.06)")
              }
            >
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-xl"
                  style={{
                    background: PERSONA_GRADIENT,
                    border: "1px solid rgba(58, 45, 77, 0.1)",
                  }}
                >
                  {p.name.charAt(0)}
                </div>
                <div>
                  <h3 className="font-bold text-gray-100 text-sm">{p.name}</h3>
                  <p className="text-xs text-gray-500 line-clamp-1">
                    {cleanHeadline(p.headline)}
                  </p>
                </div>
              </div>
              {p.analysis?.buyerProfile?.buyerType && (
                <div className="mt-3 flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 rounded-md text-[10px] font-bold"
                    style={{
                      background: "rgba(188, 98, 136, 0.1)",
                      color: CARA_COLOR,
                    }}
                  >
                    {p.analysis.buyerProfile.buyerType}
                  </span>
                  <span className="text-[10px] text-gray-600">
                    Warmth: {p.analysis.buyerProfile.warmthLevel}/10
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
        {personas.length === 0 && (
          <div className="text-center py-16">
            <MessageCircle size={48} className="text-gray-700 mx-auto mb-4" />
            <p className="text-gray-400 text-sm font-semibold">
              No personas available. Add one from the Personas tab first.
            </p>
          </div>
        )}
      </div>
    );
  }

  const bp = selectedPersona.analysis?.buyerProfile || {};

  return (
    <div className="animate-fade-in max-w-5xl mx-auto">
      <div
        className="grid grid-cols-1 lg:grid-cols-4 gap-6"
        style={{ height: "calc(100vh - 200px)" }}
      >
        {/* Sidebar */}
        <div className="lg:col-span-1 space-y-4 overflow-y-auto">
          <button
            onClick={() => {
              onSelectPersona(null as unknown as Persona);
            }}
            className="flex items-center gap-2 text-sm text-gray-400 hover:text-white cursor-pointer transition-all"
          >
            <ChevronLeft size={16} />
            Change persona
          </button>
          <div
            className="p-4 rounded-2xl border"
            style={{
              background: "rgba(255, 255, 255, 0.75)",
              borderColor: "rgba(58, 45, 77, 0.08)",
            }}
          >
            <div className="flex items-center gap-3 mb-3">
              <div>
                <h4 className="font-bold text-white text-sm">
                  {selectedPersona.name}
                </h4>
                <p className="text-xs text-gray-500 line-clamp-2">
                  {cleanHeadline(selectedPersona.headline)}
                </p>
              </div>
            </div>
            {bp.buyerType && (
              <div className="flex items-center gap-2 mb-2">
                <Target size={12} className="text-[#bc6288]" />
                <span className="text-xs text-gray-400">{bp.buyerType}</span>
              </div>
            )}
            {bp.warmthLevel !== undefined && (
              <div className="flex items-center gap-2 mb-2">
                <TrendingUp size={12} className="text-emerald-400" />
                <span className="text-xs text-gray-400">
                  Warmth: {bp.warmthLevel}/10
                </span>
              </div>
            )}
            {bp.likelyObjections && bp.likelyObjections.length > 0 && (
              <div className="mt-3">
                <p className="text-[10px] font-bold text-gray-600 uppercase mb-1">
                  Likely Objections
                </p>
                {bp.likelyObjections.slice(0, 3).map((o, i) => (
                  <p
                    key={i}
                    className="text-[11px] text-gray-500 flex items-start gap-1"
                  >
                    <Shield
                      size={10}
                      className="text-red-400 mt-0.5 shrink-0"
                    />
                    {o}
                  </p>
                ))}
              </div>
            )}
          </div>
          {/* Past sessions */}
          <div
            className="p-4 rounded-2xl border"
            style={{
              background: "rgba(255, 255, 255, 0.75)",
              borderColor: "rgba(58, 45, 77, 0.08)",
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-bold text-gray-400 uppercase flex items-center gap-2">
                <Clock size={12} />
                Sessions
              </h4>
              <button
                onClick={onNewSession}
                className="text-[10px] text-[#bc6288] font-bold cursor-pointer hover:underline"
              >
                + New
              </button>
            </div>
            {simSessions.length === 0 ? (
              <p className="text-xs text-gray-600 italic">No past sessions</p>
            ) : (
              <div className="space-y-2 max-h-[200px] overflow-y-auto">
                {simSessions.map((s) => {
                  const active = s.sessionId === activeSessionId;
                  const firstUser = s.messages?.find((m) => m.role === "user")?.content || "";
                  return (
                    <button
                      type="button"
                      key={s.id || s._id || s.sessionId}
                      onClick={() => onLoadSession(s)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-all cursor-pointer text-xs ${active ? "border-[#bc6288]/40 bg-[#bc6288]/10" : "border-white/5 bg-white/[0.02] hover:border-[#bc6288]/30"}`}
                    >
                      <p className="font-semibold text-gray-300 line-clamp-1">
                        {firstUser || "Conversation"}
                      </p>
                      <p className="text-gray-600 text-[10px] mt-0.5">
                        {s.messages?.length || 0} messages
                        {formatSessionTime(s.lastActivity) && ` · ${formatSessionTime(s.lastActivity)}`}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Chat Area */}
        <div
          className="lg:col-span-3 flex flex-col rounded-2xl border"
          style={{
            background: "rgba(252, 248, 251, 0.6)",
            borderColor: "rgba(58, 45, 77, 0.08)",
            backdropFilter: "blur(20px)",
          }}
        >
          {/* Chat header */}
          <div
            className="px-6 py-4 border-b flex items-center gap-3"
            style={{ borderColor: "rgba(58, 45, 77, 0.06)" }}
          >
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white text-sm"
              style={{
                background: PERSONA_GRADIENT,
                border: "1px solid rgba(58, 45, 77, 0.1)",
              }}
            >
              {selectedPersona.name.charAt(0)}
            </div>
            <div>
              <p className="text-sm font-bold text-white">
                Chatting as {selectedPersona.name}
              </p>
              <p className="text-[10px] text-gray-500">
                Staging simulation — practice your pitch
              </p>
            </div>
            <span className="ml-auto px-2 py-1 rounded-md text-[10px] font-bold bg-[#bc6288]/10 text-[#bc6288] border border-[#bc6288]/20 animate-pulse">
              LIVE SIMULATION
            </span>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
            {simMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center">
                <MessageCircle size={48} className="text-gray-700 mb-4" />
                <p className="text-gray-400 text-sm font-semibold">
                  Start the conversation
                </p>
                <p className="text-gray-600 text-xs mt-1">
                  Type a message below to begin your sales simulation with{" "}
                  {selectedPersona.name}
                </p>
              </div>
            )}
            {simMessages.map((m, i) => (
              <div
                key={i}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[75%] p-4 rounded-2xl text-sm leading-relaxed ${m.role === "user" ? "rounded-br-md" : "rounded-bl-md"}`}
                  style={{
                    background:
                      m.role === "user"
                        ? "rgba(188, 98, 136, 0.12)"
                        : "rgba(58, 45, 77, 0.04)",
                    border:
                      m.role === "user"
                        ? "1px solid rgba(188, 98, 136, 0.2)"
                        : "1px solid rgba(58, 45, 77, 0.08)",
                    color: "#3a2d4d",
                  }}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className="text-[10px] font-bold uppercase"
                      style={{
                        color: m.role === "user" ? "#bc6288" : "#6c5e80",
                      }}
                    >
                      {m.role === "user"
                        ? "You (Sales Rep)"
                        : selectedPersona.name}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                </div>
              </div>
            ))}
            {simSending && (
              <div className="flex justify-start">
                <div
                  className="p-4 rounded-2xl rounded-bl-md"
                  style={{
                    background: "rgba(58, 45, 77, 0.04)",
                    border: "1px solid rgba(58, 45, 77, 0.08)",
                  }}
                >
                  <div className="flex items-center gap-2">
                    <div
                      className="spinner"
                      style={{ width: 14, height: 14, borderWidth: 2 }}
                    />
                    <span className="text-xs text-gray-500">
                      {selectedPersona.name} is typing...
                    </span>
                  </div>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input */}
          <div
            className="px-6 py-4 border-t"
            style={{ borderColor: "rgba(58, 45, 77, 0.06)" }}
          >
            <div className="flex items-center gap-3">
              <input
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onSend();
                  }
                }}
                placeholder="Type your sales pitch or message..."
                className="flex-1 rounded-xl px-4 py-3 text-sm outline-none border transition-all focus:border-[#bc6288]"
                style={{
                  background: "rgba(58, 45, 77, 0.03)",
                  borderColor: "rgba(58, 45, 77, 0.1)",
                  color: "#3a2d4d",
                }}
                disabled={simSending}
              />
              <button
                onClick={onSend}
                disabled={simSending || !simInput.trim()}
                className="w-12 h-12 rounded-xl flex items-center justify-center cursor-pointer transition-all disabled:opacity-50"
                style={{ background: CARA_GRADIENT }}
              >
                <Send size={18} stroke="white" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// SCRIPT LAB TAB (Preserved from original with minor updates)
// ═══════════════════════════════════════════════════════════════════════════════

function ScriptLabTab({
  personas,
  copy,
  showToast,
}: {
  personas: Persona[];
  copy: (t: string) => void;
  showToast: (msg: string, type: "success" | "error") => void;
}) {
  const [selectedPersona, setSelectedPersona] = useState<Persona | null>(null);
  const [salesScript, setSalesScript] = useState("");
  const [history, setHistory] = useState<SimSession[]>([]);
  const labPersonaId = selectedPersona?.id || selectedPersona?._id || "";

  const loadHistory = useCallback(async (personaId: string) => {
    if (!personaId) return;
    try {
      const res = await fetch(`/api/cara/generate?personaId=${personaId}`);
      const data = await res.json();
      if (data.success) setHistory(data.runs || []);
    } catch {
      /* history is optional */
    }
  }, []);

  useEffect(() => {
    setHistory([]);
    void loadHistory(labPersonaId);
  }, [labPersonaId, loadHistory]);

  function openRun(run: SimSession) {
    const [asked, answer] = run.messages as Array<SimMessage & { analysis?: string; suggestedScript?: string }>;
    setSalesScript(asked?.content || "");
    setResult({ response: answer?.content, analysis: answer?.analysis, suggestedScript: answer?.suggestedScript });
  }
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<{
    response?: string;
    analysis?: string;
    suggestedScript?: string;
    personaInsights?: {
      buyerType?: string;
      warmthLevel?: number;
      objections?: string[];
      triggers?: string[];
    };
  } | null>(null);

  async function runAnalysis() {
    if (!salesScript.trim() || !selectedPersona) return;
    setGenerating(true);
    setResult(null);
    try {
      const res = await fetch("/api/cara/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: {
            name: selectedPersona.name,
            headline: selectedPersona.headline,
            currentFocus:
              selectedPersona.analysis?.professionalInsights?.currentFocus,
            areasOfExpertise:
              selectedPersona.analysis?.professionalInsights?.areasOfExpertise,
            challengesMentioned:
              selectedPersona.analysis?.professionalInsights?.challenges,
            communicationStyle:
              typeof selectedPersona.analysis?.communicationStyle === 'object' 
                ? selectedPersona.analysis?.communicationStyle?.commentStyle 
                : selectedPersona.analysis?.communicationStyle,
            values: selectedPersona.analysis?.personalityProfile?.values,
            personalityTraps: selectedPersona.analysis?.personalityProfile?.personalityTraps,
            achievementsMentioned:
              selectedPersona.analysis?.professionalInsights?.achievements,
          },
          salesScript,
          mode: "manual",
          personaId: labPersonaId,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setResult({
          response: data.response,
          analysis: data.analysis,
          suggestedScript: data.suggestedScript,
          personaInsights: data.personaInsights,
        });
        if (data.saved) void loadHistory(labPersonaId);
        else showToast("The analysis could not be saved to history.", "error");
      } else showToast(data.error || "Failed", "error");
    } catch {
      showToast("Network error", "error");
    } finally {
      setGenerating(false);
    }
  }

  if (!selectedPersona) {
    return (
      <div className="animate-fade-in max-w-5xl mx-auto">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold tracking-tight text-white mb-2">
            Script{" "}
            <span
              className="bg-clip-text text-transparent"
              style={{ backgroundImage: CARA_GRADIENT }}
            >
              Lab
            </span>
          </h1>
          <p className="text-sm" style={{ color: "#82749a" }}>
            Select a persona, then test your sales script against their profile.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {personas.map((p) => (
            <div
              key={p.id || p._id}
              className="p-5 rounded-2xl border transition-all cursor-pointer hover:-translate-y-1 hover:border-[#bc6288]/30"
              style={{
                background: "rgba(255, 255, 255, 0.75)",
                borderColor: "rgba(58, 45, 77, 0.06)",
              }}
              onClick={() => setSelectedPersona(p)}
            >
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-xl"
                  style={{
                    background: PERSONA_GRADIENT,
                    border: "1px solid rgba(58, 45, 77, 0.1)",
                  }}
                >
                  {p.name.charAt(0)}
                </div>
                <div>
                  <h3 className="font-bold text-gray-100 text-sm">{p.name}</h3>
                  <p className="text-xs text-gray-500 line-clamp-1">
                    {cleanHeadline(p.headline)}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-in max-w-4xl mx-auto">
      <button
        onClick={() => {
          setSelectedPersona(null);
          setResult(null);
          setSalesScript("");
        }}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-white cursor-pointer transition-all mb-6"
      >
        <ChevronLeft size={16} />
        Back
      </button>
      <div
        className="p-6 rounded-2xl border mb-6"
        style={{
          background: "rgba(252, 248, 251, 0.6)",
          borderColor: "rgba(58, 45, 77, 0.08)",
        }}
      >
        <div className="flex items-center gap-3 mb-5">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{
              background: "rgba(188, 98, 136, 0.12)",
              border: "1px solid rgba(188, 98, 136, 0.25)",
            }}
          >
            <FlaskConical size={20} className="text-[#bc6288]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              Test Script Against {selectedPersona.name}
            </h3>
            <p className="text-xs text-gray-500">
              Paste your pitch below. Cara will react as this persona would.
            </p>
          </div>
        </div>
        <textarea
          value={salesScript}
          onChange={(e) => setSalesScript(e.target.value)}
          placeholder="Type your sales pitch or message..."
          className="w-full rounded-xl px-4 py-3 text-sm outline-none resize-none min-h-[120px] focus:border-[#bc6288] transition-all"
          style={{
            background: "rgba(58, 45, 77, 0.03)",
            border: "1px solid rgba(58, 45, 77, 0.1)",
            color: "#3a2d4d",
          }}
        />
        <button
          onClick={runAnalysis}
          disabled={generating || !salesScript.trim()}
          className="w-full mt-4 py-3.5 rounded-xl font-bold flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50"
          style={{ background: CARA_GRADIENT, color: "white" }}
        >
          {generating ? (
            <RefreshCw size={18} className="animate-spin" />
          ) : (
            <Zap size={18} />
          )}
          {generating ? "Analyzing..." : "Analyze Script"}
        </button>
      </div>
      {history.length > 0 && (
        <div className="p-5 rounded-2xl border mb-6" style={{ background: "rgba(252, 248, 251, 0.6)", borderColor: "rgba(58, 45, 77, 0.08)" }}>
          <h4 className="text-xs font-bold text-gray-400 uppercase flex items-center gap-2 mb-3">
            <Clock size={12} />
            Script history ({history.length})
          </h4>
          <div className="space-y-2 max-h-[220px] overflow-y-auto">
            {history.map((run) => (
              <button
                type="button"
                key={run.id || run.sessionId}
                onClick={() => openRun(run)}
                className="w-full text-left p-2.5 rounded-lg border border-white/5 bg-white/[0.02] hover:border-[#bc6288]/30 transition-all cursor-pointer text-xs"
              >
                <p className="font-semibold text-gray-300 line-clamp-1">{run.messages[0]?.content}</p>
                <p className="text-gray-600 text-[10px] mt-0.5">{formatSessionTime(run.lastActivity)}</p>
              </button>
            ))}
          </div>
        </div>
      )}
      {result && (
        <div className="space-y-4 animate-fade-in">
          {result.response && (
            <div
              className="relative p-6 rounded-2xl border"
              style={{
                background: "rgba(58, 45, 77, 0.02)",
                borderColor: "rgba(58, 45, 77, 0.1)",
              }}
            >
              <div
                className="absolute -top-3 left-6 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shadow-lg"
                style={{
                  background: "#8a72bf",
                  color: "white",
                  border: "1px solid #a08acb",
                }}
              >
                In-Character Response
              </div>
              <p className="text-gray-300 text-sm leading-relaxed whitespace-pre-wrap italic mt-2">
                &ldquo;{result.response}&rdquo;
              </p>
            </div>
          )}
          {result.analysis && (
            <div
              className="relative p-6 rounded-2xl border"
              style={{
                background: "rgba(188, 98, 136, 0.05)",
                borderColor: "rgba(188, 98, 136, 0.2)",
              }}
            >
              <div
                className="absolute -top-3 left-6 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shadow-lg"
                style={{ background: "#bc6288", color: "white" }}
              >
                Analysis
              </div>
              <p className="text-gray-200 text-sm leading-relaxed whitespace-pre-wrap mt-2">
                {result.analysis}
              </p>
            </div>
          )}
          {result.suggestedScript && (
            <div
              className="relative p-6 rounded-2xl border"
              style={{
                background: "rgba(156, 95, 159, 0.05)",
                borderColor: "rgba(156, 95, 159, 0.2)",
              }}
            >
              <div
                className="absolute -top-3 left-6 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shadow-lg"
                style={{ background: "#9c5f9f", color: "white" }}
              >
                Improved Script
              </div>
              <p className="text-gray-200 text-sm leading-relaxed whitespace-pre-wrap mt-2">
                {result.suggestedScript}
              </p>
              <div className="mt-4 pt-4 border-t border-emerald-500/20 flex justify-end">
                <button
                  onClick={() => copy(result.suggestedScript!)}
                  className="flex items-center gap-1.5 text-xs px-4 py-2 rounded-xl bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-all font-bold cursor-pointer"
                >
                  <Copy size={14} />
                  Copy
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
