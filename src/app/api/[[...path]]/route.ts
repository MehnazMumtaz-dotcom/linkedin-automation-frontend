import { NextRequest, NextResponse } from "next/server";

const EXPRESS_BACKEND =
  process.env.EXPRESS_BACKEND_URL || "http://127.0.0.1:3005";

async function proxy(req: NextRequest): Promise<NextResponse> {
  const { pathname, search } = req.nextUrl;
  const target = `${EXPRESS_BACKEND}${pathname}${search}`;
  const bodyBuffer =
    req.method !== "GET" && req.method !== "HEAD"
      ? await req.arrayBuffer()
      : undefined;

  const headers = new Headers(req.headers);
  headers.delete("host");
  // Lets the backend sit behind a free ngrok tunnel (skips the browser warning page)
  headers.set("ngrok-skip-browser-warning", "true");
  // Keep an optional backend API key server-side; browser callers never receive it.
  if (process.env.EXPRESS_API_KEY && !headers.has("x-api-key")) {
    headers.set("x-api-key", process.env.EXPRESS_API_KEY);
  }

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: bodyBuffer ? Buffer.from(bodyBuffer) : undefined,
      // @ts-expect-error — Node fetch supports duplex for streaming bodies
      duplex: bodyBuffer ? "half" : undefined,
      cache: "no-store",
    });

    const resHeaders = new Headers(upstream.headers);
    if ((resHeaders.get("content-type") ?? "").includes("text/event-stream")) {
      // no-transform stops response compression from buffering live SSE events
      resHeaders.set("Cache-Control", "no-cache, no-transform");
      resHeaders.set("X-Accel-Buffering", "no");
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err: any) {
    const code: string = err?.cause?.code ?? err?.code ?? "";
    const isConnErr =
      code === "ECONNRESET" ||
      code === "ECONNREFUSED" ||
      code === "ETIMEDOUT" ||
      code === "EPIPE" ||
      err?.message?.includes("socket hang up") ||
      err?.message?.includes("fetch failed");

    if (isConnErr) {
      console.warn(`[proxy] backend unavailable (${code || err?.message}) → ${target}`);
    } else {
      console.error("[proxy] unexpected error →", target, err);
    }

    return NextResponse.json(
      { success: false, error: "Backend unavailable", code },
      { status: 502 }
    );
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const HEAD = proxy;
export const OPTIONS = proxy;
