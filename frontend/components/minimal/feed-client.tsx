"use client"

import { picturesFirst } from "@/lib/pictures-first"
import { objectsAcrossPlaces } from "@/lib/arc-total"
import { IMAGE_USES, imageUse, parseImageUses, type ImageUse } from "@/lib/image-uses"
import { InfoPanel } from "./info-panel"
import { AHEAD, SwipePanel, type SwipeItem } from "@/components/minimal/swipe-panel"
import { inkFor, ratioFor, stripFor } from "./palette"
import { bringForward, loadPicture } from "./image-queue"
import { turnedImageRatio } from "./grid-image-layout"
import { zoomed } from "./zoom-reset"
import { useLocale, useTranslations } from "next-intl"
import { getPathname, Link, useRouter } from "@/i18n/navigation"
import { eraLabel } from "@/lib/era-label"
import type React from "react"
import { flushSync } from "react-dom"
import { ArrowUpRight } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { fetchDateBucketCounts, fetchMuseumObjects, fetchObjectsByCountry, fetchPlaceList, fetchPrecisePlaces, type DateBucket, type ListedPlace, type PlaceLevel, type PrecisePlace } from "@/lib/api"
import { ERA_BUCKETS, eraToDateFilters, type EraBucket, type EraDateFilters, dateParams, hasDates } from "@/lib/era-buckets"
import { SITE_URL } from "@/lib/site"
import { displayObjectDate } from "@/lib/object-date"
import { originFromLabel } from "@/lib/place-label"
import { countryDisplay, countryOriginDisplay, findPlaces, loosePlaceKey, siteDisplay } from "@/lib/origin-display"
import { displayImageUrl, LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { isLouvreSoughtCard } from "@/lib/louvre-image"
import { siteKey } from "@/lib/site-key"
import { OTHER_PLACES } from "@/lib/other-places"
import { PlaceCiteButton } from "@/components/minimal/cite-button"
import { isWithdrawn } from "@/lib/withdrawn"
import { MinimalShell } from "@/components/minimal/shell"
import { LogoLower } from "@/components/minimal/logo"
import dynamic from "next/dynamic"
import { GroupCards, type RestItem } from "@/components/minimal/group-cards"
import { SpinnerMark } from "@/components/ui/spinner"
import { EXPORT_ROW_CAP, buildGeoJson, buildCsv, buildJson, buildMarkdown, exportFilename, triggerDownload } from "@/lib/object-export"
import type { MuseumObject } from "@/types"
import { track } from "@/lib/analytics"

const SplitMap = dynamic(() => import("@/components/minimal/split-map"), { ssr: false })

const PAGE_SIZE = 60
const STALL_MS = 12000 // a tile whose image is still empty after this long moves to the ID row
const FIRST_SCREEN = 8
const SLOW_SKIP_MS = 300
const FIRST_WAIT_MS = 1500 // a batch opens after this long even if a museum server has sent nothing

type OpenRecord = { object: MuseumObject; photo: string | null }
// late: still loading when its batch opened. It shows its inventory number until the picture is in.
type Item = RestItem & { sought: boolean; src?: string; late?: boolean }

// Images at or above this width are shown full size in Column; smaller ones keep their own size.
const FULL_MIN_WIDTH = 700
type Row = { name: string; count: number; label?: string }
// A site (no `site`) or a spot (inside `site`), with its country.
type LevelGroup = Row & { country: string; site?: string; pictures?: number }
type Hit = { id: number; inventory_number: string | null; institution_name: string | null; place_name: string | null; country_en: string | null; source_link: string | null; object_date: string | null; match?: string; img_url?: string | null }
type SubArc = { place_name: string; place_name_normalized?: string; institution_name: string; object_count: number; sample_img_url: string | null }

// List: the database as a table, in the order and wording of the site's own views: the
// object, where it comes from, when, who holds it, and the source first; the rest after.
const LIST_COLUMNS = ["inventory_number", "place_name", "object_date", "institution_name", "source_link", "object_page", "country_en", "city_en", "acquisition_year", "institution_place", "linked_art", "latitude", "longitude", "institution_latitude", "institution_longitude", "img_url", "id"] as const
const LIST_HEADS = {
  inventory_number: "colInventory", place_name: "colFrom", object_date: "colDate", institution_name: "colInstitution", source_link: "colSource", object_page: "colPage",
  country_en: "colCountry", city_en: "colCity", acquisition_year: "colAcquired", institution_place: "colInstitutionCity", linked_art: "colLinkedArt",
  latitude: "colLatitude", longitude: "colLongitude", institution_latitude: "colInstitutionLatitude", institution_longitude: "colInstitutionLongitude",
  img_url: "colImageUrl", id: "colId",
} as const
const URL_COLUMNS: readonly string[] = ["source_link", "object_page", "img_url", "linked_art"]
function cell(o: MuseumObject, col: (typeof LIST_COLUMNS)[number], locale: string) {
  if (col === "object_page") return `${SITE_URL}/object/${o.id}`
  if (col === "linked_art") return `${SITE_URL}/api/linked-data/objects/${o.id}`
  const a = o.attributes as unknown as Record<string, string | number | null | undefined>
  if (col === "place_name") {
    const country = o.attributes.country_en ?? null
    const origin = originFromLabel(o.attributes, locale === "en" ? (name) => siteDisplay(name, country, locale) : undefined)
    return (locale === "en" ? origin : countryOriginDisplay(origin, country, locale)) || "—"
  }
  if (col === "country_en" && o.attributes.country_en) return countryDisplay(o.attributes.country_en, locale)
  if (col === "city_en" && o.attributes.city_en) return siteDisplay(o.attributes.city_en, o.attributes.country_en, locale)
  if (col === "object_date") return displayObjectDate(o.attributes.object_date, locale) || "—"
  const v = col === "id" ? o.id : a[col]
  if (v === null || v === undefined || v === "") return "—"
  if (typeof v === "number" && col.endsWith("itude")) return v.toFixed(4)
  return String(v)
}
function ListView({ items, sentinel, onInfo }: { items: Item[]; sentinel: React.RefObject<HTMLDivElement | null>; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const t = useTranslations("feed")
  const locale = useLocale()
  return (
    <div className="fd-listwrap" tabIndex={0} role="region" aria-label={t("tableLabel")}>
      <table className="fd-list">
        <thead><tr><th>{t("colImage")}</th>{LIST_COLUMNS.map((c) => <th key={c}>{t(LIST_HEADS[c])}</th>)}</tr></thead>
        <tbody>
          {items.map(({ object: o, photo, sought }) => (
            <tr key={o.id} data-artifact={o.id}>
              <td className="fd-thumb">
                {photo && (
                  <a href={o.attributes.source_link ?? undefined} target="_blank" rel="noopener noreferrer" aria-label={o.attributes.inventory_number ?? t("artifact")} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onInfo(o, photo) }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={resolveImageSrc(photo, 160)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = "hidden" }} />
                  </a>
                )}
              </td>
              {LIST_COLUMNS.map((c) => {
                const text = cell(o, c, locale)
                const href = URL_COLUMNS.includes(c) ? text : c === "inventory_number"
                  ? sought ? cell(o, "object_page", locale) : cell(o, "source_link", locale)
                  : null
                return <td key={c}>{href && href !== "—" ? <a href={href} target="_blank" rel="noopener noreferrer">{text}</a> : text}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div ref={sentinel} aria-hidden="true" />
    </div>
  )
}

function Tile({ item, broken, onBroken, selected, onSelect, mapOpen, onInfo }: { item: RestItem & Partial<Pick<Item, "sought" | "src" | "late">>; broken: boolean; onBroken: (id: MuseumObject["id"]) => void; mapOpen: boolean; onInfo: (o: MuseumObject, photo: string | null) => void; selected: boolean; onSelect: (o: MuseumObject, photo: string | null) => void }) {
  const a = item.object.attributes
  const label = [a.title || a.inventory_number, a.institution_name].filter(Boolean).join(", ")
  // No picture (none, or it failed): a card of the same kind in its place in the flow, in a strip colour with the inventory number.
  const blank = !item.photo || !item.ratio || broken
  const number = a.inventory_number || String(item.object.id)
  const colour = stripFor(number)
  const across = turnedImageRatio(item.ratio)
  const r = across ? 1 / across : item.ratio ?? ratioFor(number)
  const photo = blank ? null : item.photo
  // An image that errors, or has not shown anything after a while, turns into such a card.
  const imgRef = useRef<HTMLImageElement>(null)
  // The strip colour fills the tile only until its picture has arrived once; scrolling back never flashes it.
  const [loaded, setLoaded] = useState(false)
  // Cached pictures are already complete on mount; decode() still gives the colour a moment before the fade-in.
  useEffect(() => {
    const el = imgRef.current
    if (el && el.complete && el.naturalWidth > 0) el.decode().catch(() => {}).then(() => setLoaded(true))
    // Safety net: a load event that was missed (Safari, hydration) must never leave a picture hidden behind its colour.
    const t = window.setInterval(() => { const i = imgRef.current; if (i && i.complete && i.naturalWidth > 0) { setLoaded(true); window.clearInterval(t) } }, 400)
    return () => window.clearInterval(t)
  }, [])
  useEffect(() => {
    const el = imgRef.current
    if (!item.ratio || !el || typeof IntersectionObserver === "undefined") return
    let t: ReturnType<typeof setTimeout> | undefined
    // The clock starts only when the tile is on screen (lazy images below the fold are not broken).
    const io = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) {
        if (!t) t = setTimeout(() => { if (!(el.complete && el.naturalWidth > 0)) onBroken(item.object.id) }, STALL_MS)
      } else if (t) { clearTimeout(t); t = undefined }
    })
    io.observe(el)
    return () => { io.disconnect(); if (t) clearTimeout(t) }
  }, [item.ratio, item.object.id, onBroken])
  // A late picture is asked for sooner once its card is in view.
  const cardRef = useRef<HTMLSpanElement>(null)
  const awaited = item.late && !item.ratio && item.photo ? resolveImageSrc(item.photo, LARGE_WIDTH) : null
  useEffect(() => {
    const el = cardRef.current
    if (!awaited || !el) return
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { bringForward(awaited); io.disconnect() } })
    io.observe(el)
    return () => io.disconnect()
  }, [awaited])
  const inner = !blank && item.photo ? (
    <img ref={imgRef} src={item.src ?? resolveImageSrc(item.photo, LARGE_WIDTH)} alt={a.title ?? ""} loading="lazy" decoding="async" style={{ opacity: loaded ? 1 : 0 }} onLoad={() => setLoaded(true)} onError={() => onBroken(item.object.id)} />
  ) : (
    <span ref={cardRef} className="fd-inv">{number}</span>
  )
  // Column: a sharp image fills the column, a small one stays at its own size.
  // Feed pictures differ in width: by a stable hash of the id, landscapes run wide, portraits narrower.
  const pct = (() => { const w = r >= 1 ? [100, 100, 88, 76] : [86, 72, 60, 74]; let h = 3; for (const ch of String(item.object.id)) h = (h * 31 + ch.charCodeAt(0)) | 0; return w[Math.abs(h) % w.length] })()
  const naturalWidth = across && item.ratio ? Math.round(item.width / item.ratio) : item.width
  const nw = `min(${pct}%, ${blank ? 640 : naturalWidth}px)`
  const style = { background: blank ? colour : stripFor(String(item.object.id)), color: blank ? inkFor(colour) : undefined, flexGrow: r, flexBasis: `calc(var(--fd-h) * ${r})`, aspectRatio: String(r), "--fd-nw": nw, "--fd-r": across } as React.CSSProperties
  const cls = `fd-tile${blank ? " fd-blank" : ""}${selected ? " fd-picked" : ""}${across && !blank ? " fd-turned" : ""}`
  // An artifact looked up by its number has its own page here.
  if (blank && item.sought) return <a data-artifact={item.object.id} className={cls} style={style} href={`/object/${item.object.id}`} title={label}>{inner}</a>
  return a.source_link ? (
    <a
      data-artifact={item.object.id}
      className={cls}
      style={style}
      href={a.source_link}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      aria-current={selected ? "true" : undefined}
      onClick={(e) => {
        // A click opens the record; with the map open the map first flies to where it comes from.
        // A modified click always opens the museum's page.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        if (mapOpen && objectPosition(item.object)) onSelect(item.object, photo)
        else onInfo(item.object, photo)
      }}
    >{inner}</a>
  ) : mapOpen && objectPosition(item.object) ? (
    <button type="button" data-artifact={item.object.id} className={cls} style={style} onClick={() => onSelect(item.object, photo)} aria-label={label}>{inner}</button>
  ) : (
    <div data-artifact={item.object.id} className={cls} style={style} title={label}>{inner}</div>
  )
}

function objectPosition(object: MuseumObject) {
  const a = object.attributes
  const lat = a.manual_latitude ?? a.latitude
  const lng = a.manual_longitude ?? a.longitude
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
}

// "All": there is no unfiltered list in the API, so the feed mixes the countries: each batch
// takes ten objects from each of six countries, in a shuffled order, then goes round again.
const MIX_COUNTRIES = 6
/** The cards at equal steps among the pictures, so that they never stand in a block. */
function spread<T>(pictures: T[], cards: T[]): T[] {
  const out: T[] = []
  const step = pictures.length / (cards.length + 1)
  let c = 0
  pictures.forEach((p, i) => {
    out.push(p)
    while (c < cards.length && i + 1 >= Math.round(step * (c + 1))) out.push(cards[c++])
  })
  return [...out, ...cards.slice(c)]
}
const MIX_PER_COUNTRY = 10
// The country level of the index (the arcs the map draws at zoom 1, ~0.5 MB): fetched once per
// date filter and shared. Every list and feed must send the same filter, or they disagree.
type Dates = EraDateFilters
type WorldArc = { place_name: string; institution_name?: string; object_count: number; primary_count?: number; sample_img_url: string | null }
const worldArcs = new Map<string, Promise<WorldArc[]>>()
function loadWorld(dates: Dates): Promise<WorldArc[]> {
  const query = dateParams(dates, new URLSearchParams({ zoom: "1" })).toString()
  let arcs = worldArcs.get(query)
  if (!arcs) {
    arcs = fetch(`/api/proxy/geospatial?${query}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("Could not load places and collections")
        const { data } = await r.json()
        if (!Array.isArray(data)) throw new Error("Invalid places and collections response")
        return data as WorldArc[]
      })
      .catch((error) => { worldArcs.delete(query); throw error })
    worldArcs.set(query, arcs)
  }
  return arcs
}
// The mixed feed's batches, planned ahead as [country, page]: a country drops out once its
// objects run out, so a narrow filter never asks a country that has none.
async function loadPool(dates: Dates): Promise<{ slots: [string, number][]; total: number }> {
  const filtered = hasDates(dates)
  const rows = await loadWorld(dates)
  const m = new Map<string, { count: number; img: boolean }>()
  for (const r of rows) {
    const e = m.get(r.place_name) ?? { count: 0, img: false }
    e.count += r.object_count
    e.img = e.img || !!r.sample_img_url
    m.set(r.place_name, e)
  }
  // Unfiltered, only countries with pictures; a filtered set is shown whole, pictures first.
  const pool = [...m.entries()].filter(([, e]) => filtered || e.img || !dates.images || dates.images.includes("none")).map(([name, e]) => ({ name, ...e }))
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]] }
  pool.sort((a, b) => Number(b.img) - Number(a.img))
  // Unfiltered: three rounds through every country, then it ends.
  const rounds = filtered ? Math.ceil(Math.max(0, ...pool.map((c) => c.count)) / MIX_PER_COUNTRY) : 3
  const slots: [string, number][] = []
  for (let round = 1; round <= rounds; round++) for (const c of pool) if (c.count > (round - 1) * MIX_PER_COUNTRY) slots.push([c.name, round])
  return { slots, total: pool.reduce((n, c) => n + c.count, 0) }
}

const quoted = (words: string) => `“${words.replace(/^["“”]|["“”]$/g, "")}”`

// "Türkei" names one country: its artifacts are shown, not the records that contain the word.
function countryNamed(words: string) {
  if (/^["“]/.test(words)) return null // a phrase in quotation marks is searched as written
  const named = findPlaces(words).filter(({ place, rank }) => !place.site && rank <= 1)
  return named.length === 1 ? named[0].place.country : null
}

// What the words ask the index for: the country they name, otherwise the records that
// contain them, inside the filters. The API knows places in every language ("Kudüs").
function searchScope(words: string, country: string | null, site?: string, precise?: string): { country: string | null; site?: string; precise?: string; words?: string } {
  const named = countryNamed(words)
  if (named) return { country: named }
  return { country, site, precise, words }
}

async function fetchSubArcs(country: string, dates: Dates): Promise<SubArc[]> {
  const params = dateParams(dates, new URLSearchParams({ zoom: "4", country }))
  const res = await fetch(`/api/proxy/geospatial?${params.toString()}`)
  if (!res.ok) throw new Error("Could not load sites and collections")
  const { data } = await res.json()
  if (!Array.isArray(data)) throw new Error("Invalid sites and collections response")
  return data as SubArc[]
}

type RowLevel = { rows: Row[]; active?: string | null; onPick: (name: string) => void; childLevel?: RowLevel; expandedContent?: React.ReactNode }

function SectionRows({ rows, active, onPick, childLevel, expandedContent, nested }: RowLevel & { nested?: boolean }) {
  // The chosen row moves to the top of the scrolling list, so its sites are in view underneath it.
  const activeRow = useRef<HTMLLIElement>(null)
  const locale = useLocale()
  const childCount = childLevel?.rows.length
  useEffect(() => {
    if (!nested && active && childCount) activeRow.current?.scrollIntoView({ block: "start" })
  }, [active, childCount, nested])
  if (rows.length === 0) return null
  return (
    <ul className={nested ? "fd-nested" : undefined}>
      {rows.map((r) => (
        <li key={r.name} ref={active === r.name ? activeRow : undefined}>
          <button type="button" className={active === r.name ? "on" : undefined} aria-expanded={expandedContent !== undefined ? active === r.name : undefined} onClick={() => onPick(r.name)}>
            <span className="fd-lbl" title={r.label ?? r.name}>{r.label ?? r.name}</span>{r.count > 0 && <> <span className="fd-cnt">{r.count.toLocaleString(locale)}</span></>}
          </button>
          {active === r.name && childLevel && <SectionRows {...childLevel} nested />}
          {active === r.name && expandedContent}
        </li>
      ))}
    </ul>
  )
}

function Section(props: RowLevel) {
  if (props.rows.length === 0) return null
  return <div className="fd-sec"><SectionRows {...props} /></div>
}

// An accordion group: a header you open and close, the rows under it.
function Acc({ id, title, meta, open, onToggle, children }: { id: string; title: string; meta?: string; open: boolean; onToggle: (id: string) => void; children: React.ReactNode }) {
  return (
    <div className={`fd-sec fd-acc fd-acc-${id}${open ? " fd-acc-open" : ""}`}>
      <button type="button" className="fd-head" aria-expanded={open} aria-controls={`fd-acc-${id}`} onClick={() => onToggle(id)}>
        <span>{title}{meta ? <span className="fd-meta"> {meta}</span> : null}</span><span className="fd-sign" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && <div id={`fd-acc-${id}`} className="fd-acc-body">{children}</div>}
    </div>
  )
}

type View = "column" | "rows" | "grid" | "group" | "list"
const VIEWS = [{ id: "column", label: "viewColumn" }, { id: "grid", label: "viewGrid" }, { id: "group", label: "viewGroup" }, { id: "list", label: "viewList" }] as const
// What Group and the search panel list: countries, sites, or the precise places inside sites.
// Spots come first on the open index; a picked country opens with its own sites.
type LevelChoice = "places" | PlaceLevel
const LEVELS = [{ id: "places", label: "places" }, { id: "sites", label: "sites" }, { id: "spots", label: "spots" }] as const

export default function FeedClient({ country, site, precise, institution, era, migration, view, level: levelChoice, images, search, searchQuery }: { country: string | null; site?: string; precise?: string; institution?: string; era?: string; migration?: string; view: View; level?: LevelChoice; images?: string; search?: boolean; searchQuery?: string }) {
  // Some museums record no spots (Penn): filters found to have none show Sites instead.
  const [noSpots, setNoSpots] = useState<string | null>(null)
  const filterKey = JSON.stringify([country, institution, era, migration, images])
  const wantedLevel: LevelChoice = site ? "places" : levelChoice ?? (country ? "places" : "spots")
  const shownLevel: LevelChoice = wantedLevel === "spots" && noSpots === filterKey ? "sites" : wantedLevel
  const level = shownLevel === "places" ? undefined : shownLevel
  // The search panel lists a picked country's sites under the Sites tab, not under the country's
  // row; Places leads back to the countries.
  const [backToCountries, setBackToCountries] = useState(false)
  useEffect(() => { setBackToCountries(false) }, [country, site])
  const countrySites = !!country && !backToCountries && (!!site || !levelChoice || levelChoice === "sites")
  const panelTab: LevelChoice = countrySites ? "sites" : backToCountries ? "places" : shownLevel
  const router = useRouter()
  const t = useTranslations("feed")
  const tNav = useTranslations("nav")
  const tEra = useTranslations("era")
  const tMarkdown = useTranslations("markdownExport")
  const locale = useLocale()
  const home = getPathname({ href: "/", locale })
  const num = (n: number) => n.toLocaleString(locale)
  const UNLOCATED = t("unlocated") // the site that carries the country's own name has no specific location: shown last
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [done, setDone] = useState(false)
  // The typed search the feed shows as pictures (?q=): the words, or the country they name.
  const [words, setWords] = useState(searchQuery ?? "")
  const [loading, setLoading] = useState(true)
  const page = useRef(1)
  const busy = useRef(false)
  const pool = useRef<{ key: string; slots: [string, number][]; total: number } | null>(null)
  const insts = useRef<{ key: string; list: { name: string; count: number }[] } | null>(null)
  const generation = useRef(0)
  const sentinel = useRef<HTMLDivElement>(null)
  // Images that failed to load after all: their cards show the inventory number instead.
  const [broken, setBroken] = useState<Set<MuseumObject["id"]>>(new Set())
  const markBroken = useCallback((id: MuseumObject["id"]) => setBroken((s) => (s.has(id) ? s : new Set(s).add(id))), [])
  // Zoomed in on the map, the objects in view (like the live map's object panel).
  const [viewport, setViewport] = useState<{ north: number; south: number; east: number; west: number } | null>(null)

  // Umami drops the query string, so every feed page would count as "/": say what is shown.
  useEffect(() => {
    track("feed_view", { place: country ?? "all", site, precise, institution, era, migration, view })
  }, [country, site, precise, institution, era, migration, view])

  const eraBucket = useMemo(() => ERA_BUCKETS.find((b) => b.id === era) ?? null, [era])
  // Acquisition year (URL param "migration"): the year an object was acquired ("year-1925"), or undated.
  const migrationBucket = useMemo<EraBucket | null>(() => {
    if (!migration) return null
    const m = /^year-(-?\d+)$/.exec(migration)
    if (m) return { id: migration, label: m[1], start: parseInt(m[1], 10), end: parseInt(m[1], 10) }
    return migration === "undated" ? { id: "undated", label: tEra("undated"), start: null, end: null, undated: true } : null
  }, [migration])
  // What every list, count and arc is asked for: the dates, and only artifacts with an image
  // unless the reader asks for all records (?images=all).
  const dates = useMemo(() => ({ ...eraToDateFilters(eraBucket, migrationBucket), images: parseImageUses(images) }), [eraBucket, migrationBucket, images])
  // The map shows what the feed shows: the place picked, or what the words typed find.
  const mapScope = useMemo(() => (words ? searchScope(words, country, site, precise) : { country, site, words: undefined }), [words, country, site, precise])
  const mapFilters = useMemo(() => ({ ...dates, ...(mapScope.words ? { q: mapScope.words } : {}) }), [dates, mapScope.words])
  // Artifacts without an image come among the pictures, not after them.
  const mixed = useMemo(() => ({ ...dates, mix: !dates.images || (dates.images.includes("none") && dates.images.length > 1) || undefined }), [dates])

  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    setLoading(true)
    const gen = generation.current
    try {
      let r: { objects: MuseumObject[]; pagination: { pageCount: number; total: number } }
      if (words) {
        const scope = searchScope(words, country, site, precise)
        r = await fetchObjectsByCountry(scope.country, page.current, PAGE_SIZE, scope.site, institution, false, mixed, scope.precise, undefined, scope.words)
      } else if (viewport && !country && !institution) {
        r = await fetchMuseumObjects(viewport, page.current, PAGE_SIZE, 7, dates)
        // Strapi's own list knows with or without an image only: the uses are told apart here.
        if (dates.images) r = { ...r, objects: r.objects.filter(({ attributes: a }) => dates.images!.includes(imageUse(a.institution_name, a.image_rights, a.img_url))) }
      } else if (!country && !institution) {
        const key = JSON.stringify(dates)
        if (pool.current?.key !== key) pool.current = { key, ...(await loadPool(dates)) }
        const { slots, total } = pool.current
        // The count is known before the first batch arrives.
        if (gen === generation.current) setTotal(total)
        const pageCount = Math.ceil(slots.length / MIX_COUNTRIES)
        let objects: MuseumObject[] = []
        while (objects.length === 0 && page.current <= pageCount && gen === generation.current) {
          const start = (page.current - 1) * MIX_COUNTRIES
          const results = await Promise.all(
            slots.slice(start, start + MIX_COUNTRIES).map(([name, p]) => fetchObjectsByCountry(name, p, MIX_PER_COUNTRY, undefined, undefined, false, mixed).catch(() => null)),
          )
          // One from each country in turn, so the mix never shows ten of one series in a row.
          const lists = results.map((x) => x?.objects ?? [])
          for (let j = 0; j < MIX_PER_COUNTRY; j++) for (const l of lists) if (l[j]) objects.push(l[j])
          if (objects.length === 0 && gen === generation.current) page.current += 1
        }
        r = { objects, pagination: { total, pageCount } }
      } else {
        // One country (or site): the newest import would fill the top. When several museums hold
        // objects from here, each batch takes ten from each museum in turn, so they mix in proportion
        // to nothing but taking turns, and small collections show up early.
        if (country && !institution && !precise) {
          if (!insts.current || insts.current.key !== `${country}|${site ?? ""}|${JSON.stringify(dates)}`) {
            const arcs = await fetchSubArcs(country, dates).catch(() => [])
            const m = new Map<string, number>()
            for (const a of arcs) {
              if (site && siteKey((a.place_name_normalized || a.place_name || "").trim()) !== siteKey(site)) continue
              if (a.institution_name) m.set(a.institution_name, (m.get(a.institution_name) ?? 0) + a.object_count)
            }
            insts.current = { key: `${country}|${site ?? ""}|${JSON.stringify(dates)}`, list: [...m.entries()].map(([name, count]) => ({ name, count })).sort((x, y) => y.count - x.count) }
          }
        }
        const il = country && !institution && !precise ? insts.current?.list ?? [] : []
        if (il.length > 1) {
          const total = il.reduce((n, c) => n + c.count, 0)
          if (gen === generation.current) setTotal(total)
          const rounds = Math.ceil(Math.max(...il.map((c) => c.count)) / MIX_PER_COUNTRY)
          const pageCount = Math.ceil((il.length * rounds) / MIX_COUNTRIES)
          let objects: MuseumObject[] = []
          // A batch made only of exhausted small museums is empty: go on to the next one.
          while (objects.length === 0 && page.current <= pageCount) {
            const start = (page.current - 1) * MIX_COUNTRIES
            const results = await Promise.all(
              Array.from({ length: MIX_COUNTRIES }, (_, i) => {
                const k = start + i
                return fetchObjectsByCountry(country, Math.floor(k / il.length) + 1, MIX_PER_COUNTRY, site, il[k % il.length].name, false, mixed).catch(() => null)
              }),
            )
            // Take turns inside the batch too: one from each museum, then the next one from each.
            const lists = results.map((x) => x?.objects ?? [])
            for (let j = 0; j < MIX_PER_COUNTRY; j++) for (const l of lists) if (l[j]) objects.push(l[j])
            if (objects.length === 0) page.current += 1
          }
          r = { objects, pagination: { total, pageCount } } as never
        } else {
          r = await fetchObjectsByCountry(country, page.current, PAGE_SIZE, site, institution, false, mixed, precise)
        }
      }
      if (gen === generation.current) setTotal(r.pagination.total)
      // A batch opens once its first screen of images is measured, or after a short wait. A
      // straggler shows as its inventory number and gets its picture when that arrives.
      const out: Item[] = await Promise.all(r.objects.map(async (object) => {
        const url = isWithdrawn(object) ? null : displayImageUrl(object.attributes.img_url)
        const sought = await isLouvreSoughtCard(url)
        const photo = sought ? null : url
        return { object, photo, sought, ratio: null, width: 0 }
      }))
      if (gen !== generation.current) return
      const measured = await new Promise<Item[]>((resolve) => {
        // Cards without a picture have nothing to measure.
        const waiting = out.filter((item) => item.photo)
        const n = waiting.length
        let count = 0
        let timer: ReturnType<typeof setTimeout> | undefined
        let closed = false
        const finish = () => {
          if (closed) return
          closed = true
          clearTimeout(timer)
          clearTimeout(latest)
          resolve(out)
        }
        const latest = setTimeout(finish, FIRST_WAIT_MS)
        if (n === 0) return finish()
        waiting.forEach(async (item) => {
          item.late = true
          const picture = item.photo ? await loadPicture(resolveImageSrc(item.photo, LARGE_WIDTH), () => gen === generation.current) : null
          if (closed) {
            if (picture && gen === generation.current) setItems((prev) => prev.map((it) => it.object.id === item.object.id ? { ...it, ...picture } : it))
            return
          }
          item.late = false
          if (picture) Object.assign(item, picture)
          count += 1
          if (count === n) finish()
          else if (count >= Math.min(FIRST_SCREEN, n) && !timer) timer = setTimeout(finish, SLOW_SKIP_MS)
        })
      })
      if (gen !== generation.current) return
      // Images first; the ones without a loadable image follow as their inventory number.
      const pictures = measured.filter((m) => m.ratio), late = measured.filter((m) => !m.ratio && m.photo), cards = measured.filter((m) => !m.photo)
      const batch = mixed.mix ? spread([...pictures, ...late], cards) : [...pictures, ...measured.filter((m) => !m.ratio)]
      setItems((prev) => [...prev, ...batch])
      if (page.current >= r.pagination.pageCount || r.objects.length === 0) setDone(true)
      page.current += 1
    } catch {
      if (gen === generation.current) setDone(true)
    } finally {
      busy.current = false
      if (gen === generation.current) setLoading(false)
    }
  }, [country, site, precise, institution, dates, mixed, viewport, words])


  const [mapOpen, setMapOpen] = useState(false)
  const [mapFull, setMapFull] = useState(false)

  // ── Search accordion ──
  const [searchOpen, setSearchOpen] = useState(!!search)
  const [desktop, setDesktop] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)")
    const on = () => setDesktop(mq.matches)
    on()
    mq.addEventListener("change", on)
    return () => mq.removeEventListener("change", on)
  }, [])
  const [desktopSearchOpen, setDesktopSearchOpen] = useState(true)
  const panelOn = desktop ? desktopSearchOpen : searchOpen
  const [q, setQ] = useState(searchQuery ?? "")
  useEffect(() => {
    // Back from a full record may restore a cached feed whose server props predate the search.
    const params = new URLSearchParams(window.location.search)
    if (params.get("search") === "1") {
      setSearchOpen(true)
    }
    const typed = params.get("q")?.trim() ?? ""
    setQ(typed)
    setWords(typed)
  }, [])
  // Back and forward bring a search back with its pictures.
  useEffect(() => {
    const restore = () => {
      if (window.location.pathname.includes("/object/")) return
      const typed = new URLSearchParams(window.location.search).get("q")?.trim() ?? ""
      setQ(typed)
      setWords(typed)
    }
    window.addEventListener("popstate", restore)
    return () => window.removeEventListener("popstate", restore)
  }, [])
  const searchInput = useRef<HTMLInputElement>(null)
  // Detailed search: the words typed, plus the place, site and collection already chosen
  // (every word must match the place or museum fields), so the chosen filters narrow it.
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [placeHits, setPlaceHits] = useState<Row[]>([])
  const [placeSearching, setPlaceSearching] = useState(false)
  // An emptied box brings the feed back, and the address always names the search on screen.
  useEffect(() => { if (q.trim().length < 2) setWords("") }, [q])
  const wordsSeen = useRef(false)
  // A pick from the results opens a new address: the search keeps its own, so Back returns to it.
  const leaving = useRef(false)
  useEffect(() => {
    if (!wordsSeen.current) { wordsSeen.current = true; return }
    if (leaving.current) { leaving.current = false; return }
    const u = new URL(window.location.href)
    if (words) u.searchParams.set("q", words); else { u.searchParams.delete("q"); u.searchParams.delete("search") }
    window.history.replaceState(window.history.state, "", u)
  }, [words])
  // Desktop focuses the box at once; a phone doesn't, so the keyboard stays down until the box is tapped.
  const setPanelOpen = desktop ? setDesktopSearchOpen : setSearchOpen
  const toggleSearch = () => {
    // Phone: the panel opening is the start of a search. Desktop shows it from the start,
    // so there the box getting focus is what counts (below).
    if (!desktop && !panelOn) track("search_open")
    if (!desktop || panelOn) { setPanelOpen(!panelOn); return }
    flushSync(() => setPanelOpen(true))
    searchInput.current?.focus()
  }
  const countryLabel = country ? countryDisplay(country, locale) : null
  const siteLabel = site ? siteDisplay(site, country, locale) : null
  const atAll = !country
  const [world, setWorld] = useState<WorldArc[]>([])
  const [subArcs, setSubArcs] = useState<SubArc[]>([])
  const [buckets, setBuckets] = useState<DateBucket[]>([])
  const [acqBuckets, setAcqBuckets] = useState<DateBucket[]>([])
  const [useCounts, setUseCounts] = useState<{ id: ImageUse; count: number }[]>([])
  const [acqExact, setAcqExact] = useState<number | null>(null)
  const [yearInput, setYearInput] = useState("")
  const [worldColl, setWorldColl] = useState<Row[]>([])
  const [worldStatus, setWorldStatus] = useState<"loading" | "ready" | "error">("loading")
  const [localStatus, setLocalStatus] = useState<"loading" | "ready" | "error">("loading")
  const [indexAttempt, setIndexAttempt] = useState(0)
  const preciseKey = country && site ? JSON.stringify([country, site, institution, dates]) : null
  const [preciseIndex, setPreciseIndex] = useState<{ key: string; rows: PrecisePlace[] } | null>(null)
  const precisePlaces = preciseIndex?.key === preciseKey ? preciseIndex.rows : undefined

  useEffect(() => {
    if (!preciseKey || !site) return
    let active = true
    fetchPrecisePlaces(site, country, institution, dates).then((rows) => {
      if (active) setPreciseIndex({ key: preciseKey, rows })
    })
    return () => { active = false }
  }, [preciseKey, site, country, institution, dates, indexAttempt])

  // Country level of the index: the same arcs the map draws, summed per origin country.
  useEffect(() => {
    let active = true
    setWorldStatus("loading")
    loadWorld(dates)
      .then((data) => {
        if (!active) return
        const ci = new Map<string, number>()
        for (const a of data) {
          if (a.institution_name) ci.set(a.institution_name, (ci.get(a.institution_name) ?? 0) + objectsAcrossPlaces(a))
        }
        setWorldColl([...ci.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count))
        setWorld(data)
        setWorldStatus("ready")
      })
      .catch(() => { if (active) setWorldStatus("error") })
    return () => { active = false }
  }, [dates, indexAttempt])
  useEffect(() => {
    let off = false
    setSubArcs([])
    if (!country) return
    setLocalStatus("loading")
    fetchSubArcs(country, dates)
      .then((data) => { if (!off) { setSubArcs(data); setLocalStatus("ready") } })
      .catch(() => { if (!off) setLocalStatus("error") })
    return () => { off = true }
  }, [country, dates, indexAttempt])
  useEffect(() => {
    let off = false
    fetchDateBucketCounts({ countries: country ? [country] : undefined, cities: site ? [site] : undefined, precise, institutions: institution ? [institution] : undefined, dates }).then((d) => { if (!off) { setBuckets(d.objectDateBuckets ?? []); setAcqBuckets(d.acquisitionBuckets ?? []); setAcqExact(d.acquisitionExactCount ?? 0); setUseCounts(d.imageUses ?? []) } }).catch(() => {})
    return () => { off = true }
  }, [country, site, precise, institution, dates])

  // "Other places": the records with no country, listed after the countries. Loaded once the
  // panel or Group is open (a few thousand named places).
  const [otherArcs, setOtherArcs] = useState<SubArc[]>([])
  const wantOther = panelOn || view === "group"
  useEffect(() => {
    if (!wantOther) return
    let off = false
    fetchSubArcs(OTHER_PLACES, dates).then((d) => { if (!off) setOtherArcs(d) }).catch(() => {})
    return () => { off = true }
  }, [wantOther, dates])
  // Places and sites are those of the picked museum, so no choice leads to an empty page.
  const places: Row[] = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of world) {
      if (institution && a.institution_name !== institution) continue
      m.set(a.place_name, (m.get(a.place_name) ?? 0) + a.object_count)
    }
    const rows = [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
    const other = otherArcs.reduce((n, a) => n + (institution && a.institution_name !== institution ? 0 : a.object_count), 0)
    return other > 0 ? [...rows, { name: OTHER_PLACES, count: other }] : rows
  }, [world, institution, otherArcs])
  const sites = useMemo(() => {
    const m = new Map<string, { name: string; count: number; pictures: number }>()
    for (const a of subArcs) {
      if (institution && a.institution_name !== institution) continue
      const name = (a.place_name_normalized || a.place_name || "").trim()
      const key = siteKey(name)
      if (!key) continue
      const e = m.get(key)
      // An arc is one museum's artifacts from the site: with a sample picture they count as pictured.
      const pictures = a.sample_img_url ? a.object_count : 0
      if (e) { e.count += a.object_count; e.pictures += pictures; if (name.length < e.name.length) e.name = name } else m.set(key, { name, count: a.object_count, pictures })
    }
    const countryKey = country ? siteKey(country) : ""
    const own = (r: Row) => !!countryKey && siteKey(r.name) === countryKey
    return [...m.values()].map((r) => ({ ...r, label: own(r) ? UNLOCATED : siteDisplay(r.name, country, locale) })).sort((a, b) => Number(own(a)) - Number(own(b)) || b.count - a.count)
  }, [subArcs, institution, country, locale, UNLOCATED])
  const collections = useMemo(() => {
    if (!country) return worldColl
    const m = new Map<string, number>()
    // Inside a site, only the museums that hold objects from that site.
    for (const a of subArcs) {
      if (site && siteKey((a.place_name_normalized || a.place_name || "").trim()) !== siteKey(site)) continue
      m.set(a.institution_name, (m.get(a.institution_name) ?? 0) + a.object_count)
    }
    return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  }, [subArcs, country, site, worldColl])
  const times: Row[] = useMemo(() => buckets.filter((b) => b.count > 0).map((b) => ({ name: b.label, label: eraLabel(b.id, b.label, tEra), count: b.count })), [buckets, tEra])

  const needle = loosePlaceKey(q, locale)
  const placeMatches = useMemo(() => findPlaces(q), [q])
  const countryQuery = useMemo(() => countryNamed(q), [q])
  useEffect(() => {
    if (!panelOn || needle.length < 2) { setHits(null); setSearching(false); return }
    let off = false
    setSearching(true)
    const words = q.trim()
    const t = setTimeout(() => {
      const results: Promise<Hit[]> = countryQuery
        ? fetchObjectsByCountry(countryQuery, 1, 20, undefined, undefined, false, { images: parseImageUses(images) }).then(({ objects }) => objects.map(({ id, attributes: a }) => ({
          id: Number(id), inventory_number: a.inventory_number ?? null, institution_name: a.institution_name ?? null,
          place_name: originFromLabel(a), country_en: a.country_en ?? countryQuery, source_link: a.source_link ?? null,
          object_date: a.object_date ?? null,
        })))
        : fetch(`/api/proxy/museum-objects/search?${new URLSearchParams({ q: words, limit: "20", ...(images ? { images } : {}) })}`)
          .then((r) => r.ok ? r.json() : { data: [] })
          .then((d: { data?: Hit[] }) => d.data ?? [])
      // The feed follows once the words find something.
      results.then((data) => { if (!off) { setHits(data); setSearching(false); setWords(data.length ? words : "") } })
        .catch(() => { if (!off) { setHits([]); setSearching(false) } })
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [q, needle, panelOn, countryQuery, images])
  // Typing also looks for sites anywhere in the index (Istanbul), not just in the chosen country.
  useEffect(() => {
    if (!panelOn || needle.length < 2) { setPlaceHits([]); setPlaceSearching(false); return }
    let off = false
    setPlaceSearching(true)
    const t = setTimeout(() => {
      const words = q.trim()
      const upstream = fetch(`/api/proxy/museum-objects/suggest?${new URLSearchParams({ q: countryQuery ?? words, limit: "12", ...(images ? { images } : {}) })}`)
        .then((r) => r.ok ? r.json() : { data: [] })
        .then((d: { data?: { place_name: string; country_en: string | null; object_count: number }[] }) => d.data ?? [])
        .catch(() => [])
      const mapped = countryQuery ? Promise.resolve([]) : import("@/lib/mapped-site-search")
        .then(({ findMappedSites }) => findMappedSites(words))
        .catch(() => [])
      Promise.all([upstream, mapped]).then(([remote, local]) => {
        if (off) return
        const rows = new Map<string, Row>()
        function add(c: string, site: string, count: number) {
          const key = `${c}\u0001${siteKey(site)}`
          if (rows.has(key) || siteKey(site) === siteKey(c)) return
          rows.set(key, { name: `${c}\u0001${site}`, label: `${siteDisplay(site, c, locale)} · ${countryDisplay(c, locale)}`, count })
        }
        // Keep the mapped-name ranking and use live counts where available.
        const byName = new Map(remote.flatMap((p) => p.country_en && p.place_name
          ? [[`${p.country_en}\u0001${siteKey(p.place_name)}`, p] as const] : []))
        for (const p of local) {
          const match = byName.get(`${p.country}\u0001${siteKey(p.site)}`)
          add(p.country, match?.place_name ?? p.site, match?.object_count ?? 0)
        }
        for (const p of remote) if (p.country_en && p.place_name) add(p.country_en, p.place_name, p.object_count)
        setPlaceHits([...rows.values()].slice(0, 12))
        setPlaceSearching(false)
      })
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [q, needle, panelOn, locale, countryQuery, images])
  const pickPlaceRow = (name: string) => {
    const [c, st, spot] = name.split("\u0001")
    // Spots are counted under the current museum and dates, so those stay.
    if (spot) { closeOnPhone(); track("search_pick", { kind: "spot" }); go({ place: c, site: st, precise: spot, level: null }); return }
    if (!st) { pickPlace(name); return }
    track("search_pick", { kind: "site" })
    if (!institution && !hasDates(dates)) { go({ place: c, site: st }); return }
    // A typed site can lie outside the picked museum: then the museum filter goes, not the site.
    // Likewise the date filters, if nothing from the site falls inside them.
    fetchSubArcs(c, dates)
      .then((arcs) => {
        const there = arcs.filter((a) => siteKey((a.place_name_normalized || a.place_name || "").trim()) === siteKey(st))
        if (there.length === 0) return { institution: null, era: null, migration: null }
        return !institution || there.some((a) => a.institution_name === institution) ? {} : { institution: null }
      })
      .catch(() => ({}))
      .then((drop) => go({ place: c, site: st, ...drop }))
  }
  // Artifacts are listed for an inventory-number style search (it has a digit) or "unlocated";
  // for other words, only those found by their title (which is not shown).
  const listAll = !!countryQuery || /\d/.test(needle) || (needle.length >= 3 && ("unlocated".startsWith(needle) || loosePlaceKey(UNLOCATED, locale).startsWith(needle)))
  // Search opens as the drill-down side panel; typing opens the detailed palette on the same spot.
  const palette = panelOn && needle.length >= 2
  // All sites or spots at once, each with its country; typing looks through the spots too.
  const listLevel = palette ? "spots" : panelOn || view === "group" ? level : undefined
  const listKey = listLevel ? JSON.stringify([listLevel, institution, dates]) : null
  const [placeList, setPlaceList] = useState<{ key: string; rows: ListedPlace[] | null } | null>(null)
  const listed = placeList && placeList.key === listKey ? placeList : null
  useEffect(() => {
    if (!listLevel || !listKey) return
    let active = true
    fetchPlaceList(listLevel, institution, dates).catch(() => null).then((rows) => { if (active) setPlaceList({ key: listKey, rows }) })
    return () => { active = false }
  }, [listLevel, listKey, institution, dates, indexAttempt])
  const listedGroups: LevelGroup[] = useMemo(() => (listed?.rows ?? []).map((r) => ({
    ...r,
    label: r.site ? `${r.name}, ${siteDisplay(r.site, r.country, locale)}` : `${siteDisplay(r.name, r.country, locale)}, ${countryDisplay(r.country, locale)}`,
  })), [listed, locale])
  const levelGroups = useMemo(() => {
    if (!level || listLevel !== level) return []
    return country ? listedGroups.filter((g) => g.country === country) : listedGroups
  }, [level, listLevel, country, listedGroups])
  const spotsEmpty = level === "spots" && listLevel === "spots" && !!listed?.rows && levelGroups.length === 0
  useEffect(() => { if (spotsEmpty) setNoSpots(filterKey) }, [spotsEmpty, filterKey])
  const levelLoading = !!level && (!listed || spotsEmpty)
  const levelRow = (g: LevelGroup): Row => ({ name: [g.country, g.site ?? g.name, ...(g.site ? [g.name] : [])].join("\u0001"), count: g.count, label: g.label })
  const pickLevel = (g: LevelGroup) => {
    closeOnPhone()
    go(g.site ? { place: g.country, site: g.site, precise: g.name, level: null } : { place: g.country, site: g.name, level: null })
  }
  const [drill, setDrill] = useState<Set<string>>(new Set(["places"])) // desktop opens all (effect below)
  const [shut, setShut] = useState<Set<string>>(new Set())
  const flip = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n }
  // Phone: one section open at a time, so the panel fits the screen and only the open list scrolls.
  const toggleDrill = (id: string) => setDrill((d) => (desktop ? flip(d, id) : d.has(id) ? new Set() : new Set([id])))
  const toggleShut = (id: string) => setShut((d) => {
    if (desktop) return flip(d, id)
    const all = ["places", "collections", "time", "migration", "objects"]
    return d.has(id) ? new Set(all.filter((x) => x !== id)) : new Set(all)
  })
  useEffect(() => {
    if (desktop) { setDrill(new Set(["places", "collections", "time", "migration"])); setShut(new Set()) }
    else setDrill(new Set(["places"]))
  }, [desktop])
  const hit = (rows: Row[]) => (needle ? rows.filter((r) => loosePlaceKey(r.name, locale).includes(needle) || loosePlaceKey(r.label ?? "", locale).includes(needle)) : rows)
  const displayPlaces = useMemo(() => places.map((r) => ({ ...r, label: countryDisplay(r.name, locale) })), [places, locale])
  const placeRanks = new Map(placeMatches.filter(({ place }) => !place.site).map(({ place, rank }) => [place.country, rank]))
  const countryResults = displayPlaces.filter((r) => placeRanks.has(r.name) || hit([r]).length > 0)
    .sort((a, b) => (placeRanks.get(a.name) ?? 4) - (placeRanks.get(b.name) ?? 4))
  const siteChoiceKey = (name: string) => {
    const [country, site] = name.split("\u0001")
    return `${country}\u0001${siteKey(site)}`
  }
  const remoteSites = new Map(placeHits.map((row) => [siteChoiceKey(row.name), row]))
  const catalogSites: Row[] = []
  for (const { place: { country, site } } of placeMatches) {
    if (!site || !displayPlaces.some((row) => row.name === country)) continue
    const name = `${country}\u0001${site}`
    const key = siteChoiceKey(name)
    catalogSites.push(remoteSites.get(key) ?? { name, count: 0, label: `${siteDisplay(site, country, locale)} · ${countryDisplay(country, locale)}` })
    remoteSites.delete(key)
    if (catalogSites.length === 12) break
  }
  const spotHits = palette ? listedGroups.filter((g) => g.site && loosePlaceKey(g.name, locale).includes(needle)).slice(0, 12).map(levelRow) : []
  const searchPlaces = [...countryResults, ...catalogSites, ...remoteSites.values(), ...spotHits]
  // A place with no point on the map (Casas Grandes, "Egypt or Syria") lists no place above, so
  // its artifacts are listed instead of an empty panel.
  const shownHits = listAll || (!placeSearching && searchPlaces.length === 0) ? hits : hits?.filter((h) => h.match === "title") ?? null

  const filters = { place: country, site: site ?? null, precise: precise ?? null, institution: institution ?? null, era: era ?? null, migration: migration ?? null, view: view === "column" ? null : view, level: levelChoice ?? null, images: images ?? null }
  const feedParams = (values: Record<string, string | null>) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(values)) if (value) params.set(key, value)
    if (mapOpen) params.set("map", mapFull ? "full" : "1")
    return params
  }
  const go = (next: Partial<Record<keyof typeof filters, string | null>>, keepSearch = false) => {
    const v = { ...filters, ...next }
    // Inside a site its own spots are listed.
    if (v.site) v.level = null
    // A precise place belongs to the museums that hold it: another collection starts again at the site.
    if (!v.site || (next.precise === undefined && (v.place !== country || v.site !== (site ?? null) || v.institution !== (institution ?? null)))) v.precise = null
    if (v.place !== country || v.site !== (site ?? null) || v.precise !== (precise ?? null) || v.institution !== (institution ?? null)) {
      clearPicked()
      setViewport(null)
    }
    // A pick from typed search clears the box, so every section shows again.
    // Changing only the display, or whether artifacts without an image count, keeps the search.
    const display = keepSearch || (words || next.images !== undefined) && Object.keys(next).every((key) => key === "view" || key === "images")
    if (!display) { leaving.current = !!words; setQ(""); setWords("") }
    const query = feedParams({ ...v, q: display ? words : null }).toString()
    router.push(query ? `/?${query}` : "/")
  }
  const resultsHref = `/?${feedParams({ ...filters, search: "1", q: q.trim() })}`
  const resultLink = (id: string | number) => ({
    href: `/object/${id}?${new URLSearchParams({ results: resultsHref })}`,
    onNavigate: () => window.history.replaceState(window.history.state, "", getPathname({ href: resultsHref, locale })),
  })
  const allUses = () => go({ images: null })
  // The last use left stays on: with none there would be nothing to show.
  const toggleUse = (use: ImageUse) => {
    const now = parseImageUses(images) ?? [...IMAGE_USES]
    const next = now.includes(use) ? now.filter((u) => u !== use) : IMAGE_USES.filter((u) => u === use || now.includes(u))
    if (next.length === 0) return
    track("images_filter", { uses: next.join(",") })
    go({ images: next.length === IMAGE_USES.length ? null : next.join(",") })
  }
  // On phones, most filter choices close Search so the feed is visible.
  const closeOnPhone = () => { if (!desktop) setSearchOpen(false) }
  const pickPlace = (name: string) => { if (palette) { closeOnPhone(); track("search_pick", { kind: "place" }) } setBackToCountries(false); go({ place: name, site: null, level: levelChoice === "places" ? null : levelChoice ?? null }) }
  const selectSite = (name: string) => { if (palette) track("search_pick", { kind: "site" }); go({ site: site && siteKey(name) === siteKey(site) ? null : name }) }
  const selectPrecise = (name: string) => go({ precise: name === precise ? null : name })
  const pickSite = (name: string) => { closeOnPhone(); selectSite(name) }
  // An arc of a search narrows the search to its place; the words stay.
  const pickMapPlace = (name: string) => (mapScope.words ? go({ place: name, site: null }, true) : pickPlace(name))
  const pickMapSite = (name: string) => {
    if (mapScope.words) go({ site: site && siteKey(name) === siteKey(site) ? null : name }, true)
    else if (words) go({ place: mapScope.country, site: name })
    else pickSite(name)
  }
  const pickPrecise = (name: string) => { closeOnPhone(); selectPrecise(name) }
  const pickTab = (tab: LevelChoice) => {
    setBackToCountries(tab === "places" && !!country)
    if (tab === "places") { if (!country) go({ level: "places" }) }
    else if (tab === "sites" && country) { if (!countrySites || site) go({ level: null, site: null }) }
    else go({ level: tab, site: null })
  }
  // A new list starts at its top, not where the last one was scrolled to.
  useEffect(() => { if (!site) document.getElementById("fd-acc-places")?.scrollTo(0, 0) }, [panelTab, country, site])
  const activeSite = sites.find((r) => site && siteKey(r.name) === siteKey(site))?.name ?? site
  const preciseLevel = {
    rows: precisePlaces ?? [], active: precise, onPick: selectPrecise,
  }
  const siteLevel = { rows: sites, active: activeSite, onPick: selectSite, childLevel: preciseLevel }
  const pickColl = (name: string) => { closeOnPhone(); if (palette) track("search_pick", { kind: "collection" }); go({ institution: name === institution ? null : name }) }
  const searchCollections = hit(worldColl)
  const pickSearchCollection = (name: string) => {
    if (!country || collections.some((r) => r.name === name)) { pickColl(name); return }
    closeOnPhone()
    track("search_pick", { kind: "collection" })
    go({ place: null, site: null, institution: name })
  }
  const pickTime = (label: string) => {
    closeOnPhone()
    const b = ERA_BUCKETS.find((e) => e.label === label || (label === "Unknown" && e.undated))
    go({ era: b && b.id !== era ? b.id : null })
  }

  const migrations: Row[] = useMemo(() => acqBuckets.filter((b) => b.count > 0 || b.id === "undated").map((b) => ({ name: b.id === "undated" ? "Undated" : b.label, label: eraLabel(b.id, b.label, tEra), count: b.count })), [acqBuckets, tEra])
  const pickMigration = (label: string) => {
    const b = acqBuckets.find((x) => (x.id === "undated" ? "Undated" : x.label) === label)
    closeOnPhone()
    go({ migration: b && b.id !== migration ? b.id : null })
  }
  const applyYear = () => {
    const y = parseInt(yearInput, 10)
    if (!Number.isNaN(y)) { setYearInput(""); closeOnPhone(); go({ migration: `year-${y}` }) }
  }
  const showMigration = acqExact === null || acqExact > 0
  const migrationBody = (rows: Row[]) => (
    <>
      <form className="fd-year" onSubmit={(e) => { e.preventDefault(); applyYear() }}>
        <input value={yearInput} onChange={(e) => setYearInput(e.target.value)} inputMode="numeric" pattern="-?[0-9]*" placeholder={t("yearPlaceholder")} aria-label={t("yearLabel")} />
        <button type="submit">{t("go")}</button>
      </form>
      <Section rows={rows} active={migrationBucket ? (migrationBucket.undated ? "Undated" : migrationBucket.label) : null} onPick={pickMigration} />
    </>
  )

  // Group lists countries, then sites, then precise places. The selected precise place shows its objects.
  const unlocatedSite = !level && !site && country ? sites.find((entry) => siteKey(entry.name) === siteKey(country))?.name : undefined
  const groupList = useMemo(() => {
    // The places with the most pictures come first, those without any last. The lists in Search stay by count.
    if (level) return picturesFirst(levelGroups)
    if (!country) return displayPlaces
    if (!site) return picturesFirst(sites.filter((entry) => entry.name !== unlocatedSite))
    if (precise || !precisePlaces) return []
    return picturesFirst(precisePlaces).sort((a, b) => Number(a.count === 1) - Number(b.count === 1))
  }, [level, levelGroups, country, site, precise, displayPlaces, sites, precisePlaces, unlocatedSite])
  // The colour bar on the left shows the listed counts as shares: the top eight, the rest as one.
  const barShares = useMemo(() => {
    const c = groupList.map((g) => g.count).filter((n) => n > 0).sort((a, b) => b - a)
    if (c.length === 0) return undefined
    const top = c.slice(0, 8)
    const rest = c.slice(8).reduce((a, b) => a + b, 0)
    return rest > 0 ? [...top, rest] : top
  }, [groupList])
  const grouped = view === "group" && !words && (groupList.length > 0 || !!unlocatedSite)
  const groupsLoading = view === "group" && !words && (level ? levelLoading : site ? !!preciseKey && !precise && !precisePlaces : (country ? localStatus : worldStatus) === "loading")
  // A year or period alone also shows what is below its cards (1955 has one spot and 1,533 other artifacts).
  const hasYears = [dates.dateStart, dates.dateEnd, dates.acqDateStart, dates.acqDateEnd].some((year) => year !== undefined)
  const feedOff = grouped || groupsLoading
  // Group's cards load no feed, and a zoomed map lists only what is in view: there the count
  // comes from the arcs, as the places and collections beside it do.
  const arcTotal = useMemo(() => {
    if ((country ? localStatus : worldStatus) !== "ready") return null
    let n = 0
    for (const a of country ? subArcs : world) {
      if (institution && a.institution_name !== institution) continue
      if (site && "place_name" in a && siteKey(((a as SubArc).place_name_normalized || a.place_name || "").trim()) !== siteKey(site)) continue
      n += country ? a.object_count : objectsAcrossPlaces(a)
    }
    return n
  }, [country, site, institution, world, subArcs, localStatus, worldStatus])
  const shownTotal = feedOff ? arcTotal : total
  const panelTotal = viewport && !country && !institution && !words ? arcTotal : shownTotal
  useEffect(() => {
    generation.current += 1
    busy.current = false
    setItems([])
    setBroken(new Set())
    setDone(false)
    page.current = 1
    if (feedOff) { setLoading(false); return }
    setLoading(true)
    load()
  }, [load, feedOff])
  // Leaving the feed drops the pictures still waiting in line.
  useEffect(() => () => { generation.current += 1 }, [])

  useEffect(() => {
    const el = sentinel.current
    if (!el || done || feedOff) return
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) load() }, { rootMargin: "1200px" })
    io.observe(el)
    return () => io.disconnect()
  }, [load, done, items.length, view, feedOff])
  // The phone's record and full screen ask for the next batch before the last picture is reached.
  const loadAhead = useCallback(() => { if (!done && !feedOff) load() }, [load, done, feedOff])
  // The current page as badges in the side panel, each one closable.
  const clearWords = () => { setQ(""); setWords("") }
  const badges: { key: string; label: string; remove: () => void }[] = [
    ...(words ? [{ key: "q", label: quoted(words), remove: clearWords }] : []),
    ...(country ? [{ key: "c", label: countryLabel!, remove: () => go({ place: null, site: null }) }] : []),
    ...(site ? [{ key: "s", label: siteKey(site) === siteKey(country ?? "") ? UNLOCATED : siteLabel!, remove: () => go({ site: null }) }] : []),
    ...(precise ? [{ key: "p", label: precise, remove: () => go({ precise: null }) }] : []),
    ...(institution ? [{ key: "i", label: institution, remove: () => go({ institution: null }) }] : []),
    ...(eraBucket ? [{ key: "e", label: eraLabel(eraBucket.id, eraBucket.label, tEra), remove: () => go({ era: null }) }] : []),
    ...(migrationBucket ? [{ key: "m", label: t("acquisitionYearOf", { year: migrationBucket.label }), remove: () => go({ migration: null }) }] : []),
    ...(dates.images ? [{ key: "u", label: dates.images.map((use) => t(`use_${use}`)).join(", "), remove: allUses }] : []),
  ]
  // The breadcrumb under the logo: place / site / collection / period, each one a way back.
  const crumbs: { key: string; node: React.ReactNode }[] = [
    ...(country ? [{ key: "c", node: <button type="button" onClick={() => go({ site: null })} className={site ? undefined : "on"}>{countryLabel}</button> }] : []),
    ...(site ? [{ key: "s", node: <button type="button" className={precise ? undefined : "on"} onClick={precise ? () => go({ precise: null }) : undefined}>{siteKey(site) === siteKey(country ?? "") ? UNLOCATED : siteLabel}</button> }] : []),
    ...(precise ? [{ key: "p", node: <button type="button" className="on">{precise}</button> }] : []),
    ...(institution ? [{ key: "i", node: <button type="button" onClick={() => go({ institution: null })} title={t("removeNamed", { label: institution })}>{institution}</button> }] : []),
    ...(migrationBucket ? [{ key: "m", node: <button type="button" onClick={() => go({ migration: null })} title={t("removeNamed", { label: t("acquisitionYearOf", { year: migrationBucket.label }) })}>{t("acquisitionYearOf", { year: migrationBucket.label })}</button> }] : []),
    ...(eraBucket ? [{ key: "e", node: <button type="button" onClick={() => go({ era: null })} title={t("removeNamed", { label: eraLabel(eraBucket.id, eraBucket.label, tEra) })}>{eraLabel(eraBucket.id, eraBucket.label, tEra)}</button> }] : []),
    ...(words ? [{ key: "q", node: <button type="button" className="on" onClick={clearWords} title={t("removeNamed", { label: words })}>{quoted(words)}</button> }] : []),
  ]

  // Other pages link here with ?map=1 to land on the map.
  // A map that the address opened is not one the visitor opened, so it isn't counted.
  const mapFromAddress = useRef(false)
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("map")
    if (m === "1" || m === "full") { mapFromAddress.current = true; setMapOpen(true) }
    if (m === "full") setMapFull(true)
  }, [])
  // Grid view: columns are filled here, each picture into the shortest one. CSS multi-column
  // balancing left half of the columns empty in Safari.
  const [gridCols, setGridCols] = useState(4)
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)")
    const set = () => setGridCols(mq.matches ? 4 : 2)
    set()
    mq.addEventListener("change", set)
    return () => mq.removeEventListener("change", set)
  }, [])
  const gridColumns = useMemo(() => {
    const cols: Item[][] = Array.from({ length: gridCols }, () => [])
    const heights = new Array(gridCols).fill(0)
    for (const it of items) {
      let k = 0
      for (let i = 1; i < gridCols; i++) if (heights[i] < heights[k] - 1e-6) k = i
      cols[k].push(it)
      // A late picture keeps its card's place, so tiles never change columns when it arrives.
      const known = it.late ? null : it.ratio
      const ratio = known ?? ratioFor(it.object.attributes.inventory_number || String(it.object.id))
      heights[k] += turnedImageRatio(known) ?? 1 / ratio
    }
    return cols
  }, [items, gridCols])
  const [info, setInfo] = useState<OpenRecord | null>(null)
  const lastRecord = useRef<OpenRecord | null>(null)
  const openedFrom = useRef<MuseumObject["id"] | null>(null)
  // Phone: the record's picture on the whole screen. It has its own step in the browser's history,
  // so Back leads from it to the record, and from there to the feed.
  const [full, setFull] = useState(false)
  const wasFull = useRef(false)
  wasFull.current = full
  const openFull = () => {
    window.history.pushState(window.history.state, "", window.location.href)
    setFull(true)
  }
  useEffect(() => { if (!info) setFull(false) }, [info])
  const underCards = useRef<{ object: MuseumObject; photo: string | null }[]>([]) // Group: the artifacts shown below the cards
  const openInfo = useCallback((object: MuseumObject, photo: string | null) => {
    const record = { object, photo }
    const href = getPathname({ href: `/object/${object.id}`, locale })
    const state = { ...window.history.state, exsituRecord: href }
    // Keep the filtered feed underneath the record in browser history.
    if (window.history.state?.exsituRecord) window.history.replaceState(state, "", href)
    else {
      window.history.pushState(state, "", href)
      openedFrom.current = object.id
    }
    lastRecord.current = record
    setInfo(record)
  }, [locale])
  useEffect(() => {
    const restoreRecord = (event: PopStateEvent) => {
      const record = lastRecord.current
      const href = record && getPathname({ href: `/object/${record.object.id}`, locale })
      const target = event.state?.exsituRecord
      if (target && href && wasFull.current) {
        // Back from the whole screen: the record of the picture shown last, not of the first.
        setFull(false)
        if (target !== href) window.history.replaceState({ ...window.history.state, exsituRecord: href }, "", href)
        return
      }
      if (target && target !== href) {
        // After a feed reload, open the permanent page if its preview is no longer in memory.
        window.location.reload()
        return
      }
      setInfo(target ? record : null)
      // Phone: swiped on to another picture, the feed comes back at that one.
      if (!target && record && record.object.id !== openedFrom.current && !window.matchMedia("(min-width: 900px)").matches) {
        const tile = () => document.querySelector(`[data-artifact="${record.object.id}"]`)?.scrollIntoView({ block: "center", behavior: "instant" })
        // After the browser has put its own, older scroll position back.
        requestAnimationFrame(() => requestAnimationFrame(tile))
      }
    }
    window.addEventListener("popstate", restoreRecord)
    return () => window.removeEventListener("popstate", restoreRecord)
  }, [locale])
  const [picked, setPicked] = useState<MuseumObject | null>(null)
  const [focus, setFocus] = useState<{ lng: number; lat: number; key: number } | null>(null)
  useEffect(() => { setInfo(null); setPicked(null); setFocus(null) }, [country, site, precise, institution, era, migration, view, images])
  const pickObject = (o: MuseumObject) => {
    const position = objectPosition(o)
    if (!position) return
    setPicked(o)
    setFocus({ ...position, key: Date.now() })
  }
  const clearPicked = () => { setPicked(null); setFocus(null) }
  // The record opens once the map has moved, so the flight is seen before the picture covers it.
  const openTimer = useRef<number | undefined>(undefined)
  const showOnMap = (o: MuseumObject, photo: string | null) => {
    pickObject(o)
    window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => openInfo(o, photo), 900)
  }
  useEffect(() => () => window.clearTimeout(openTimer.current), [mapOpen, country, site, precise, institution, era, migration, view])
  useEffect(() => { if (!mapOpen) clearPicked() }, [mapOpen])
  // The map's state lives in the address too (?map=1, ?map=full), so a shared link opens it the same way.
  const mapSeen = useRef(false)
  useEffect(() => {
    if (!mapSeen.current) { mapSeen.current = true; return }
    const u = new URL(window.location.href)
    if (mapOpen) u.searchParams.set("map", mapFull ? "full" : "1"); else u.searchParams.delete("map")
    window.history.replaceState(window.history.state, "", u)
    if (mapOpen) {
      if (!mapFromAddress.current) track("map_open", { full: mapFull })
      mapFromAddress.current = false
    }
  }, [mapOpen, mapFull])
  // Phone: the map is a full-screen overlay, so the page behind it stops scrolling.
  useEffect(() => {
    if (desktop || !((mapOpen && mapFull) || searchOpen)) return
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = prev }
  }, [desktop, mapOpen, mapFull, searchOpen])
  // While the search field is being typed in, Safari scrolls the page behind the panel all the same.
  // Dragging the panel puts the keyboard away, and only the panel's own lists move.
  useEffect(() => {
    if (desktop || !searchOpen) return
    let from = 0
    const start = (e: TouchEvent) => { from = e.touches[0].clientY }
    const move = (e: TouchEvent) => {
      const panel = e.target instanceof Element ? e.target.closest(".fd-panel") : null
      if (!panel || e.touches.length > 1 || zoomed()) return
      if (Math.abs(e.touches[0].clientY - from) > 8) searchInput.current?.blur()
      for (let el: Element | null = e.target as Element; el && panel.contains(el); el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return
      }
      if (e.cancelable) e.preventDefault()
    }
    document.addEventListener("touchstart", start, { passive: true })
    document.addEventListener("touchmove", move, { passive: false })
    return () => { document.removeEventListener("touchstart", start); document.removeEventListener("touchmove", move) }
  }, [desktop, searchOpen])
  // The chosen place is brought into view when the panel opens.
  useEffect(() => {
    if (!panelOn) return
    const t = setTimeout(() => document.querySelector(".fd-panel li > button.on")?.scrollIntoView({ block: "start" }), 150)
    return () => clearTimeout(t)
  }, [panelOn, country, places.length])
  // Once the breadcrumb scrolls out of sight it docks under the logo.
  const scopeWrap = useRef<HTMLDivElement>(null)
  const [docked, setDocked] = useState(false)
  useEffect(() => {
    const wrap = scopeWrap.current
    const root = wrap?.closest(".fd") as HTMLElement | null
    if (!wrap || !root) return
    if (crumbs.length === 0) { setDocked(false); return }
    const nav = wrap.firstElementChild as HTMLElement | null
    const set = (on: boolean) => {
      setDocked(on)
      if (on && nav) { wrap.style.minHeight = `${wrap.offsetHeight}px`; root.style.setProperty("--fd-scope-h", `${nav.offsetHeight + 4}px`) }
      else { wrap.style.minHeight = ""; root.style.removeProperty("--fd-scope-h") }
    }
    const io = new IntersectionObserver(([e]) => set(!e.isIntersecting && e.boundingClientRect.bottom < 0), { threshold: 0 })
    io.observe(wrap)
    return () => { io.disconnect(); root.style.removeProperty("--fd-scope-h") }
  }, [crumbs.length])
  useEffect(() => { if (!mapOpen) setViewport(null) }, [mapOpen])
  const [shareOpen, setShareOpen] = useState(false)
  const [shareStatus, setShareStatus] = useState<string | null>(null)
  const [exportState, setExportState] = useState<string | null>(null)
  const exporting = useRef(false)
  const shareLink = async () => {
    setShareStatus(null)
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: document.title, url })
      } else {
        await navigator.clipboard.writeText(url)
        setShareStatus(t("linkCopied"))
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setShareStatus(t("shareFailed"))
    }
  }
  const canExport = !!(country || institution || words)
  // The place (or museum) on screen as one citation, in English like the record's citation.
  const citePlace = () => {
    // "Other places" is a list, not a place: its sites are cited by their own name.
    const where = [precise, site ? siteDisplay(site, country, "en") : null, country && !(site && country === OTHER_PLACES) ? countryDisplay(country, "en") : null].filter(Boolean).join(", ")
    const label = [where, institution && (where ? `held by ${institution}` : institution)].filter(Boolean).join(", ")
    const params = new URLSearchParams(Object.entries({ place: country, site, precise, institution, era, migration, images: filters.images }).filter(([, v]) => v) as [string, string][])
    return { label, url: `${SITE_URL}/?${params}`, count: shownTotal, collections: collections.map((c) => c.name) }
  }
  const capped = shownTotal !== null && shownTotal > EXPORT_ROW_CAP
  const runExport = async (format: "csv" | "json" | "geojson" | "md") => {
    if (exporting.current) return
    if (!canExport) { setExportState(t("pickToExport")); return }
    const scopeInfo = { territory: country, site, institution, period: eraBucket?.label }
    exporting.current = true
    setExportState(t("exporting"))
    track("export", { format })
    try {
      const all: MuseumObject[] = []
      let pg = 1
      let pageCount = 1
      do {
        const scope = words ? searchScope(words, country, site, precise) : { country, site, precise, words: undefined }
        const r = await fetchObjectsByCountry(scope.country, pg, 200, scope.site, institution, false, dates, scope.precise, undefined, scope.words)
        all.push(...r.objects)
        pageCount = r.pagination.pageCount
        setExportState(t("exportingCount", { count: num(Math.min(all.length, EXPORT_ROW_CAP)) }))
        pg += 1
      } while (pg <= pageCount && all.length < EXPORT_ROW_CAP)
      const rows = all.slice(0, EXPORT_ROW_CAP)
      if (format === "csv") triggerDownload(buildCsv(rows), exportFilename("csv", scopeInfo), "text/csv")
      else if (format === "json") triggerDownload(buildJson(rows), exportFilename("json", scopeInfo), "application/json")
      else if (format === "geojson") triggerDownload(buildGeoJson(rows), exportFilename("geojson", scopeInfo), "application/geo+json")
      else triggerDownload(buildMarkdown(rows, scopeInfo, tMarkdown, locale), exportFilename("md", scopeInfo, true), "text/markdown")
      setExportState(t(rows.length < all.length || capped ? "firstSaved" : "saved", { count: num(rows.length) }))
    } catch {
      setExportState(t("exportFailed"))
    } finally {
      exporting.current = false
    }
  }

  const [viewsOpen, setViewsOpen] = useState(false)
  // Escape or a click elsewhere closes Share and the display list.
  useEffect(() => {
    if (!shareOpen && !viewsOpen) return
    const close = () => { setShareOpen(false); setViewsOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    const away = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.(".fd-view")) close() }
    window.addEventListener("keydown", key)
    window.addEventListener("mousedown", away)
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("mousedown", away) }
  }, [shareOpen, viewsOpen])
  const viewButtons = (after: () => void) => VIEWS.map((v) =>
    v.id === view ? <button key={v.id} type="button" className="fd-on" aria-current="page" onClick={after}>{t(v.label)}</button> : (
      <button key={v.id} type="button" onClick={() => { after(); go({ view: v.id === "column" ? null : v.id }) }}>{t(v.label)}</button>
    ),
  )
  const right = (
    <>
      {/* One Map switch in every state; Full/Half lives on the map itself. */}
      <button type="button" aria-expanded={mapOpen} className={mapOpen ? "fd-on" : undefined} onClick={() => {
        // Phone: Map is a full-screen page of its own, like a tab; Search closes.
        if (mapOpen) { setMapFull(false); setMapOpen(false); return }
        if (!desktop) { setSearchOpen(false); setMapFull(true) }
        setMapOpen(true)
      }}>{tNav("map")}</button>
      {/* Desktop: every display as its own link. Phone: one button named after the current display opens the list. */}
      <span className="fd-views">{viewButtons(() => {})}</span>
      <button type="button" className="fd-viewbtn" aria-expanded={viewsOpen} onClick={() => {
        setShareOpen(false)
        // Phone: from the map or Search, the view's tab goes back to the pictures; on them it lists the views.
        if (mapOpen || searchOpen) { setMapOpen(false); setMapFull(false); setSearchOpen(false); setViewsOpen(false); return }
        setViewsOpen((o) => !o)
      }}>{t("view")}</button>
      {viewsOpen && <div className="fd-viewmenu">{viewButtons(() => setViewsOpen(false))}</div>}
      <button type="button" aria-expanded={shareOpen} onClick={() => { setShareOpen((open) => !open); setShareStatus(null); setViewsOpen(false) }}>{t("share")}</button>
      {shareOpen && (
        <div className="fd-export" role="group" aria-label={t("shareOptions")}>
          <div className="fd-formats">
            <button type="button" className="fd-share-link" aria-label={t("shareLink")} onClick={shareLink}>{t("link")}</button>
            <button type="button" aria-label={t("download", { format: "CSV" })} disabled={!canExport} onClick={() => runExport("csv")}>CSV</button>
            <button type="button" aria-label={t("download", { format: "JSON" })} disabled={!canExport} onClick={() => runExport("json")}>JSON</button>
            <button type="button" aria-label={t("download", { format: "GeoJSON" })} disabled={!canExport} onClick={() => runExport("geojson")}>GeoJSON</button>
            <button type="button" aria-label={t("download", { format: "Markdown" })} disabled={!canExport} onClick={() => runExport("md")}>Markdown</button>
            {(country || institution) && !words && <PlaceCiteButton place={citePlace()} />}
          </div>
          {shareStatus && <span className="fd-note" role="status">{shareStatus}</span>}
          {!canExport && <span className="fd-note">{t("pickToExport")}</span>}
          {canExport && capped && <span className="fd-note">{t("capped", { total: num(shownTotal!), cap: num(EXPORT_ROW_CAP) })}</span>}
          {exportState && <span className="fd-note" role="status">{exportState}</span>}
        </div>
      )}
    </>
  )

  // Search is the first side panel and drills down like the map's: all places → a place → a site.
  const left = (
    <>
      <button type="button" className="fd-link fd-searchbtn" aria-expanded={panelOn} onClick={toggleSearch}>{tNav("search")}</button>
      {panelOn && (
        <div className={`fd-panel${palette ? " fd-palette" : ""}${desktop ? " fd-panel-static" : ""}`}>
          <a href={home} className="fd-panel-logo" aria-label="exsitu"><LogoLower /></a>
          <div className="fd-searchrow">
            <input ref={searchInput} value={q} onFocus={() => { if (desktop) track("search_open") }} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && q.trim().length >= 2) { setWords(q.trim()); closeOnPhone(); e.currentTarget.blur() } if (e.key === "Escape") { if (q) setQ(""); else setPanelOpen(false) } }} placeholder={t("searchPlaceholder")} aria-label={t("searchLabel")} autoComplete="off" enterKeyHint="search" />
            <button type="button" onClick={() => setPanelOpen(false)}>{t("close")}</button>
          </div>
          <div className="fd-here">
            <ul className="fd-badges" aria-label={t("currentFilters")}>
              {badges.length === 0 && <li className="fd-badge"><span>{t("all")}</span></li>}
              {badges.map((b) => (
                <li key={b.key} className="fd-badge">
                  <span>{b.label}</span>
                  <button type="button" onClick={b.remove} aria-label={t("removeNamed", { label: b.label })}>×</button>
                </li>
              ))}
            </ul>
            <span className="fd-here-count">{panelTotal !== null ? t("artifacts", { count: panelTotal }) : ""}{!words && collections.length > 0 ? ` · ${t("collectionCount", { count: collections.length })}` : ""}</span>
          </div>
          {(worldStatus === "error" || (country && localStatus === "error")) && (
            <div className="fd-panel-loading">
              <button type="button" onClick={() => setIndexAttempt((attempt) => attempt + 1)}>{t("loadFailed")}</button>
            </div>
          )}
          {palette && needle.length >= 2 && !placeSearching && !searching && worldStatus !== "loading" && searchPlaces.length + searchCollections.length + hit(times).length + hit(migrations).length === 0 && !(hits && hits.length) && (
            <p className="fd-muted" role="status">{t("noResults", { query: q.trim() })}{images && <> <button type="button" className="fd-showall" onClick={allUses}>{t("showAllUses")}</button></>}</p>
          )}
          {palette ? (
            <>
              <Acc id="places" title={t("places")} meta={placeSearching ? "…" : String(searchPlaces.length)} open={!shut.has("places") && searchPlaces.length > 0} onToggle={toggleShut}><Section rows={searchPlaces} active={country} onPick={pickPlaceRow} childLevel={{ ...siteLevel, rows: hit(sites), childLevel: { ...preciseLevel, rows: hit(preciseLevel.rows) } }} /></Acc>
              <Acc id="collections" title={t("collections")} meta={worldStatus === "loading" ? "…" : String(searchCollections.length)} open={!shut.has("collections") && searchCollections.length > 0} onToggle={toggleShut}><Section rows={searchCollections} active={institution} onPick={pickSearchCollection} /></Acc>
              <Acc id="time" title={t("time")} meta={String(hit(times).length)} open={!shut.has("time") && hit(times).length > 0} onToggle={toggleShut}><Section rows={hit(times)} active={eraBucket?.label} onPick={pickTime} /></Acc>
              {showMigration && <Acc id="migration" title={t("acquisitionYear")} meta={String(hit(migrations).length)} open={!shut.has("migration") && hit(migrations).length > 0} onToggle={toggleShut}>{migrationBody(hit(migrations))}</Acc>}
              {(listAll || !!shownHits?.length) && <Acc id="objects" title={t("source")} meta={searching ? "…" : shownHits ? `${shownHits.length}${shownHits.length === 20 ? "+" : ""}` : ""} open={!shut.has("objects")} onToggle={toggleShut}>
                                <ul className="fd-hits">
                  {shownHits?.map((h) => {
                    // Each result opens the record here; on a phone it also carries a small picture.
                    const photo = desktop ? null : displayImageUrl(h.img_url)
                    return (
                      <li key={h.id}>
                        <Link {...resultLink(h.id)} prefetch={false} className="fd-hit">
                          {photo && <img src={resolveImageSrc(photo, 160)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none" }} />}
                          <span>
                            <span className="fd-hit-no">{h.inventory_number ?? "—"}</span>
                            <span className="fd-hit-sub">{[locale === "en" ? h.place_name && siteDisplay(h.place_name, h.country_en, locale) : countryOriginDisplay(h.place_name, h.country_en, locale), h.institution_name, displayObjectDate(h.object_date, locale)].filter(Boolean).join(" · ")}</span>
                          </span>
                        </Link>
                        {h.source_link && <a href={h.source_link} target="_blank" rel="noopener noreferrer" className="fd-hit-out" aria-label={t("atMuseum", { name: h.inventory_number ?? t("artifact") })}><ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></a>}
                      </li>
                    )
                  })}
                  {shownHits && shownHits.length === 0 && !searching && <li className="fd-hit-sub">{t("noArtifacts")}</li>}
                </ul>
              </Acc>}
            </>
          ) : (
            <>
              <Acc id="places" title={t("places")} open={drill.has("places")} onToggle={toggleDrill}>
                {worldStatus === "loading" && <div className="fd-panel-loading"><SpinnerMark size="1" /></div>}
                <div className="fd-levels" role="group" aria-label={t("places")}>
                  {LEVELS.map((l) => <button key={l.label} type="button" className={panelTab === l.id ? "on" : undefined} aria-pressed={panelTab === l.id} onClick={() => pickTab(l.id)}>{t(l.label)}</button>)}
                </div>
                <ul className="fd-everywhere"><li><button type="button" className={!country && !institution && !eraBucket && !migrationBucket ? "on" : undefined} aria-label={t("everywhereLabel")} onClick={() => { closeOnPhone(); go({ place: null, site: null, institution: null, era: null, migration: null }) }}>{t("everywhere")}</button></li></ul>
                {countrySites ? (
                  <>
                    {localStatus === "loading" && <div className="fd-panel-loading"><SpinnerMark size="1" /></div>}
                    <Section rows={sites} active={activeSite} onPick={selectSite} childLevel={preciseLevel} />
                  </>
                ) : panelTab !== "places" ? (
                  <>
                    {levelLoading && <div className="fd-panel-loading"><SpinnerMark size="1" /></div>}
                    {listed && !listed.rows && <div className="fd-panel-loading"><button type="button" onClick={() => setIndexAttempt((attempt) => attempt + 1)}>{t("loadFailed")}</button></div>}
                    {listed?.rows && levelGroups.length === 0 && <p className="fd-muted">{t("noArtifacts")}</p>}
                    <Section rows={(country || institution ? levelGroups : levelGroups.slice(0, 1000)).map(levelRow)} onPick={(name) => { const g = levelGroups.find((x) => levelRow(x).name === name); if (g) pickLevel(g) }} />
                  </>
                ) : <Section rows={displayPlaces} active={country} onPick={pickPlace} />}
              </Acc>
              <Acc id="collections" title={t("collections")} open={drill.has("collections")} onToggle={toggleDrill}>
                {(country ? localStatus : worldStatus) === "loading" && <div className="fd-panel-loading"><SpinnerMark size="1" /></div>}
                <Section rows={collections} active={institution} onPick={pickColl} />
              </Acc>
              <Acc id="time" title={t("time")} open={drill.has("time")} onToggle={toggleDrill}><Section rows={times} active={eraBucket?.label} onPick={pickTime} /></Acc>
              {showMigration && <Acc id="migration" title={t("acquisitionYear")} open={drill.has("migration")} onToggle={toggleDrill}>{migrationBody(migrations)}</Acc>}
              <Acc id="images" title={t("image")} open={drill.has("images")} onToggle={toggleDrill}>
                <ul className="fd-uses">
                  {IMAGE_USES.map((use) => {
                    const on = !dates.images || dates.images.includes(use)
                    return <li key={use}><label><input type="checkbox" checked={on} disabled={on && dates.images?.length === 1} onChange={() => toggleUse(use)} /> <span className="fd-lbl">{t(`use_${use}`)}</span> <span className="fd-cnt">{(useCounts.find((u) => u.id === use)?.count ?? 0).toLocaleString(locale)}</span></label></li>
                  })}
                </ul>
                <p className="fd-only-note">{t("whyNoImage")}</p>
              </Acc>
            </>
          )}
        </div>
      )}
    </>
  )

  return (
    <MinimalShell bar={barShares} left={left} right={right} count={shownTotal !== null ? t("artifacts", { count: shownTotal }) : undefined} split={mapOpen} full={mapOpen && mapFull} dock={(docked || (mapOpen && mapFull && !desktop)) && crumbs.length > 0 ? <nav className="fd-scope fd-scope-dock" aria-label={t("whereYouAre")}>{crumbs.map((c, i) => <span key={c.key}>{i > 0 && <i>/</i>}{c.node}</span>)}</nav> : undefined}>
      <div ref={scopeWrap} className="fd-scopewrap">
        <nav className="fd-scope" aria-label={t("whereYouAre")}>
          {crumbs.map((c, i) => <span key={c.key}>{i > 0 && <i>/</i>}{c.node}</span>)}
        </nav>
      </div>
      {groupsLoading && !grouped ? (
        <div className={mapOpen ? "fd-loading" : "fd-loading fd-boot"} role="status" aria-label={t("loadingGroups")}><SpinnerMark size="2" /></div>
      ) : grouped ? (
        <GroupCards groups={groupList} unlocatedSite={unlocatedSite} unplaced={level && (country || institution || hasYears) ? level : undefined} dates={dates} institution={institution} country={country} site={site} onPick={level ? (_, g) => pickLevel(g as LevelGroup) : site ? pickPrecise : country ? pickSite : pickPlace} mapOpen={mapOpen} onInfo={openInfo} renderRest={(rest) => {
          underCards.current = rest
          return (
            <main className="fd-grid" data-view="rows">
              {rest.map((it) => <Tile key={it.object.id} item={it} broken={broken.has(it.object.id)} onBroken={markBroken} selected={picked?.id === it.object.id} onSelect={showOnMap} mapOpen={mapOpen} onInfo={openInfo} />)}
            </main>
          )
        }} />
      ) : view === "list" ? (
        <ListView items={items} sentinel={sentinel} onInfo={openInfo} />
      ) : (
        <main className="fd-grid" data-view={view === "group" ? "rows" : view}>
          {view === "grid"
            ? gridColumns.map((col, i) => <div key={i} className="fd-gcol">{col.map((it) => <Tile key={it.object.id} item={it} broken={broken.has(it.object.id)} onBroken={markBroken} selected={picked?.id === it.object.id} onSelect={showOnMap} mapOpen={mapOpen} onInfo={openInfo} />)}</div>)
            : items.map((it) => <Tile key={it.object.id} item={it} broken={broken.has(it.object.id)} onBroken={markBroken} selected={picked?.id === it.object.id} onSelect={showOnMap} mapOpen={mapOpen} onInfo={openInfo} />)}
        </main>
      )}
      {!grouped && view !== "list" && <div ref={sentinel} aria-hidden="true" />}
      {!feedOff && (loading || !done) && (
        <div className={!items.length && !mapOpen ? "fd-loading fd-boot" : "fd-loading"} role="status" aria-label={t("loading")}><SpinnerMark size="2" /></div>
      )}
      {!feedOff && !loading && done && items.length === 0 && images && (
        <p className="fd-empty" role="status">{t("noArtifacts")} <button type="button" className="fd-showall" onClick={allUses}>{t("showAllUses")}</button></p>
      )}
      {mapOpen && (
        <aside className="fd-map" aria-label={tNav("map")}>
          <SplitMap focus={focus} onViewport={setViewport} institution={institution ?? null} dates={mapFilters} country={mapScope.country} site={mapScope.site ?? null} onPick={pickMapPlace} onPickSite={pickMapSite} full={mapFull} onFull={() => setMapFull((f) => !f)} onClose={() => { setMapOpen(false); setMapFull(false) }} />
        </aside>
      )}
      {info && (() => {
        // Left and right step through what the feed holds, in its order.
        const sequence: SwipeItem[] = grouped ? underCards.current : items
        const at = sequence.findIndex((it) => it.object.id === info.object.id)
        const step = (to: number) => (at >= 0 && sequence[to] ? () => { if (mapOpen) pickObject(sequence[to].object); openInfo(sequence[to].object, sequence[to].photo) } : undefined)
        if (full && !desktop) return <SwipePanel items={at >= 0 ? sequence : [info]} id={info.object.id} mapOpen={mapOpen} onNearEnd={loadAhead} onClose={() => window.history.back()} onNavigate={() => setInfo(null)}
          onShow={(it) => { if (mapOpen) pickObject(it.object); openInfo(it.object, it.photo) }} />
        return <InfoPanel object={info.object} photo={info.photo} mapOpen={mapOpen} onClose={() => window.history.back()} onNavigate={() => setInfo(null)} onPrev={step(at - 1)} onNext={step(at + 1)}
          onPicture={desktop ? undefined : openFull} onNearEnd={!desktop && at >= 0 && at >= sequence.length - AHEAD ? loadAhead : undefined} />
      })()}
      {grouped && <div ref={sentinel} aria-hidden="true" />}
    </MinimalShell>
  )
}
