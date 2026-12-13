// Talks to the "LinkedIn Session Manager" Chrome extension. The extension is
// Cindy's only LinkedIn client: it runs every LinkedIn request inside the
// user's own logged-in LinkedIn tab, so the session is never copied to a server.

export type ExtensionResponse<T> =
  | { ok: true; data?: T }
  | { ok: false; reason?: string; status?: number; diagnostic?: string; data?: unknown };

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown, callback: (response: unknown) => void) => void; lastError?: { message?: string } } };
  }
}

// The extension's manifest.json pins its ID with a "key", so it is the same on
// every machine. NEXT_PUBLIC_EXTENSION_ID only needs setting for a fork that
// uses a different key.
const DEFAULT_EXTENSION_ID = "dehncdlejcfbphbcpmlmjfcbihampkla";
const extensionId = (): string => process.env.NEXT_PUBLIC_EXTENSION_ID?.trim() || DEFAULT_EXTENSION_ID;

type MessageType = "LI_PING" | "LI_STATUS" | "LI_GET_INBOX" | "LI_SEND" | "LI_RUN_NOW" | "LI_ACCOUNT";

// LinkedIn itself can take 10–20 s per request, and the extension spaces its
// requests out, so loading the inbox or sending needs far more than the old
// flat 20 s (which reported a slow-but-working extension as "not installed").
const TIMEOUT_MS: Record<MessageType, number> = {
  LI_PING: 5_000,
  LI_STATUS: 15_000,
  LI_GET_INBOX: 90_000,
  LI_SEND: 90_000,
  LI_RUN_NOW: 10 * 60_000,
  LI_ACCOUNT: 60_000,
};

function send<T>(message: { type: MessageType } & Record<string, unknown>): Promise<ExtensionResponse<T>> {
  if (typeof window === "undefined" || !window.chrome?.runtime?.sendMessage) {
    // Chrome exposes chrome.runtime to a page only when an installed extension
    // lists that page's origin — so this means "not Chrome", "extension not
    // installed/enabled", or "dashboard opened on a different address".
    return Promise.resolve({ ok: false, reason: "extension-unavailable" });
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ ok: false, reason: "extension-timeout" }), TIMEOUT_MS[message.type]);
    try {
      window.chrome!.runtime!.sendMessage(extensionId(), message, (response) => {
        window.clearTimeout(timer);
        if (window.chrome?.runtime?.lastError) resolve({ ok: false, reason: "extension-unavailable" });
        else resolve((response as ExtensionResponse<T>) ?? { ok: false, reason: "extension-unavailable" });
      });
    } catch {
      window.clearTimeout(timer);
      resolve({ ok: false, reason: "extension-unavailable" });
    }
  });
}

export async function isAvailable(): Promise<boolean> {
  const result = await send<null>({ type: "LI_PING" });
  return result.ok;
}

export type ExtensionStatus = { version: string; loggedIn: boolean; linkedinTabs: number; backendReachable: boolean; backendUrl: string };
export type ExtensionInbox = { viewerUrn: string; rawInbox: unknown };
export type RunSummary = { trigger: string; skipped?: string; unread?: number; repliesSent: number; repliesFailed: number; followUpsSent: number; followUpsFailed: number; error?: string };

/** Extension + LinkedIn-login status. Makes no LinkedIn request. */
export const getExtensionStatus = (): Promise<ExtensionResponse<ExtensionStatus>> => send<ExtensionStatus>({ type: "LI_STATUS" });
export type ExtensionAccount = { viewerUrn: string; liAtHash: string | null; name?: string; headline?: string; publicIdentifier?: string; pictureUrl?: string };
/** The LinkedIn member logged in to this Chrome (one /voyager/api/me request, the same call LinkedIn's own pages make). */
export const getAccountFromExtension = (): Promise<ExtensionResponse<ExtensionAccount>> => send<ExtensionAccount>({ type: "LI_ACCOUNT" });
export const getInboxFromExtension = (): Promise<ExtensionResponse<ExtensionInbox>> => send<ExtensionInbox>({ type: "LI_GET_INBOX" });
/** `viewerUrn` may be empty: the extension then looks the account up itself. */
export const sendWithExtension = (viewerUrn: string, conversationUrn: string, text: string): Promise<ExtensionResponse<null>> =>
  send<null>({ type: "LI_SEND", viewerUrn, conversationUrn, text });
/** One Cindy run right now: check the inbox, reply to new messages, send due follow-ups. */
export const runCindyNow = (): Promise<ExtensionResponse<RunSummary>> => send<RunSummary>({ type: "LI_RUN_NOW" });

/** Plain-language explanation of a failed extension call, with what to do. */
export function describeExtensionFailure(result: { ok?: boolean; reason?: string; status?: number; diagnostic?: string }, action: "inbox" | "send" | "run" = "inbox"): string {
  switch (result.reason) {
    case "extension-unavailable":
      return "Chrome extension not detected. Enable \"LinkedIn Session Manager\" in chrome://extensions (click Reload after updating it) and open this dashboard at http://localhost:3000 in the same Chrome.";
    case "extension-timeout":
      return action === "run"
        ? "Cindy is still working in the background — check the Activity Log in a minute."
        : "The extension did not answer in time. Keep a LinkedIn tab open in this Chrome and try again.";
    case "unauthorized":
      return "The extension refused this page. Open the dashboard at http://localhost:3000.";
    case "auth":
      return "LinkedIn is logged out in this Chrome. Log in at linkedin.com, then press \"Replace in DB\" in the extension.";
    case "busy":
      return "Cindy is already running — wait for the current run to finish.";
    case "invalid":
      return "The reply was empty or had no conversation attached.";
    case "http":
      return `LinkedIn refused the request (HTTP ${result.status ?? "?"}${result.diagnostic ? `, ${result.diagnostic}` : ""}).${action === "send" ? " The reply was not sent." : ""}`;
    case "run-failed":
      return `Cindy run failed: ${result.diagnostic ?? "unknown error"}.`;
    case "network":
    default:
      if (result.diagnostic === "page-context") {
        return action === "send"
          ? "The LinkedIn tab closed or reloaded while sending — check the conversation on LinkedIn before trying again (it may have been sent)."
          : "Could not use the LinkedIn tab. Open linkedin.com in this Chrome and try again.";
      }
      return "Could not reach LinkedIn from the extension. Check your internet connection and try again.";
  }
}
