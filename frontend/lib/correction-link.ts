// "Send feedback": a prefilled email to the project address, so nobody needs an account.
// Only data the record already has goes into the message; the sender writes the rest.

import { SITE_URL } from "./site"

export const CONTACT_EMAIL = "contact@exsitu.org"

export interface CorrectionArtifact {
  id: string | number
  title?: string | null
  inventory_number?: string | null
  institution_name?: string | null
  place_name?: string | null
  place_name_normalized?: string | null
  country_en?: string | null
  latitude?: number | null
  longitude?: number | null
  manual_latitude?: number | null
  manual_longitude?: number | null
  geocoding_status?: string | null
  source_link?: string | null
}

const line = (label: string, value: unknown) =>
  `- ${label}: ${value === null || value === undefined || value === "" ? "—" : String(value)}`

export function artifactCorrectionUrl(a: CorrectionArtifact): string {
  const name = a.inventory_number?.trim() || a.title?.trim() || `#${a.id}`
  const lat = a.manual_latitude ?? a.latitude
  const lng = a.manual_longitude ?? a.longitude
  const body = [
    "Artifact",
    line("exsitu", `${SITE_URL}/object/${a.id}`),
    line("Inventory number", a.inventory_number),
    line("Institution", a.institution_name),
    line("Institution record", a.source_link),
    line("Place shown", a.place_name_normalized || a.place_name),
    line("Place as recorded", a.place_name),
    line("Territory", a.country_en),
    // Stored as float4, so 35.0217 comes back as 35.021724700927734; 6 decimals is ~0.1 m.
    line("Coordinates", lat != null && lng != null ? `${+lat.toFixed(6)}, ${+lng.toFixed(6)}` : null),
    line("Geocoding status", a.geocoding_status || "not recorded"),
    "",
    "What is wrong?",
    "",
    "",
    "Source for the correction (link or reference)",
    "",
  ].join("\n")
  return mailtoUrl(`Correction: ${name}${a.institution_name ? ` (${a.institution_name})` : ""}`, body)
}

export function mailtoUrl(subject: string, body: string): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
