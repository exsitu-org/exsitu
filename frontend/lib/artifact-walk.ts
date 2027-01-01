import { displayImageUrl } from "./image-src"
import { isWithdrawn } from "./withdrawn"
import type { MuseumObject } from "@/types"

// The list on a place or collection page an artifact was opened from, kept for this tab, so the
// artifact's own page can step to its neighbours and lead back to where the reader was.
export type ArtifactWalk = {
  path: string
  view: { place?: string; site?: string; institution?: string }
  pageCount: number
  /** In the order the page shows them, each with the page it is on; whole pages, without gaps. */
  items: { id: string; page: number }[]
}

const KEY = "exsitu.walk"

export function saveWalk(walk: ArtifactWalk): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify(walk)) } catch { /* storage can be blocked */ }
}

export function readWalk(): ArtifactWalk | null {
  try {
    const walk = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null")
    return walk?.path && Array.isArray(walk.items) ? walk : null
  } catch { return null }
}

/** The artifacts with a picture first, as the list shows them. */
export function listOrder(objects: MuseumObject[]): string[] {
  const pictured = (o: MuseumObject) => !isWithdrawn(o) && !!displayImageUrl(o.attributes.img_url)
  return [...objects.filter(pictured), ...objects.filter((o) => !pictured(o))].map((o) => String(o.id))
}

export function withPage(walk: ArtifactWalk, page: number, ids: string[]): ArtifactWalk {
  const known = new Set(walk.items.map((i) => i.id))
  const added = ids.filter((id) => !known.has(id)).map((id) => ({ id, page }))
  return { ...walk, items: page < walk.items[0].page ? [...added, ...walk.items] : [...walk.items, ...added] }
}

/** Where an artifact stands in the list; null when it is not in it. */
export function stepsFrom(walk: ArtifactWalk, id: string) {
  const at = walk.items.findIndex((i) => i.id === id)
  if (at < 0) return null
  const { page } = walk.items[at]
  const previous = walk.items[at - 1]?.id ?? null
  const next = walk.items[at + 1]?.id ?? null
  return {
    back: `${walk.path}${page > 1 ? `?page=${page}` : ""}#artifact-${id}`,
    previous,
    next,
    // The page of the list to read before the neighbour is known.
    missing: !next && page < walk.pageCount ? page + 1 : !previous && page > 1 ? page - 1 : null,
  }
}

export async function fetchWalkPage(walk: ArtifactWalk, page: number): Promise<string[] | null> {
  const params = new URLSearchParams({ page: String(page), pageSize: "24" })
  if (walk.view.place) params.set("country", walk.view.place)
  if (walk.view.site) params.set("site", walk.view.site)
  if (walk.view.institution) params.set("institution", walk.view.institution)
  try {
    const res = await fetch(`/api/proxy/by-country?${params}`)
    if (!res.ok) return null
    const { data } = await res.json()
    return Array.isArray(data) ? listOrder(data) : null
  } catch { return null }
}
