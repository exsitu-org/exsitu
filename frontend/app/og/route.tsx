import { getTranslations } from "next-intl/server"

import { hasLocale } from "next-intl"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { ImageResponse } from "next/og"
import { type NextRequest } from "next/server"
import sharp from "sharp"
import { LogoLower } from "@/components/minimal/logo"
import { inkFor, STRIP, stripFor } from "@/components/minimal/palette"
import { fetchArcTotals, findGroup, groupByPlace } from "@/lib/arc-index"
import { fetchObject } from "@/lib/entity-data"
import { mayBeOpen, openImageCredit } from "@/lib/image-rights"
import { displayImage, LARGE_WIDTH, resolveImageSrc, THUMB_WIDTH } from "@/lib/image-src"
import { routing } from "@/i18n/routing"
import { mapTitle } from "@/lib/map-title"
import { mixForPreview } from "@/lib/preview-mix"
import { fetchAllowedImage, isAllowedImageUrl } from "@/lib/remote-image-url"
import { isWithdrawn } from "@/lib/withdrawn"

// Link-preview image for a place or museum view of the map (/og?place=Egypt&site=Luxor):
// The site's wordmark and colour scale frame a collage of openly licensed images.
// With no usable images, the card shows a square field in one of the strip colours, as the
// record itself does.

export const runtime = "nodejs"

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")
const W = 1200
const H = 630
const TOP = 106
const BOTTOM = 50
const SIDE = 24
const STRIP_WIDTH = 8
const COLLAGE_WIDTH = W - 2 * STRIP_WIDTH
// Link-preview crawlers give up after a few seconds (X shows no card at all, and keeps that
// for the link): images not loaded by then are left out.
const IMAGE_BUDGET_MS = 2000
const PARAMS = ["place", "site", "precise", "institution"] as const

type Obj = {
  img_url: string | null
  institution_name: string | null
  image_rights: string | null
  inventory_number?: string | null
  place_name_normalized?: string | null
  source_withdrawn?: boolean
}

const cache = new Map<string, { body: Buffer; at: number }>()
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CACHE_ENTRIES = 100
const rendering = new Map<string, Promise<Buffer | null>>()

const jpeg = (body: Buffer, maxAge = 86400) =>
  new Response(new Uint8Array(body), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": `public, max-age=${maxAge}` },
  })

async function frame(title: string, credit = "", field?: { colour: string; label: string }) {
  return Buffer.from(await new ImageResponse(
    (
      <div style={{ display: "flex", width: W, height: H, position: "relative" }}>
        <div style={{ display: "flex", flexDirection: "column", width: STRIP_WIDTH, height: H }}>
          {STRIP.map((color) => <div key={color} style={{ display: "flex", flex: 1, backgroundColor: color }} />)}
        </div>
        <div style={{ display: "flex", position: "absolute", top: 21, left: SIDE, right: SIDE, flexDirection: "column", alignItems: "center", gap: 9, color: "#0b0b0b" }}>
          <LogoLower width={161} height={38} />
          <span style={{ fontSize: title.length > 72 ? 16 : 19, textAlign: "center", color: "#4b4b4b" }}>{title}</span>
        </div>
        {field && <div style={{ display: "flex", position: "absolute", left: STRIP_WIDTH, right: 0, top: TOP, bottom: 0, alignItems: "center", justifyContent: "center", padding: 48, textAlign: "center", fontSize: field.label.length > 40 ? 32 : 52, backgroundColor: field.colour, color: inkFor(field.colour) }}>{field.label}</div>}
        {credit && <div style={{ display: "flex", position: "absolute", left: SIDE, right: SIDE, bottom: 13, justifyContent: "center", textAlign: "center", fontSize: 12, color: "#555" }}>{credit}</div>}
      </div>
    ),
    { width: W, height: H },
  ).arrayBuffer())
}

