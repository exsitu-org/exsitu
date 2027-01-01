// URL slugs for places and collections (/place/egypt, /collection/the-metropolitan-museum-of-art).
// Derived from the stored name, so no table is needed: a page finds its group by comparing slugs.
// Accents are dropped ("Çorum" → "corum"), "&" reads "and", everything else non-alphanumeric
// becomes one hyphen. Two names with the same slug would share a page, so `bySlug` reports
// a clash instead of picking one.
import { storedCountryName } from "./origin-display"

export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** The one item whose name has this slug; undefined when none or when two names collide. */
export function bySlug<T extends { name: string }>(items: T[], slug: string): T | undefined {
  const hits = items.filter((i) => slugify(i.name) === slug)
  return hits.length === 1 ? hits[0] : undefined
}

/** The items that have a page: a slug of their own, shared with no other (see bySlug). */
export function withOwnSlug<T extends { name: string }>(items: T[]): T[] {
  const uses = new Map<string, number>()
  for (const i of items) uses.set(slugify(i.name), (uses.get(slugify(i.name)) ?? 0) + 1)
  return items.filter((i) => slugify(i.name) && uses.get(slugify(i.name)) === 1)
}

/**
 * The address a mis-cased or unslugged place/collection path should lead to:
 * /place/Ethiopia → /place/ethiopia, /collection/Weltmuseum%20Wien → /collection/weltmuseum-wien.
 * Null when the path is not such a page or its slug is already right. Locale prefix is kept.
 */
export function canonicalSlugPath(pathname: string): string | null {
  const m = /^(\/(?:de|fr|tr))?\/(place|collection)\/([^/]+)$/.exec(pathname)
  if (!m) return null
  let name: string
  try { name = decodeURIComponent(m[3]) } catch { return null }
  // /place/turkiye → /place/turkey: the address keeps the stored name.
  const slug = slugify(m[2] === "place" ? storedCountryName(name) : name)
  return slug && slug !== m[3] ? `${m[1] ?? ""}/${m[2]}/${slug}` : null
}
