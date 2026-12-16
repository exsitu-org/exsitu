import { countryDisplay, siteDisplay } from "./origin-display"

// The map with nothing picked: the title search results, tabs and link previews show.
export const MAP_DEFAULT_TITLE = "exsitu"

// A picked view's title in tabs, search results and link previews: "Palestine — exsitu".
export const withSiteName = (title: string) => `${title} — ${MAP_DEFAULT_TITLE}`

// Link-preview image for pages without a preview of their own.
export const SITE_PREVIEW_IMAGE = {
  url: "/og-image.jpg?v=4",
  width: 300,
  height: 300,
  alt: "exsitu logo",
}

const PREVIEW_VERSION = "5"

// Link-preview image for a place or museum view: its objects as a grid (app/og/route.tsx).
export function mapPreviewImage(view: { place?: string; site?: string; precise?: string; institution?: string }, locale = "en") {
  const params = new URLSearchParams({ v: PREVIEW_VERSION })
  for (const [key, value] of Object.entries(view)) if (value) params.set(key, value)
  if (locale !== "en") params.set("locale", locale)
  const title = mapTitle(view, locale)
  return { url: `/og?${params}`, width: 1200, height: 630, alt: title ? (locale === "en" ? `Artifacts from ${title}` : title) : SITE_PREVIEW_IMAGE.alt }
}

export function objectPreviewImage(id: string, label: string, locale = "en") {
  const params = new URLSearchParams({ v: PREVIEW_VERSION, object: id })
  if (locale !== "en") params.set("locale", locale)
  return { url: `/og?${params}`, width: 1200, height: 630, alt: label }
}

// Browser tab / share title for a map view. Used for the server-rendered metadata
// (app/[locale]/(site)/page.tsx).
export function mapTitle({ place, site, precise, institution }: {
  place?: string | null
  site?: string | null
  precise?: string | null
  institution?: string | null
}, locale = "en"): string | null {
  // Several picked sites are joined with "|"; the country names them better.
  const oneSite = site && !site.includes("|") ? site : null
  const from = (oneSite && precise) || (oneSite && siteDisplay(oneSite, place, locale)) || (place && countryDisplay(place, locale))
  if (from && institution) return `${from} · ${institution}`
  return from || institution || null
}
