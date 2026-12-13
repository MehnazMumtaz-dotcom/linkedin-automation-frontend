"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getAccountFromExtension } from "./extensionBridge";

export type ConnectedAccount = {
  name: string;
  headline: string;
  publicIdentifier: string;
  pictureUrl: string;
  profileUrl: string;
  /** LinkedIn member URN — the key per-account data is stored under ("" until known). */
  viewerUrn?: string;
  source?: "extension" | "inbox";
  updatedAt?: string;
};

/**
 * Why the name is not known yet:
 * - "extension-outdated": the installed extension predates the account lookup — Reload it.
 * - "extension-missing": no extension answers on this page.
 * - "linkedin-logged-out": the extension sees no LinkedIn login in this Chrome.
 * - "lookup-failed": LinkedIn did not answer (try again).
 */
export type AccountIssue = "extension-outdated" | "extension-missing" | "linkedin-logged-out" | "lookup-failed" | null;

export type ConnectedAccountState = {
  loading: boolean;
  connected: boolean;
  account: ConnectedAccount | null;
  savedAt: string | null;
  usedBy: string[];
  /** The Chrome running the extension is logged in to a different LinkedIn account than the saved session. */
  browserMismatch: boolean;
  issue: AccountIssue;
};

const EMPTY: ConnectedAccountState = { loading: true, connected: false, account: null, savedAt: null, usedBy: [], browserMismatch: false, issue: null };

// One shared state per page, so the header avatar and the Cindy heading always agree.
let current: ConnectedAccountState = EMPTY;
let inflight: Promise<void> | null = null;
let lastExtensionAsk = 0;
const listeners = new Set<() => void>();

function publish(next: ConnectedAccountState): void {
  current = next;
  for (const l of listeners) l();
}

async function readAccount(): Promise<Omit<ConnectedAccountState, "browserMismatch" | "issue">> {
  const res = await fetch("/api/bots/account", { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) return { loading: false, connected: false, account: null, savedAt: null, usedBy: [] };
  return {
    loading: false,
    connected: Boolean(data.connected),
    account: data.account ?? null,
    savedAt: data.savedAt ?? null,
    usedBy: Array.isArray(data.usedBy) ? data.usedBy : [],
  };
}

function issueFrom(reason: string | undefined): AccountIssue {
  if (reason === "unsupported") return "extension-outdated";
  if (reason === "extension-unavailable" || reason === "unauthorized") return "extension-missing";
  if (reason === "auth") return "linkedin-logged-out";
  return "lookup-failed";
}

async function load(askExtension: boolean): Promise<void> {
  const base = await readAccount();
  let state: ConnectedAccountState = { ...base, browserMismatch: false, issue: null };
  // Name not known for this session yet: ask the extension (one LinkedIn /me request,
  // the same one LinkedIn's own pages make), then store it. Throttled so focus/retry
  // can't hammer LinkedIn.
  if (state.connected && !state.account && askExtension && Date.now() - lastExtensionAsk > 30_000) {
    lastExtensionAsk = Date.now();
    const ext = await getAccountFromExtension();
    if (ext.ok && ext.data?.name && ext.data.liAtHash) {
      const saved = await fetch("/api/bots/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ext.data),
      }).catch(() => null);
      if (saved?.status === 409) state = { ...state, browserMismatch: true };
      else if (saved?.ok) state = { ...(await readAccount()), browserMismatch: false, issue: null };
      else state = { ...state, issue: "lookup-failed" };
    } else if (!ext.ok) {
      state = { ...state, issue: issueFrom(ext.reason) };
    } else {
      state = { ...state, issue: "lookup-failed" };
    }
  } else if (state.connected && !state.account) {
    // Keep the last known reason until a new extension lookup runs.
    state = { ...state, issue: current.issue, browserMismatch: current.browserMismatch };
  }
  publish(state);
}

function start(askExtension: boolean): Promise<void> {
  if (!inflight) {
    inflight = load(askExtension)
      .catch(() => publish({ ...EMPTY, loading: false }))
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/** Re-read the account (e.g. after the inbox loaded or the session was replaced). */
export function refreshConnectedAccount(options: { askExtension?: boolean } = {}): Promise<void> {
  if (options.askExtension) lastExtensionAsk = 0;
  return start(Boolean(options.askExtension));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Account whose LinkedIn session all bots use; every component on the page shares it. */
export function useConnectedAccount(): ConnectedAccountState {
  const state = useSyncExternalStore(subscribe, () => current, () => EMPTY);
  useEffect(() => {
    if (current === EMPTY) void start(true);
    // Coming back to the tab (e.g. after reloading the extension) retries a missing name.
    const onFocus = () => { if (current.connected && !current.account) void start(true); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  return state;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}
