import "../globals.css"
import type React from "react"
import type { Metadata, Viewport } from "next"
import { notFound } from "next/navigation"
import { hasLocale, NextIntlClientProvider } from "next-intl"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { routing } from "@/i18n/routing"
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

type Params = Promise<{ locale: string }>

export const generateStaticParams = () => routing.locales.map((locale) => ({ locale }))

export default async function RootLayout({ children, params }: { children: React.ReactNode; params: Params }) {
  const { locale } = await params
  if (!hasLocale(routing.locales, locale)) notFound()
  setRequestLocale(locale)
  return (
    <html lang={locale} className={notoSansMono.variable} suppressHydrationWarning>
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
          <NextIntlClientProvider>{children}</NextIntlClientProvider>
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

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const t = await getTranslations({ locale: (await params).locale, namespace: "meta" })
  const description = t("description")
  return {
    metadataBase: new URL(SITE_URL),
    title: MAP_DEFAULT_TITLE,
    description,
    openGraph: { title: MAP_DEFAULT_TITLE, description, url: SITE_URL, siteName: MAP_DEFAULT_TITLE, type: "website", images: [SITE_PREVIEW_IMAGE] },
    // The map image by default; artifacts with a photo show their own.
    twitter: { card: "summary", title: MAP_DEFAULT_TITLE, description, images: [SITE_PREVIEW_IMAGE.url] },
  }
}
