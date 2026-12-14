import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["postgres", "@node-rs/argon2"],
  experimental: {
    // Default is 1 MB. Check-in photos are shrunk in the browser first, but one
    // it can't shrink may be up to 3.5 MB (src/lib/photo.ts). Vercel itself
    // refuses request bodies over 4.5 MB, so don't raise this past that.
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
