"use client";

export type AuthCheck =
  | { status: "authenticated"; name: string }
  | { status: "unauthenticated"; expired: boolean }
  /** Backend not reachable right now — NOT a reason to log the user out. */
  | { status: "unreachable" };

const RETRY_DELAYS_MS = [600, 1500, 3000];

/**
 * Asks the backend whether a LinkedIn session is saved. Retries network errors
 * and 5xx answers, so a backend restart or a tab waking from the background
 * never bounces the user to the login page. Only an explicit
 * `authenticated: false` from the backend counts as logged out.
 */
export async function checkAuth(): Promise<AuthCheck> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && typeof data.authenticated === "boolean") {
          return data.authenticated
            ? { status: "authenticated", name: typeof data.name === "string" ? data.name : "" }
            : { status: "unauthenticated", expired: Boolean(data.expired) };
        }
      }
    } catch {
      /* network error — retry */
    }
    if (attempt >= RETRY_DELAYS_MS.length) return { status: "unreachable" };
    await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
  }
}
