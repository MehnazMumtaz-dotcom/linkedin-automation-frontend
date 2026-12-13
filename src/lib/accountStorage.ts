"use client";

// Browser-saved results (Scraper, Ceevee) belong to the LinkedIn account that
// produced them. Each entry is stored as { owner, data }; it is only restored
// for the same account, and entries from before this change (no owner) are
// dropped, so connecting a different account never shows someone else's work.

type Stored<T> = { owner: string; data: T };

export function readAccountScoped<T>(key: string, owner: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored<T>>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.owner !== "string" || !("data" in parsed)) {
      localStorage.removeItem(key); // unowned entry from an earlier version
      return null;
    }
    return parsed.owner === owner ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

export function writeAccountScoped<T>(key: string, owner: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify({ owner, data } satisfies Stored<T>));
  } catch {
    /* storage full / disabled — results just won't survive a reload */
  }
}
