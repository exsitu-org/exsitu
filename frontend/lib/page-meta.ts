import type { Metadata } from "next"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { MAP_DEFAULT_TITLE, SITE_PREVIEW_IMAGE } from "@/lib/map-title"

// Metadata of an info page. A page's openGraph replaces the layout's entirely, so the
// whole block (url, siteName, type, image) is repeated here.
export function pageMeta({ title, description, path, locale }: { title: string; description: string; path: string; locale: string }): Metadata {
  const url = localeUrl(path, locale)
  return {
    title,
    description,
    alternates: localeAlternates(path, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [SITE_PREVIEW_IMAGE] },
    twitter: { card: "summary", title, description, images: [SITE_PREVIEW_IMAGE.url] },
  }
}