async function fallback(title: string, colourKey: string) {
  // No picture that may be shown here (none, not openly licensed, or not loaded in time): the
  // field takes the colour the record or group has on the site.
  return jpeg(await sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } })
    .composite([{ input: await frame(title, "", { colour: stripFor(colourKey), label: title }), left: 0, top: 0 }])
    .jpeg({ quality: 88 }).toBuffer(), 60)
}

async function fetchPage(q: Record<string, string>, page: number, pageSize = 100) {
  const params = new URLSearchParams({ onlyWithImages: "true", pageSize: String(pageSize), page: String(page) })
  if (q.place) params.set("country", q.place)
  if (q.site) params.set("site", q.site)
  if (q.precise) params.set("precise", q.precise)
  if (q.institution) params.set("institution", q.institution)
  const res = await fetch(`${API_BASE}/museum-objects/by-country?${params}`, {
    headers: { "User-Agent": "ExSitu/1.0" },
    signal: AbortSignal.timeout(3000),
    cache: "no-store",
  })
  if (!res.ok) return { objects: [] as Obj[], pageCount: 0 }
  const json = await res.json()
  return {
    objects: (json.data ?? []).map((o: { attributes?: Obj }) => o.attributes ?? o) as Obj[],
    pageCount: Number(json.meta?.pagination?.pageCount) || 1,
  }
}

// The list comes grouped by import: sample across it.
async function samplePages(q: Record<string, string>): Promise<Obj[]> {
  const first = await fetchPage(q, 1)
  const more = [...new Set([0.25, 0.5, 0.75, 0.93].map((f) => Math.max(2, Math.round(first.pageCount * f))))]
    .filter((p) => p <= first.pageCount)
  const rest = await Promise.allSettled(more.map((p) => fetchPage(q, p)))
  return [first, ...rest.flatMap((p) => p.status === "fulfilled" ? [p.value] : [])].flatMap((p) => p.objects)
}

// A place's largest museum can have no openly licensed image and fill almost every page, so
// each of the other museums holding from there is asked as well: its first and a middle page.
async function sampleMuseums(q: Record<string, string>): Promise<Obj[]> {
  const group = findGroup(groupByPlace(await fetchArcTotals()), q.place)
  const museums = (group?.related ?? []).map((r) => r.name).filter(mayBeOpen).slice(0, 8)
  const samples = await Promise.allSettled(museums.map(async (institution) => {
    const query = { ...q, institution }
    const first = await fetchPage(query, 1, 30)
    if (first.pageCount < 2) return first.objects
    const middle = await fetchPage(query, Math.ceil(first.pageCount / 2), 30).catch(() => null)
    return [...first.objects, ...(middle?.objects ?? [])]
  }))
  return samples.flatMap((s) => s.status === "fulfilled" ? s.value : [])
}

async function fetchObjects(q: Record<string, string>): Promise<Obj[]> {
  const [pages, museums] = await Promise.all([
    samplePages(q),
    q.place && !q.institution ? sampleMuseums(q) : Promise.resolve([]),
  ])
  return mixForPreview([...museums, ...pages])
}

// An object's image, scaled down to at most the preview's size.
async function loadImage(src: string, width: number): Promise<Buffer | null> {
  // resolveImageSrc picks a web-sized rendition; proxied hosts come back as our own
  // /api/proxy/img path, so fetch those from the museum directly.
  const resolved = resolveImageSrc(src, width)
  const url = resolved.startsWith("/api/proxy/img") ? src : resolved
  if (!isAllowedImageUrl(url)) return null
  try {
    const res = await fetchAllowedImage(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(IMAGE_BUDGET_MS),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ExSitu/1.0; +https://exsitu.org)",
        "Referer": new URL(url).origin + "/",
      },
    })
    if (!res.ok) return null
    return await sharp(Buffer.from(await res.arrayBuffer())).rotate()
      .resize(W, H, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer()
  } catch {
    return null
  }
}

