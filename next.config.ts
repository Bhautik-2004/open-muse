import { copyFileSync, mkdirSync } from "node:fs"

import type { NextConfig } from "next"

// Diagrams are drawn in a sandboxed frame, which can only load a plain script file.
mkdirSync("public/vendor", { recursive: true })
copyFileSync(
  "node_modules/mermaid/dist/mermaid.min.js",
  "public/vendor/mermaid.min.js"
)

const server = process.env.MUSE_SERVER_URL ?? "http://127.0.0.1:8000"

// Production is a static export served by the Python server, so there is one origin and no Node process.
// In development, requests are proxied to that server instead.
const nextConfig: NextConfig =
  process.env.NODE_ENV === "production"
    ? { output: "export" }
    : {
        devIndicators: false, // its badge covers the sidebar
        compress: false, // gzip would buffer the event stream
        async rewrites() {
          return [
            { source: "/api/:path*", destination: `${server}/api/:path*` },
          ]
        },
      }

export default nextConfig
