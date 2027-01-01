import type en from "@/messages/en.json"
import { countryDisplay, siteDisplay } from "./origin-display"
// Exports of a filtered set of artifacts (CSV, JSON, Markdown). The columns, the
// Markdown layout and the "source: exsitu (host)" header follow the map's object
// feed's Export (components/minimal) so a file looks the same wherever it was made.
import { SITE_HOST, SITE_URL } from "./site"
import type { MuseumObject } from "@/types"

export const EXPORT_ROW_CAP = 5000

export type ExportScope = { territory?: string | null; site?: string | null; institution?: string | null; period?: string | null }
type Attrs = MuseumObject["attributes"] & {
  object_date?: string | null
  acquisition_year?: number | null
  date?: string | null
  year?: string | number | null
  time?: Array<{ time_name?: string | null; time_start?: string | null; time_end?: string | null }> | null
}

const attrsOf = (o: MuseumObject) => o.attributes as Attrs

const mostSpecificPlace = (value?: string | null) => {
  if (!value) return "Unknown"
  const first = value.split(",").map((p) => p.trim()).find(Boolean)
  return first || value.trim() || "Unknown"
}

const comparable = (value?: string | number | null) =>
  String(value ?? "").trim().toLowerCase().replace(/[?.,;:]+$/g, "").replace(/\s+/g, " ")

const hasCountryOnlyOrigin = (o: MuseumObject) => {
  const a = attrsOf(o)
  const place = comparable(a.place_name)
  const city = comparable(a.city_en)
  const country = comparable(a.country_en || a.country)
  if (!country) return false
  return !(place && place !== country) && !(city && city !== country)
}

const artifactDate = (o: MuseumObject) => {
  const a = attrsOf(o)
  const t = a.time?.[0]
  if (t) {
    const name = t.time_name?.trim()
    const start = t.time_start?.trim()
    const end = t.time_end?.trim()
    if (name) return name
    if (start && end) return `${start}-${end}`
    if (start) return start
    if (end) return end
  }
  return String(a.object_date || a.date || a.year || "?").trim() || "?"
}

const hasRecordedDate = (o: MuseumObject) => {
  const a = attrsOf(o)
  const t = a.time?.[0]
  return [t?.time_name, t?.time_start, t?.time_end, a.object_date, a.date, a.year].some((v) => {
    const n = comparable(v)
    return Boolean(n) && !["?", "unknown", "undated", "n.d", "n.d."].includes(n)
  })
}

// Series = leading letter prefix, e.g. "ÄM 2303" → "ÄM".
const inventorySeries = (inv?: string | null) =>
  String(inv || "").trim().match(/^[^\d\s.,/-]+(?:\s+[^\d\s.,/-]+)*/u)?.[0]?.trim() || null

const mdCell = (value?: string | number | null) =>
  String(value ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ").trim() || "—"

const coord = (v?: number | null) => (typeof v !== "number" || Number.isNaN(v) ? "—" : v.toFixed(4))

export function exportFilename(ext: string, scope: ExportScope, includeSite = false) {
  const slug = (s?: string | null) => (s || "").toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "") || "all"
  const site = slug(scope.site)
  const parts = ["exsitu", slug(scope.territory)]
  if (scope.institution) parts.push(slug(scope.institution))
  if (includeSite || site !== "all") parts.push(site)
  parts.push(new Date().toISOString().split("T")[0])
  return `${parts.join("-")}.${ext}`
}

export function buildCsv(all: MuseumObject[]) {
  const headers = [
    "id", "inventory_number", "place_name", "time", "object_date", "acquisition_year",
    "city_en", "country_en", "institution_name", "institution_place", "institution_city_en",
    "longitude", "latitude", "institution_longitude", "institution_latitude", "source_url", "image_url", "source_read_at",
  ].join(",")
  const esc = (v?: string | null) => `"${(v || "").replace(/"/g, '""')}"`
  const rows = all.map((o) => {
    const a = attrsOf(o)
    return [
      o.id, esc(a.inventory_number), esc(a.place_name), esc(artifactDate(o)), esc(a.object_date), a.acquisition_year ?? "",
      esc(a.city_en), esc(a.country_en), esc(a.institution_name), esc(a.institution_place), esc(a.institution_city_en),
      a.longitude ?? "", a.latitude ?? "", a.institution_longitude ?? "", a.institution_latitude ?? "",
      esc(a.source_link), esc(a.img_url), esc(a.source_read_at),
    ].join(",")
  })
  return [headers, ...rows].join("\n")
}

export function buildJson(all: MuseumObject[]) {
  return JSON.stringify(
    all.map((o) => {
      const a = attrsOf(o)
      return {
        id: o.id, inventory_number: a.inventory_number, place_name: a.place_name,
        object_date: a.object_date || null, acquisition_year: a.acquisition_year || null,
        city_en: a.city_en, country_en: a.country_en,
        institution_name: a.institution_name, institution_place: a.institution_place, institution_city_en: a.institution_city_en,
        longitude: a.longitude, latitude: a.latitude,
        institution_longitude: a.institution_longitude, institution_latitude: a.institution_latitude,
        source_url: a.source_link, image_url: a.img_url, source_read_at: a.source_read_at || null,
      }
    }),
    null,
    2,
  )
}

// GeoJSON: one Point per object at its place of origin (longitude, latitude), with the
// museum's own page as a property. Objects without a point are left out.
export function buildGeoJson(all: MuseumObject[]) {
  const features = all.flatMap((o) => {
    const a = attrsOf(o)
    if (typeof a.longitude !== "number" || typeof a.latitude !== "number") return []
    return [{
      type: "Feature",
      id: o.id,
      geometry: { type: "Point", coordinates: [a.longitude, a.latitude] },
      properties: {
        inventory_number: a.inventory_number, place_name: a.place_name, city_en: a.city_en, country_en: a.country_en,
        object_date: a.object_date || null, institution_name: a.institution_name, institution_place: a.institution_place,
        source_url: a.source_link, source_read_at: a.source_read_at || null, linked_art: `${SITE_URL}/api/linked-data/objects/${o.id}`,
      },
    }]
  })
  return JSON.stringify({ type: "FeatureCollection", features }, null, 2)
}

