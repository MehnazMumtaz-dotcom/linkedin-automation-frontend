/**
 * Past Ceevee research reports, saved in the database per LinkedIn account.
 * The copy in this browser is only a waiting list for reports the database has
 * not accepted yet (table not created, server down); they are uploaded later.
 */

import { readAccountScoped } from "@/lib/accountStorage";

/** The parts of a report the history list needs; the whole report is stored. */
export interface HistoryReport {
  profile: { name: string; headline?: string; vanityName?: string; profileUrl?: string };
  meta: { generatedAt: string; postsAnalyzed: number };
}

const MAX_REPORTS = 30;
const storageKey = (account: string) => `ceevee_history:${account}`;

export function reportId(report: HistoryReport): string {
  const { vanityName, profileUrl, name } = report.profile;
  return (vanityName || profileUrl || name || "").replace(/\/+$/, "").toLowerCase();
}

export function loadHistory<T extends HistoryReport>(account: string): T[] {
  return readAccountScoped<T[]>(storageKey(account), account) ?? [];
}

function store<T extends HistoryReport>(account: string, reports: T[]): T[] {
  let kept = reports.slice(0, MAX_REPORTS);
  // If the browser's storage is full, give up the oldest reports rather than the new one.
  while (true) {
    try {
      localStorage.setItem(storageKey(account), JSON.stringify({ owner: account, data: kept }));
      return kept;
    } catch {
      if (kept.length <= 1) return kept;
      kept = kept.slice(0, -1);
    }
  }
}

/** Add a report, newest first. Researching the same profile again replaces its old report. */
export function saveToHistory<T extends HistoryReport>(account: string, report: T): T[] {
  const others = loadHistory<T>(account).filter((r) => reportId(r) !== reportId(report));
  const all = [report, ...others].sort((a, b) => Date.parse(b.meta.generatedAt) - Date.parse(a.meta.generatedAt));
  return store(account, all);
}

export function removeFromHistory<T extends HistoryReport>(account: string, id: string): T[] {
  return store(account, loadHistory<T>(account).filter((r) => reportId(r) !== id));
}

/** Newest report per profile, newest first. */
export function mergeReports<T extends HistoryReport>(...lists: T[][]): T[] {
  const byId = new Map<string, T>();
  for (const report of lists.flat()) {
    const current = byId.get(reportId(report));
    if (!current || Date.parse(report.meta.generatedAt) > Date.parse(current.meta.generatedAt)) byId.set(reportId(report), report);
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.meta.generatedAt) - Date.parse(a.meta.generatedAt));
}

const API = "/api/ceevee/history";

/** Why the database can't be used right now; "" when it worked. */
async function problemOf(res: Response): Promise<string> {
  if (res.ok) return "";
  const body = await res.json().catch(() => ({}));
  return body.reason || "db-error";
}

async function upload(account: string, report: HistoryReport): Promise<string> {
  try {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account, report }),
    });
    const problem = await problemOf(res);
    if (!problem) removeFromHistory(account, reportId(report)); // safely in the database
    return problem;
  } catch {
    return "db-error";
  }
}

/** Keep a newly generated report: in the database, or here until it can be. */
export async function keepReport(account: string, report: HistoryReport): Promise<string> {
  saveToHistory(account, report);
  return account ? upload(account, report) : "account-unknown";
}

/** Upload anything still waiting, then return the full list. */
export async function syncHistory<T extends HistoryReport>(account: string): Promise<{ reports: T[]; problem: string }> {
  const waiting = loadHistory<T>(account);
  if (!account) return { reports: waiting, problem: "account-unknown" };
  try {
    for (const report of waiting) {
      if (await upload(account, report)) break;
    }
    const res = await fetch(`${API}?account=${encodeURIComponent(account)}`, { cache: "no-store" });
    if (!res.ok) return { reports: loadHistory<T>(account), problem: await problemOf(res) };
    const { reports } = (await res.json()) as { reports: T[] };
    return { reports: mergeReports(reports, loadHistory<T>(account)), problem: "" };
  } catch {
    return { reports: loadHistory<T>(account), problem: "db-error" };
  }
}

/** Delete everywhere. False if the database copy could not be deleted. */
export async function deleteReport(account: string, id: string, problem: string): Promise<boolean> {
  if (account && problem !== "table-missing") {
    try {
      const res = await fetch(`${API}?account=${encodeURIComponent(account)}&key=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) return false;
    } catch {
      return false;
    }
  }
  removeFromHistory(account, id);
  return true;
}
