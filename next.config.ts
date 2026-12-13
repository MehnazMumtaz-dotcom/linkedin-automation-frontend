import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // All /api/* requests are handled by src/app/api/[[...path]]/route.ts
  // which proxies to the Express backend with proper ECONNRESET handling.

  // Allow `npm run dev` to be opened on 127.0.0.1 or through an ngrok tunnel.
  // A blocked origin loses the dev server connection and keeps reloading the page.
  allowedDevOrigins: ["127.0.0.1", "*.ngrok-free.app", "*.ngrok-free.dev", "*.ngrok.app", "*.ngrok.dev", "*.ngrok.io"],
};

export default nextConfig;
