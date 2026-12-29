import { type NextRequest, NextResponse } from "next/server"

// All sites, or all precise places inside sites, for the Group display (site-arcs, spot-arcs:
// their arcs for the map), cached briefly.
const cache: Map<string, { data: unknown; timestamp: number }> = new Map()
const CACHE_DURATION = 5 * 60 * 1000

export async function GET(request: NextRequest) {
  const rawUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  if (!rawUrl) return NextResponse.json({ error: "API_BASE_URL is not configured" }, { status: 500 })
  const sp = request.nextUrl.searchParams
  const level = sp.get("level")
  if (level !== "sites" && level !== "spots" && level !== "site-arcs" && level !== "spot-arcs") return NextResponse.json({ error: "level must be sites, spots, site-arcs or spot-arcs" }, { status: 400 })
  const params = new URLSearchParams({ level })
  const institution = sp.get("institution")
  if (institution && institution.length <= 200) params.set("institution", institution)
  // The words typed in Search narrow the map's arcs
  const q = sp.get("q")?.trim()
  if (q && level.endsWith("-arcs")) params.set("q", q.slice(0, 100))
  // Time and Acquisition year picks (integer years or "true"), and the images filter ("open,none")
  for (const k of ["dateStart", "dateEnd", "undated", "acqDateStart", "acqDateEnd", "acqUndated", "images"]) {
    const v = sp.get(k); if (v && (k === "images" ? /^[a-z,]{1,40}$/ : /^(-?\d{1,5}|true)$/).test(v)) params.set(k, v)
  }
  const key = params.toString()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.timestamp < CACHE_DURATION) return NextResponse.json(hit.data, { headers: { "X-Cache": "HIT" } })
  // Node 18 undici resolves "localhost" to IPv6 ::1 — Strapi binds IPv4 only
  const apiBaseUrl = rawUrl.replace("://localhost", "://127.0.0.1")
  try {
    const res = await fetch(`${apiBaseUrl}/museum-objects/place-list?${key}`, { cache: "no-store" })
    if (!res.ok) return NextResponse.json({ error: "Could not load places" }, { status: 502 })
    const data = await res.json()
    cache.set(key, { data, timestamp: Date.now() })
    return NextResponse.json(data, { headers: { "X-Cache": "MISS" } })
  } catch {
    return NextResponse.json({ error: "Could not load places" }, { status: 502 })
  }
}
