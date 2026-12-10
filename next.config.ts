import type { NextConfig } from "next"

const backend = process.env.BACKEND_URL || "http://localhost:8080"

const nextConfig: NextConfig = {
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",

  // Izinkan akses dari IP lokal saat development (next dev)
  allowedDevOrigins: ["*"],

  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
      { source: "/uploads/:path*", destination: `${backend}/uploads/:path*` },
      { source: "/health", destination: `${backend}/health` },
    ]
  },

  images: {
    unoptimized: true,
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

export default nextConfig
