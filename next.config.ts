import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
];

function devOrigins(): string[] {
  const raw = process.env.DEPLO_PUBLIC_URL?.trim();
  if (!raw) return [];
  try {
    return [new URL(raw.includes("://") ? raw : `https://${raw}`).hostname];
  } catch {
    return [];
  }
}

// The image build passes DEPLO_COMMIT; a build from a git checkout reads it itself.
function buildCommit(): string {
  if (process.env.DEPLO_COMMIT) return process.env.DEPLO_COMMIT;
  try {
    return execSync("git rev-parse HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  allowedDevOrigins: devOrigins(),
  env: {
    DEPLO_COMMIT: buildCommit(),
    DEPLO_DEV_BUILD: process.env.DEPLO_DEV_BUILD ?? "",
  },
  // A developer-mode build follows lint alone and has to fit the host's memory.
  typescript: {
    ignoreBuildErrors:
      process.env.DEPLO_DEV_BUILD === "1" ||
      process.env.DEPLO_TYPES_CHECKED === "1",
  },
  experimental: {
    // A page seen in the last 2 minutes reopens with no request; every router.refresh() clears it.
    staleTimes: { dynamic: 120 },
    ...(process.env.DEPLO_DEV_BUILD === "1" && { cpus: 1 }),
    // An image build starts clean, so it would write a cache nothing reads. Never a BuildKit cache
    // mount: every build on the host shares it, an app's own Dockerfile included.
    turbopackFileSystemCacheForBuild:
      process.env.DEPLO_DEV_BUILD !== "1" &&
      process.env.DEPLO_TYPES_CHECKED !== "1",
  },
  serverExternalPackages: [
    "pg",
    "better-auth",
    "nodemailer",
    "web-push",
    "ws",
    "@grpc/grpc-js",
    "undici",
  ],
  // The hosting extension enters the image as its signed package alone, never as source.
  outputFileTracingExcludes: { "/*": ["./extensions/**/*"] },
  outputFileTracingIncludes: {
    // What the panel reads from its own folder at run time.
    "/*": [
      "./lib/db/migrations/*.sql",
      "./lib/db/migrations/meta/_journal.json",
      "./install-agent.sh",
      "./uninstall.sh",
      "./LICENSE",
    ],
    // Either arch's musl build: the image is built for amd64 and arm64, each on its own runner.
    "/[team]/app-store": [
      "./node_modules/@img/sharp-linuxmusl-*/**",
      "./node_modules/@img/sharp-libvips-linuxmusl-*/lib/*.so*",
    ],
  },
  async redirects() {
    return [
      {
        source: "/:team/templates/:path*",
        destination: "/:team/app-store/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // An extension's page has an opaque origin, so its fonts are CORS requests.
        source: "/extension-ui/:file(.+\\.woff2)",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cache-Control", value: "public, max-age=604800" },
        ],
      },
    ];
  },
};

export default createNextIntlPlugin("./lib/i18n/request.ts")(nextConfig);