async function render(objects: Obj[], title: string, width: number, creditLabel: string): Promise<Buffer | null> {
  const seen = new Set<string>()
  const candidates = objects
    .flatMap((o) => {
      const photo = displayImage(o.img_url, o.image_rights)
      if (o.source_withdrawn || !photo || seen.has(photo.url)) return []
      const credit = openImageCredit(o.institution_name ?? "", photo.rights)
      if (!credit) return []
      seen.add(photo.url)
      return [{ url: photo.url, credit }]
    })
    .slice(0, 36)
  if (candidates.length === 0) return null

  // Pick the layout the loaded images fill.
  const loaded = (await Promise.all(candidates.map(async (c) => ({ ...c, img: await loadImage(c.url, width) }))))
    .filter((c): c is typeof c & { img: Buffer } => c.img !== null)
  const [cols, rows] = loaded.length >= 8 ? [4, 2] : loaded.length >= 4 ? [2, 2] : [loaded.length, 1]
  if (!cols) return null
  const shown = loaded.slice(0, cols * rows)

  const cw = Math.floor(COLLAGE_WIDTH / cols)
  const ch = Math.floor((H - TOP - BOTTOM) / rows)
  const fit = rows === 2 ? "cover" : "contain"
  const tiles = await Promise.all(shown.map(async (c, i) => {
    const input = await sharp(c.img).resize(cw, ch, { fit, background: "#ffffff" }).toBuffer()
    return { input, left: STRIP_WIDTH + (i % cols) * cw, top: TOP + Math.floor(i / cols) * ch }
  }))

  const credits = new Set(shown.map(({ credit }) => `${credit.name} (${credit.licence})`))
  const credit = `${creditLabel}: ${[...credits].join(" · ")}`
  return sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } })
    .composite([...tiles, { input: await frame(title, credit), left: 0, top: 0 }])
    .jpeg({ quality: 88 })
    .toBuffer()
}

export async function GET(request: NextRequest) {
  const requestedLocale = request.nextUrl.searchParams.get("locale")
  const locale = hasLocale(routing.locales, requestedLocale) ? requestedLocale : "en"
  const objectId = request.nextUrl.searchParams.get("object")
  const q: Record<string, string> = {}
  for (const key of PARAMS) {
    const value = request.nextUrl.searchParams.get(key)?.trim()
    if (value && value.length <= 200) q[key] = value
  }
  const objectRequest = objectId !== null && /^\d{1,15}$/.test(objectId)
  const viewTitle = mapTitle(q, locale)
  if (!objectRequest && ((!q.place && !q.institution) || !viewTitle)) {
    return jpeg(await readFile(path.join(process.cwd(), "public/og-image.jpg")))
  }

  const key = `${locale}:${objectRequest ? `object:${objectId}` : JSON.stringify(q)}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return jpeg(hit.body)

  const result = objectRequest ? await fetchObject(objectId) : null
  if (result?.status === "missing") return new Response(null, { status: 404 })
  const attributes = result?.status === "ok" && !isWithdrawn(result.object) ? result.object.attributes : null
  const t = await getTranslations({ locale })
  const title = objectRequest ? attributes?.inventory_number?.trim() || t("record.artifactNumber", { id: objectId }) : viewTitle!
  // Crawlers often ask for the same image several times at once: render it once.
  let pending = rendering.get(key)
  if (!pending) {
    const objects = objectRequest ? Promise.resolve(attributes ? [{
      img_url: attributes.img_url ?? null,
      institution_name: attributes.institution_name,
      image_rights: attributes.image_rights ?? null,
    }] : []) : fetchObjects(q)
    pending = objects.then((rows) => render(rows, title, objectRequest ? LARGE_WIDTH : THUMB_WIDTH, t("meta.imageCredit")))
      .catch((err) => {
        console.error("[og] render failed", err)
        return null
      })
      .then((body) => {
        rendering.delete(key)
        if (body) {
          if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
          cache.set(key, { body, at: Date.now() })
        }
        return body
      })
    rendering.set(key, pending)
  }
  const body = await pending
  // The same key as the record's own colour field (components/minimal/record.tsx).
  return body ? jpeg(body) : fallback(title, objectRequest && !attributes?.inventory_number?.trim() ? objectId : title)
}
