// Scraped profiles and their posts are saved in the database for the connected
// LinkedIn account. The browser keeps a copy; anything not in the database yet
// is uploaded the next time the page loads. Only "Clear" removes them.

export interface ScrapeRecord {
  profile: { name: string; vanityName?: string; profileUrl?: string };
  posts: unknown[];
  postsStatus?: { state: string };
  scrapedAt: string;
  /** True once the database has it. */
  saved?: boolean;
}

const API = "/api/scraper-results";

export function scrapeKey(item: Pick<ScrapeRecord, "profile">): string {
  const { vanityName, profileUrl, name } = item.profile;
  return (vanityName || profileUrl || name || "").replace(/\/+$/, "").toLowerCase();
}

/** A scrape that failed and returned nothing; never saved over real posts. */
export function isEmptyFailure(item: ScrapeRecord): boolean {
  return item.posts.length === 0 && item.postsStatus?.state === "failed";
}

function pick<T extends ScrapeRecord>(a: T, b: T): T {
  if (isEmptyFailure(a) && b.posts.length > 0) return b;
  if (isEmptyFailure(b) && a.posts.length > 0) return a;
  const difference = Date.parse(a.scrapedAt) - Date.parse(b.scrapedAt);
  if (difference !== 0) return difference > 0 ? a : b;
  return a.saved ? a : b;
}

/** One entry per profile, newest first. */
export function mergeScrapes<T extends ScrapeRecord>(...lists: T[][]): T[] {
  const byProfile = new Map<string, T>();
  for (const item of lists.flat()) {
    const key = scrapeKey(item);
    const current = byProfile.get(key);
    byProfile.set(key, current ? pick(current, item) : item);
  }
  return [...byProfile.values()].sort((a, b) => Date.parse(b.scrapedAt) - Date.parse(a.scrapedAt));
}

/** Why the database can't be used right now; "" when it worked. */
async function problemOf(res: Response): Promise<string> {
  if (res.ok) return "";
  const body = await res.json().catch(() => ({}));
  return body.reason || "db-error";
}

export async function saveScrape(account: string, item: ScrapeRecord): Promise<string> {
  if (!account) return "account-unknown";
  try {
    const result: ScrapeRecord = { ...item };
    delete result.saved;
    return await problemOf(
      await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, result }),
      })
    );
  } catch {
    return "db-error";
  }
}

/** Load the saved results and upload any that only this browser has. */
export async function syncScrapes<T extends ScrapeRecord>(account: string, local: T[]): Promise<{ results: T[]; problem: string }> {
  if (!account) return { results: local, problem: "account-unknown" };
  try {
    const res = await fetch(`${API}?account=${encodeURIComponent(account)}`, { cache: "no-store" });
    if (!res.ok) return { results: local, problem: await problemOf(res) };
    const { results } = (await res.json()) as { results: T[] };
    const stored = results.map((item) => ({ ...item, saved: true }));
    const storedKeys = new Set(stored.map(scrapeKey));
    // Saved earlier but gone from the database: it was cleared from another tab or browser.
    const merged = mergeScrapes(local.filter((item) => !item.saved || storedKeys.has(scrapeKey(item))), stored);

    for (let i = 0; i < merged.length; i++) {
      if (merged[i].saved || isEmptyFailure(merged[i])) continue;
      const problem = await saveScrape(account, merged[i]);
      if (problem) return { results: merged, problem };
      merged[i] = { ...merged[i], saved: true };
    }
    return { results: merged, problem: "" };
  } catch {
    return { results: local, problem: "db-error" };
  }
}

/** Delete this account's saved results. False if the database copy is still there. */
export async function clearScrapes(account: string): Promise<boolean> {
  if (!account) return false;
  try {
    const res = await fetch(`${API}?account=${encodeURIComponent(account)}`, { method: "DELETE" });
    const problem = await problemOf(res);
    return !problem || problem === "table-missing";
  } catch {
    return false;
  }
}
