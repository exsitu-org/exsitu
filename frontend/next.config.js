// 'unsafe-inline' is required by the App Router's inline bootstrap scripts
// (removing it means per-request nonces, which would make every page dynamic).
// 'unsafe-eval' is only needed by the dev server's React Refresh.
const isDev = process.env.NODE_ENV !== "production"
// Self-hosted Umami (docs/ANALYTICS.md): allow its origin for the tracker script and
// its event requests. Empty when analytics isn't configured.
const analyticsOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_UMAMI_SRC ? ` ${new URL(process.env.NEXT_PUBLIC_UMAMI_SRC).origin}` : ""
  } catch {
    return ""
  }
})()
// Image hosts of the institutions indexed via Europeana, generated from the
// resolver output (etl/sources/scrape_europeana.py → lib/europeana-image-hosts.json).
const europeanaImageHosts = require("./lib/europeana-image-hosts.json")
  .map((host) => ` https://${host}`)
  .join("")
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${analyticsOrigin}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://images.metmuseum.org https://images2.metmuseum.org https://recherche.smb.museum https://www.britishmuseum.org https://upload.wikimedia.org https://id.smb.museum https://framemark.vam.ac.uk https://smb.museum-digital.de https://asset.museum-digital.org https://search.smb.museum https://www.artic.edu https://iiif.micr.io https://ids.si.edu https://art.thewalters.org https://openaccess-cdn.clevelandart.org https://collections.penn.museum https://popcorn-prd-perf-assets.s3.gra.io.cloud.ovh.net https://collections.louvre.fr https://api.onb.ac.at https://api.digitale-sammlungen.de${europeanaImageHosts}`,
  `connect-src 'self' https://api.protomaps.com${analyticsOrigin}`,
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "child-src blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ")

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The deploy script builds into a separate directory and swaps it in, so the
  // running site keeps serving the previous build until the new one is complete.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  webpack: (config, { isServer }) => {
    // Add fallbacks for node modules
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      path: false,
      os: false,
    }

    // pnpm uses symlinked node_modules; webpack's snapshot resolver can't
    // follow the real paths, causing "Unable to snapshot resolve dependencies".
    // Setting managedPaths to [] makes webpack treat all paths uniformly.
    config.snapshot = {
      ...config.snapshot,
      managedPaths: [],
    }

    return config
  },
  async headers() {
    // Hosts allowed to call /api/* from a browser: the canonical site (NEXT_PUBLIC_SITE_URL,
    // default https://exsitu.org), its www and the older exsitu.app hosts, plus localhost in dev.
    const allowedApiOrigins = [
      ...new Set(
        [
          process.env.NEXT_PUBLIC_SITE_URL,
          "https://exsitu.org",
          "https://www.exsitu.org",
          "https://exsitu.app",
          "https://www.exsitu.app",
          isDev ? "http://localhost:3000" : null,
        ].filter(Boolean).map((o) => o.replace(/\/+$/, "")),
      ),
    ]
    return [
      // ── Security headers for all routes ──
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
        ],
      },
      // ── CORS for API routes — our own hosts only (docs/DOMAIN-MIGRATION.md) ──
      // exsitu.org is canonical; exsitu.app keeps serving /api/* during the move, so the
      // browser origin that sent the request is echoed back when it is one of ours.
      // (One rule per origin: a header value cannot list several.)
      ...allowedApiOrigins.map((origin) => ({
        source: "/api/:path*",
        has: [{ type: "header", key: "origin", value: origin }],
        headers: [
          { key: "Access-Control-Allow-Origin", value: origin },
          { key: "Vary", value: "Origin" },
          { key: "Access-Control-Allow-Methods", value: "GET,POST,OPTIONS" },
          {
            key: "Access-Control-Allow-Headers",
            value:
              "X-Requested-With, Accept, Content-Type, Authorization",
          },
        ],
      })),
    ]
  },
  async redirects() {
    return [
      {
        // Safari asks for these paths by name (share sheet, Reading List); the icon is app/apple-icon.png.
        source: "/apple-touch-icon:suffix(-precomposed)?.png",
        destination: "/apple-icon.png",
        permanent: false,
      },
      {
        source: "/research/arc/:slug",
        destination: "/place/:slug",
        permanent: false,
      },
      {
        source: "/research/collection/:slug",
        destination: "/collection/:slug",
        permanent: false,
      },
      {
        // The old object URL: the object page lives at /object/:id now.
        source: "/artifact/:id",
        destination: "/object/:id",
        permanent: true,
      },
      // The list of new collections is part of /collections now.
      { source: "/updates", destination: "/collections", permanent: false },
      { source: "/:locale(de|fr|tr)/updates", destination: "/:locale/collections", permanent: false },
      {
        source: "/research",
        destination: "/",
        permanent: false,
      },
    ]
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

module.exports = require("next-intl/plugin")("./i18n/request.ts")(nextConfig)
