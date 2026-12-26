import { CANONICAL_SITE_URL } from "./site"

// The artifact page's facts for search engines (schema.org JSON-LD in the page itself). The
// full record for researchers is the Linked Art document at /api/linked-data/objects/:id.
// Only what the page shows: no title, no people, no picture. A point is given only when the
// record names a place inside the country, never the country's middle.

export type RecordData = {
  id: string | number
  label: string
  inventory: string | null
  origin: string | null
  country: string | null
  /** The record names a place, not just the country. */
  located: boolean
  latitude?: number | null
  longitude?: number | null
  date: string | null
  institution: string | null
  institutionCity: string | null
  sourceUrl: string | null
}

export function recordData(r: RecordData): Record<string, unknown> {
  const url = `${CANONICAL_SITE_URL}/object/${r.id}`
  const point = r.located && typeof r.latitude === "number" && typeof r.longitude === "number"
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    "@id": url,
    url,
    name: r.institution ? `${r.label}, ${r.institution}` : r.label,
    identifier: r.inventory,
    temporal: r.date,
    spatialCoverage: r.origin && {
      "@type": "Place",
      name: r.origin,
      ...(r.country ? { address: { "@type": "PostalAddress", addressCountry: r.country } } : {}),
      ...(point ? { geo: { "@type": "GeoCoordinates", latitude: r.latitude, longitude: r.longitude } } : {}),
    },
    provider: r.institution && {
      "@type": "Museum",
      name: r.institution,
      ...(r.institutionCity ? { address: { "@type": "PostalAddress", addressLocality: r.institutionCity } } : {}),
    },
    isBasedOn: r.sourceUrl,
    isPartOf: { "@type": "WebSite", name: "exsitu", url: `${CANONICAL_SITE_URL}/` },
  }
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined && v !== ""))
}

/** For a script element: "<" can't close it early. */
export const scriptJson = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c")
