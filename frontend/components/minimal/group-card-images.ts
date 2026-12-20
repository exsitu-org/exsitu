import type { MuseumObject } from "../../types"
import { fetchObjectsByCountry } from "../../lib/api"
import type { EraDateFilters } from "../../lib/era-buckets"
import { displayImageUrl } from "../../lib/image-src"
import { isLouvreSoughtCard } from "../../lib/louvre-image"

// A group listed outside its parent (Sites, Spots) carries its own country and site.
export type Group = { name: string; count: number; label?: string; country?: string; site?: string }

export const MOSAIC_IMAGES = 7

// Keep the mosaic from filling up with different photographs of the same inventory series.
function series(inv: string | null | undefined): string {
  const parts = (inv ?? "").replace(/\(.*?\)/g, " ").trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ""
  if (parts.length === 1) return parts[0].replace(/\.[^.]*$/, "")
  return `${parts[0]} ${parts[1].replace(/\.\d+[a-z]?$/i, "")}`
}

export async function cardPhoto(object: MuseumObject): Promise<string | null> {
  const url = displayImageUrl(object.attributes.img_url)
  return (await isLouvreSoughtCard(url)) ? null : url
}

export async function loadCardImages(group: Group, dates: EraDateFilters, institution: string | undefined, country: string | null, site?: string): Promise<{ urls: string[]; first: MuseumObject | null }> {
  const selectedCountry = country ?? group.name
  const selectedSite = site ?? (country ? group.name : undefined)
  const selectedPrecise = site ? group.name : undefined
  // The endpoint sorts images first. Include records without images so a singleton
  // always has its inventory number and can open its record.
  const { objects } = await fetchObjectsByCountry(selectedCountry, 1, group.count === 1 ? 1 : 40, selectedSite, institution, false, dates, selectedPrecise)
  const first = objects[0] ?? null
  const seen = new Set<string>()
  const urls: string[] = []
  const rest: string[] = []
  const photos = await Promise.all(objects.map(cardPhoto))
  for (const [i, url] of photos.entries()) {
    if (!url || urls.includes(url) || rest.includes(url)) continue
    const key = series(objects[i].attributes.inventory_number)
    if (key && seen.has(key)) {
      rest.push(url)
      continue
    }
    if (key) seen.add(key)
    urls.push(url)
    if (urls.length === MOSAIC_IMAGES) break
  }
  return { urls: [...urls, ...rest].slice(0, MOSAIC_IMAGES), first }
}
