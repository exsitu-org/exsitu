import "./globals.css"
import type React from "react"
import type { Viewport } from "next"
import ClientMapLibreCSS from "@/components/client-maplibre-css"
import AnalyticsScript from "@/components/analytics-script"
import { Noto_Sans_Mono } from "next/font/google"
import { SITE_URL } from "@/lib/site"
import { MAP_DEFAULT_TITLE, SITE_PREVIEW_IMAGE } from "@/lib/map-title"

// The map labels are Noto Sans Mono Regular (lib/protomaps-dark-style.ts); the
// interface uses the same open-licence (OFL) font, served from this site.
const notoSansMono = Noto_Sans_Mono({
  weight: "400",
  subsets: ["latin", "latin-ext", "greek", "cyrillic"],
  display: "swap",
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={notoSansMono.variable} suppressHydrationWarning>
      <head>
        {/* Tells Google the site's name; without it the result header falls back to the domain ("exsitu.org"). */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "exsitu",
              url: `${SITE_URL}/`,
            }),
          }}
        />
        {/* The reader's Light/Dark choice (components/minimal/access.tsx) before the first paint, so the page never flashes. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=(JSON.parse(localStorage.getItem('exsitu-access')||'null')||{}).theme;if(t==='light'||t==='dark')document.documentElement.setAttribute('data-fd-theme',t)}catch(e){}`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                var observer = new MutationObserver(function(mutations) {
                  mutations.forEach(function(m) {
                    if (m.type === 'attributes' && m.attributeName === 'bis_skin_checked') {
                      m.target.removeAttribute('bis_skin_checked');
                    }
                  });
                });
                observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['bis_skin_checked'] });
              })();
            `,
          }}
        />
      </head>
      <body suppressHydrationWarning>
        <div className="app-root">
          <ClientMapLibreCSS />
          {children}
        </div>
        <AnalyticsScript />
      </body>
    </html>
  )
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0b" },
  ],
}

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: MAP_DEFAULT_TITLE,
  description: 'exsitu is an open-source spatial index that maps cultural artifacts from where they were made or found to the institution that holds them today.',
  openGraph: {
    title: MAP_DEFAULT_TITLE,
    description: 'exsitu is an open-source spatial index that maps cultural artifacts from where they were made or found to the institution that holds them today.',
    url: SITE_URL,
    siteName: MAP_DEFAULT_TITLE,
    type: 'website',
    images: [SITE_PREVIEW_IMAGE],
  },
  // The map image by default; artifacts with a photo show their own.
  twitter: {
    card: 'summary',
    title: MAP_DEFAULT_TITLE,
    description: 'exsitu is an open-source spatial index that maps cultural artifacts from where they were made or found to the institution that holds them today.',
    images: [SITE_PREVIEW_IMAGE.url],
  },
};
