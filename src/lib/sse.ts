export async function* readSSEStream<T = any>(response: Response): AsyncGenerator<T> {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  if (!reader) {
    throw new Error("No stream reader available from response body.");
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data: ")) continue;

        try {
          const data = JSON.parse(trimmed.slice(6));
          yield data as T;
        } catch (e) {
          console.warn("[SSE] Failed to parse event line:", trimmed, e);
        }
      }
    }

    if (buffer.trim().startsWith("data: ")) {
       try {
          const data = JSON.parse(buffer.trim().slice(6));
          yield data as T;
        } catch (e) {}
    }
  } finally {
    reader.releaseLock();
  }
}
