import { siteDisplay } from "./origin-display"

type Listed = { name: string; country: string | null; site?: string | null; count: number }

/** A site or spot of the place list as a row of /places: its name, its link and what it lies in. */
export function listedPlaceRow(r: Listed, placeNames: Record<string, string>, locale: string) {
  const place = r.country ? placeNames[r.country] ?? r.country : null
  const view = { ...(r.country ? { place: r.country } : {}), site: r.site || r.name, ...(r.site ? { precise: r.name } : {}) }
  return {
    key: `${r.country}|${r.site ?? ""}|${r.name}`,
    href: `/?${new URLSearchParams(view)}`,
    name: r.site ? r.name : siteDisplay(r.name, r.country, locale),
    count: r.count,
    more: [r.site ? siteDisplay(r.site, r.country, locale) : null, place].filter(Boolean).join(", "),
  }
}
