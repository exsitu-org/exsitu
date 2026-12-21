// "Cite this": the record is cited as the institution's own object, with exsitu named as the
// index it was found in. Only fields the record already has; nothing is added or interpreted.

import { SITE_URL } from "./site"


export interface CitableArtifact {
  id: string | number
  title?: string | null
  inventory_number?: string | null
  institution_name?: string | null
  place_name?: string | null
  source_link?: string | null
}

const clean = (v?: string | null) => (v ?? "").trim()

function parts(a: CitableArtifact) {
  const inv = clean(a.inventory_number)
  const title = clean(a.title)
  // "As recorded by the institution" is its own wording, not exsitu's English label.
  const origin = clean(a.place_name)
  return {
    label: inv || title || `Artifact ${a.id}`,
    inv,
    title,
    origin,
    institution: clean(a.institution_name),
    source: clean(a.source_link),
    page: `${SITE_URL}/object/${a.id}`,
  }
}

export const accessedOn = (d: Date = new Date()) => d.toISOString().slice(0, 10)

export function citationText(a: CitableArtifact, accessed = accessedOn()): string {
  const p = parts(a)
  return [
    [p.institution, p.inv && `inv. ${p.inv}`].filter(Boolean).join(", ") || p.label,
    p.origin && `Origin as recorded by the institution: ${p.origin}`,
    p.source && `Institution record: ${p.source}`,
    `exsitu index: ${p.page} (accessed ${accessed})`,
  ].filter(Boolean).join(". ") + "."
}

const bibEscape = (s: string) => s.replace(/([&%$#_{}])/g, "\\$1")

export function citationBibtex(a: CitableArtifact, accessed = accessedOn()): string {
  const p = parts(a)
  const fields: [string, string][] = [
    ["title", p.title || p.label],
    ["howpublished", p.page],
    ["organization", p.institution],
    ["number", p.inv],
    ["note", [p.origin && `Origin as recorded: ${p.origin}`, p.source && `Institution record: ${p.source}`].filter(Boolean).join(". ")],
    ["urldate", accessed],
  ]
  return `@misc{exsitu${a.id},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${bibEscape(v)}}`).join(",\n")}\n}`
}

export function citationCslJson(a: CitableArtifact, accessed = accessedOn()) {
  const p = parts(a)
  const [y, m, d] = accessed.split("-").map(Number)
  return {
    id: `exsitu${a.id}`,
    type: "dataset",
    title: p.title || p.label,
    publisher: "exsitu",
    URL: p.page,
    number: p.inv || undefined,
    archive: p.institution || undefined,
    archive_location: p.inv || undefined,
    source: p.source || undefined,
    note: p.origin ? `Origin as recorded: ${p.origin}` : undefined,
    accessed: { "date-parts": [[y, m, d]] },
  }
}

/** A place (or museum) as the feed shows it: its name, address and counts. */
export interface CitablePlace {
  label: string
  url: string
  count: number | null
  collections: string[]
}

const placeCounts = (p: CitablePlace) => [
  p.count !== null && `${p.count.toLocaleString("en")} ${p.count === 1 ? "artifact" : "artifacts"}`,
  p.collections.length > 0 && `in ${p.collections.length === 1 ? "1 collection" : `${p.collections.length} collections`}`,
].filter(Boolean).join(" ")

const placeCollections = (p: CitablePlace) =>
  p.collections.length > 0 && p.collections.length <= 5 ? ` (${p.collections.join("; ")})` : ""

export function placeCitationText(p: CitablePlace, accessed = accessedOn()): string {
  const counts = placeCounts(p)
  return `exsitu. ${p.label}${counts ? `: ${counts}${placeCollections(p)}` : ""}. ${p.url} (accessed ${accessed}).`
}

export function placeCitationBibtex(p: CitablePlace, accessed = accessedOn()): string {
  const key = p.label.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "").slice(0, 40) || "place"
  const fields: [string, string][] = [
    ["title", p.label],
    ["howpublished", `\\url{${p.url}}`],
    ["organization", "exsitu"],
    ["note", [placeCounts(p), placeCollections(p).replace(/^ \((.*)\)$/, "$1")].filter(Boolean).join(". ")],
    ["urldate", accessed],
  ]
  // The address stays as it is inside \url{}; the other fields are escaped.
  return `@misc{exsitu${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${k === "howpublished" ? v : bibEscape(v)}}`).join(",\n")}\n}`
}
