import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // All /api/* requests are handled by src/app/api/[[...path]]/route.ts
  // which proxies to the Express backend with proper ECONNRESET handling.

  // Allow `npm run dev` to be opened through an ngrok tunnel
  allowedDevOrigins: ["*.ngrok-free.app", "*.ngrok-free.dev", "*.ngrok.app", "*.ngrok.dev", "*.ngrok.io"],
};

export default nextConfig;
