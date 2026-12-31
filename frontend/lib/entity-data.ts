// Server-side reads for the place, collection and object pages (/place, /collection, /object).
import { cache } from "react"
import type { MuseumObject } from "@/types"
import { fetchArcTotals, groupByInstitution, groupByPlace, type Group } from "./arc-index"
import { siteKey } from "./site-key"
import { bySlug } from "./slug"

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

export const placeGroups = cache(async (): Promise<Group[]> => groupByPlace(await fetchArcTotals()))
export const collectionGroups = cache(async (): Promise<Group[]> => groupByInstitution(await fetchArcTotals()))

export async function placeBySlug(slug: string) {
  return bySlug(await placeGroups(), slug)
}
export async function collectionBySlug(slug: string) {
  return bySlug(await collectionGroups(), slug)
}

// A collection holding artifacts from a site; `site` is the spelling its own site page goes by.
type SiteHolder = { name: string; count: number; site: string }
type Site = { name: string; count: number; heldBy: SiteHolder[] }

// The sites of one country; with an institution, only those it holds objects from.
export const placeSites = cache(async (place: string, institution?: string) => {
  const params = new URLSearchParams({ zoom: "4", country: place })
  if (institution) params.set("institution", institution)
  try {
    const res = await fetch(`${API_BASE}/museum-objects/geospatial?${params}`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(6000) })
    if (!res.ok) return []
    const { data } = await res.json()
    const sites = new Map<string, Site>()
    const countryKey = siteKey(place)
    for (const arc of data ?? []) {
      const name = (arc.place_name_normalized || arc.place_name || "").trim()
      const key = siteKey(name)
      if (!key || key === countryKey) continue
      const site: Site = sites.get(key) ?? { name, count: 0, heldBy: [] }
      const count = Number(arc.object_count) || 0
      site.count += count
      const holder = site.heldBy.find((h) => h.name === arc.institution_name)
      if (holder) holder.count += count
      else if (arc.institution_name) site.heldBy.push({ name: arc.institution_name, count, site: name })
      sites.set(key, site)
    }
    for (const site of sites.values()) site.heldBy.sort((a, b) => b.count - a.count)
    return [...sites.values()].sort((a, b) => b.count - a.count)
  } catch {
    return []
  }
})

// Every site, or every spot inside a site, with its place: most artifacts first.
export type PlaceRow = { name: string; country: string | null; site?: string | null; count: number }
export const placeList = cache(async (level: "sites" | "spots"): Promise<PlaceRow[]> => {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/place-list?level=${level}`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(10000) })
    if (!res.ok) return []
    const { data } = await res.json()
    return Array.isArray(data) ? (data as PlaceRow[]).sort((a, b) => b.count - a.count) : []
  } catch {
    return []
  }
})

// "Rijksmuseum, Weltmuseum Wien, Victoria and Albert Museum +1", for page descriptions.
export function firstNames(related: { name: string }[]) {
  const shown = related.slice(0, 3).map((r) => r.name).join(", ")
  return related.length > 3 ? `${shown} +${related.length - 3}` : shown
}

export async function fetchEntityArtifacts(view: { place?: string; site?: string; institution?: string }, page: number) {
  const params = new URLSearchParams({ page: String(page), pageSize: "24" })
  if (view.place) params.set("country", view.place)
  if (view.site) params.set("site", view.site)
  if (view.institution) params.set("institution", view.institution)
  try {
    const res = await fetch(`${API_BASE}/museum-objects/by-country?${params}`, { next: { revalidate: 600 }, signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const { data, meta } = await res.json()
    if (!Array.isArray(data)) return null
    return { objects: data as MuseumObject[], pageCount: Number(meta?.pagination?.pageCount) || 0 }
  } catch {
    return null
  }
}

export type ObjectResult = { status: "ok"; object: MuseumObject } | { status: "missing" } | { status: "error" }

// Only a 404 means the object does not exist; any other failure (API down) is "error",
// which the page shows as unavailable rather than as a permanent 404.
export const fetchObject = cache(async (id: string): Promise<ObjectResult> => {
  if (!/^\d+$/.test(id)) return { status: "missing" }
  try {
    const res = await fetch(`${API_BASE}/museum-objects/${id}?populate=*`, { next: { revalidate: 600 }, signal: AbortSignal.timeout(6000) })
    if (res.status === 404) return { status: "missing" }
    if (!res.ok) return { status: "error" }
    const object = (await res.json())?.data as MuseumObject | undefined
    return object?.attributes ? { status: "ok", object } : { status: "error" }
  } catch {
    return { status: "error" }
  }
})

/** Object ids of one institution, in the API's page order (for the sitemap). */
export async function institutionObjectIds(institution: string, page: number, pageSize = 200) {
  const params = new URLSearchParams({ institution, page: String(page), pageSize: String(pageSize) })
  try {
    const res = await fetch(`${API_BASE}/museum-objects/by-country?${params}`, {
      headers: { "User-Agent": "ExSitu/1.0" },
      next: { revalidate: 86400 },
    })
    if (!res.ok) return [] as string[]
    const json = await res.json()
    return ((json.data ?? []) as { id: number | string }[]).map((o) => String(o.id))
  } catch {
    return [] as string[]
  }
}

/** Per-institution object totals, for splitting the sitemap. */
export async function institutionTotals(): Promise<{ name: string; total: number }[]> {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/resolver-stats`, { next: { revalidate: 86400 } })
    if (!res.ok) return []
    const json = await res.json()
    return (json.institutions ?? [])
      .map((i: { name: string; totalObjects: number }) => ({ name: i.name, total: Number(i.totalObjects) || 0 }))
      .filter((i: { name: string; total: number }) => i.name && i.total > 0)
      .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

export const OBJECTS_PER_SITEMAP = 40000

type ObjectIdsPage = { total: number; ids: number[] }

async function objectIdsPage(offset: number, limit: number): Promise<ObjectIdsPage> {
  try {
    const res = await fetch(`${API_BASE}/linked-data/object-ids?offset=${offset}&limit=${limit}`, { next: { revalidate: 86400 } })
    if (!res.ok) return { total: 0, ids: [] }
    const json = await res.json()
    return { total: Number(json.total) || 0, ids: Array.isArray(json.ids) ? json.ids : [] }
  } catch {
    return { total: 0, ids: [] }
  }
}

export async function objectSitemapCount(): Promise<number> {
  const { total } = await objectIdsPage(0, 1)
  return Math.ceil(total / OBJECTS_PER_SITEMAP)
}

export async function objectIdsInRange(start: number, end: number): Promise<string[]> {
  const { ids } = await objectIdsPage(start, end - start)
  return ids.map(String)
}
