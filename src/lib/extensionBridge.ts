type ExtensionResponse<T> = { ok: true; data?: T } | { ok: false; reason?: string; status?: number; diagnostic?: string };

declare global {
  interface Window {
    chrome?: { runtime?: { sendMessage: (extensionId: string, message: unknown, callback: (response: unknown) => void) => void; lastError?: { message?: string } } };
  }
}

const TIMEOUT_MS = 20_000;
const extensionId = (): string => process.env.NEXT_PUBLIC_EXTENSION_ID?.trim() ?? "";

function send<T>(message: unknown): Promise<ExtensionResponse<T>> {
  const id = extensionId();
  if (!id || typeof window === "undefined" || !window.chrome?.runtime?.sendMessage) {
    return Promise.resolve({ ok: false, reason: "extension-unavailable" });
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ ok: false, reason: "extension-timeout" }), TIMEOUT_MS);
    window.chrome!.runtime!.sendMessage(id, message, (response) => {
      window.clearTimeout(timer);
      if (window.chrome?.runtime?.lastError) resolve({ ok: false, reason: "extension-unavailable" });
      else resolve((response as ExtensionResponse<T>) ?? { ok: false, reason: "extension-unavailable" });
    });
  });
}

export async function isAvailable(): Promise<boolean> {
  const result = await send<null>({ type: "LI_PING" });
  return result.ok;
}

export type ExtensionInbox = { viewerUrn: string; rawInbox: unknown };
export const getInboxFromExtension = (): Promise<ExtensionResponse<ExtensionInbox>> => send<ExtensionInbox>({ type: "LI_GET_INBOX" });
export const sendWithExtension = (viewerUrn: string, conversationUrn: string, text: string): Promise<ExtensionResponse<null>> =>
  send<null>({ type: "LI_SEND", viewerUrn, conversationUrn, text });