type MarkdownTranslation = (key: keyof typeof en.markdownExport, values?: Record<string, string | number>) => string

export function buildMarkdown(all: MuseumObject[], scope: ExportScope, t: MarkdownTranslation, locale: string) {
  const exportDate = new Date().toISOString().split("T")[0]
  const territory = scope.territory || "all"
  const site = scope.site || "all"
  const institution = scope.institution || "all"
  const displayTerritory = scope.territory ? countryDisplay(scope.territory, locale) : t("all")
  const displaySite = scope.site ? siteDisplay(scope.site, scope.territory, locale) : t("all")
  const displayInstitution = scope.institution || t("all")
  const total = all.length

  const siteMap = new Map<string, { count: number; lat?: number | null; lng?: number | null; name: string }>()
  for (const o of all) {
    const a = o.attributes
    const key = mostSpecificPlace(a.place_name || a.city_en || a.country_en || a.country || "Unknown")
    const e = siteMap.get(key)
    if (e) {
      e.count++
      if (e.lat == null && typeof a.latitude === "number") e.lat = a.latitude
      if (e.lng == null && typeof a.longitude === "number") e.lng = a.longitude
    } else siteMap.set(key, { count: 1, lat: a.latitude ?? null, lng: a.longitude ?? null, name: key === "Unknown" ? t("unknown") : key })
  }
  const sites = [...siteMap.values()].sort((x, y) => y.count - x.count)
  const recorded = all.filter(hasRecordedDate).length
  const missingPct = total > 0 ? Math.round(((total - recorded) / total) * 100) : 0
  const countryOnly = all.filter(hasCountryOnlyOrigin).length
  const precision = total === 0 ? t("precisionUnknown") : countryOnly === total ? t("precisionCountry") : countryOnly === 0 ? t("precisionCity") : t("precisionMixed")
  const series = [...new Set(all.map((o) => inventorySeries(o.attributes.inventory_number)).filter((v): v is string => Boolean(v)))]
  const sample = all.slice(0, 50)
  const hosts = [...new Set(
    all.map((o) => { try { return new URL(o.attributes.source_link?.trim() || "").hostname } catch { return null } })
      .filter((v): v is string => Boolean(v)),
  )]
  const siteRows = sites.length > 0 ? sites.map((s) => `| ${mdCell(s.name)} | ${coord(s.lat)} | ${coord(s.lng)} | ${s.count} |`) : ["| — | — | — | 0 |"]
  const artifactRows = sample.length > 0
    ? sample.map((o) => {
        const a = o.attributes
        return `| ${[
          mdCell(a.inventory_number || "—"),
          mdCell(mostSpecificPlace(a.place_name || a.city_en || a.country_en || a.country || "—")),
          mdCell(hasRecordedDate(o) ? artifactDate(o) : "—"),
          mdCell(a.institution_name || "—"),
          mdCell(a.source_link || "—"),
        ].join(" | ")} |`
      })
    : ["| — | — | — | — | — |"]

  return [
    "---",
    `source: exsitu (${SITE_HOST})`,
    `export_date: ${exportDate}`,
    `origin_territory: ${territory}`,
    `origin_site: ${site}`,
    `institution: ${institution}`,
    ...(scope.period ? [`period: ${scope.period}`] : []),
    `total_artifacts: ${total}`,
    "---",
    "",
    `# ${displaySite} → ${displayInstitution}`,
    "",
    `## ${t("indexData")}`,
    "",
    "| | |",
    "|---|---|",
    `| ${t("territory")} | ${mdCell(displayTerritory)} |`,
    `| ${t("site")} | ${mdCell(displaySite)} |`,
    `| ${t("holding")} | ${mdCell(displayInstitution)} |`,
    `| ${t("indexed")} | ${total} |`,
    `| ${t("uniqueSites")} | ${sites.length} |`,
    `| ${t("series")} | ${mdCell(series.length > 0 ? series.join(", ") : "—")} |`,
    `| ${t("dated")} | ${recorded} / ${total} |`,
    `| ${t("exportDate")} | ${exportDate} |`,
    "",
    `## ${t("sites")}`,
    "",
    `| ${t("place")} | ${t("lat")} | ${t("lon")} | ${t("artifactsColumn")} |`,
    "|-------|-----|-----|-----------|",
    ...siteRows,
    "",
    total > sample.length ? `## ${t("sample", { sample: sample.length, total })}` : `## ${t("artifacts", { total })}`,
    "",
    `| ${t("inventory")} | ${t("origin")} | ${t("date")} | ${t("institution")} | ${t("source")} |`,
    "|-----------|--------|------|-------------|--------|",
    ...artifactRows,
    "",
    `## ${t("notes")}`,
    "",
    `- ${t("precision")}: ${precision}`,
    `- ${t("dateCoverage", { recorded, total, missing: missingPct })}`,
    "",
    `## ${t("source")}`,
    "",
    `- ${t("platform")}: ${SITE_URL}`,
    `- API: ${SITE_URL}/api/museum-objects/geospatial`,
    "- GitHub: https://github.com/exsitu-org/exsitu",
    `- ${t("institutionalSources", { hosts: mdCell(hosts.length > 0 ? hosts.join(", ") : "—") })}`,
  ].join("\n")
}

export function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8;` })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.style.visibility = "hidden"
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
