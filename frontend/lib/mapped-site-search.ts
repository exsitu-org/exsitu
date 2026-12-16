import mappedSites from "./mapped-site-names.json"
import { loosePlaceKey } from "./origin-display"

const sites = Object.entries(mappedSites).flatMap(([country, names]) => names.map((site) => ({
  country, site, key: loosePlaceKey(site),
})))

/** Global fallback for mapped sites when the upstream spelling search is narrower. */
export function findMappedSites(query: string, limit = 12) {
  const key = loosePlaceKey(query)
  if (key.length < 2) return []
  const exact = []
  const prefix = []
  const words = []
  const tokens = key.split(" ")
  for (const site of sites) {
    if (site.key === key) exact.push(site)
    else if (site.key.startsWith(key)) prefix.push(site)
    else if (tokens.every((token) => site.key.includes(token))) words.push(site)
  }
  return [...exact, ...prefix, ...words].slice(0, limit)
}
