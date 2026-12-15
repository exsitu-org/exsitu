"use client"

import { inkFor, stripFor } from "./palette"
import { useEffect, useRef, useState } from "react"
import type { MuseumObject } from "@/types"
import { PLACE_CARD_IMAGES } from "@/components/map/place-card"
import { fetchObjectsByCountry } from "@/lib/api"
import type { EraDateFilters } from "@/lib/era-buckets"
import { displayImageUrl, resolveImageSrc } from "@/lib/image-src"
import { isLouvreSoughtCard } from "@/lib/louvre-image"

// Group display: places at each level as square mosaic cards, the concept of the
// map's drill-down cards in the minimal look: three large images and a 2x2 of small ones,
// no gaps, square corners, the name small and grey underneath. A click opens it.
export type Group = { name: string; count: number; label?: string }

// The series an inventory number belongs to: "CA 1056 (11)" and "CA 1056 (12)" are one series,
// so are "AO 9411 83" and "AO 9411 84", and "RFML.AI.2021.14.1.2" and "...14.1.3".
function series(inv: string | null | undefined): string {
  const t = (inv ?? "").replace(/\(.*?\)/g, " ").trim().split(/\s+/).filter(Boolean)
  if (t.length === 0) return ""
  if (t.length === 1) return t[0].includes(".") ? t[0].replace(/\.[^.]*$/, "") : t[0]
  return `${t[0]} ${t[1].replace(/\.\d+[a-z]?$/i, "")}` // "CA 1096.11" and "CA 1096.20": one series
}

// The card's images: from the first objects of the place, at most one per series, so the
// mosaic shows different objects instead of seven photos of one find. If the place has fewer
// series than slots, the rest is filled up from the leftovers.
async function loadCardImages(dates: EraDateFilters, institution: string | undefined, country: string, site?: string, precise?: string): Promise<{ urls: string[]; first: MuseumObject | null }> {
  const { objects } = await fetchObjectsByCountry(country, 1, 40, site, institution, true, dates, precise)
  const first = objects[0] ?? null
  const seen = new Set<string>()
  const urls: string[] = []
  const rest: string[] = []
  const candidates = await Promise.all(objects.map(async ({ attributes }) => {
    const url = displayImageUrl(attributes.img_url)
    return { url: await isLouvreSoughtCard(url) ? null : url, inventory: attributes.inventory_number }
  }))
  for (const { url: u, inventory } of candidates) {
    if (!u || urls.includes(u) || rest.includes(u)) continue
    const k = series(inventory)
    if (k && seen.has(k)) { rest.push(u); continue }
    if (k) seen.add(k)
    urls.push(u)
    if (urls.length === PLACE_CARD_IMAGES) return { urls, first }
  }
  return { urls: [...urls, ...rest].slice(0, PLACE_CARD_IMAGES), first }
}

function Slot({ src, small }: { src?: string; small?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <span />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={resolveImageSrc(src, small ? 120 : 300)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  )
}

function Card({ group, dates, institution, country, site, onPick, mapOpen, onInfo }: { group: Group; dates: EraDateFilters; institution?: string; country: string | null; site?: string; onPick: (name: string) => void; mapOpen?: boolean; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [images, setImages] = useState<string[]>([])
  const [empty, setEmpty] = useState(false)
  const [first, setFirst] = useState<MuseumObject | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let started = false
    let active = true
    const start = () => {
      if (started) return
      started = true
      const load = loadCardImages(dates, institution, country ?? group.name, site ?? (country ? group.name : undefined), site ? group.name : undefined)
      load.then(({ urls: u, first: f }) => {
        if (active) { setImages(u); setEmpty(u.length === 0); setFirst(f) }
      }).catch(() => {})
    }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { start(); io.disconnect() } }, { rootMargin: "300px" })
    io.observe(el)
    return () => { active = false; io.disconnect() }
  }, [group.name, country, site, dates, institution])
  const [a, b, c, ...small] = images
  // One object: its own image in its own proportions, as in the other displays, not a mosaic.
  // With the map closed it opens the record; with the map open it goes to the place, as before.
  if (group.count === 1) {
    // No picture: the same card as in the feed, a strip colour by the inventory number with the number on it.
    const number = first?.attributes.inventory_number || group.name
    const colour = stripFor(number)
    const inner = a ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={resolveImageSrc(a, 300)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : empty ? <span className="fd-inv">{number}</span> : null
    return (
      <div ref={ref} className="fd-card">
        <button type="button" className={`fd-single${empty ? " fd-blank" : ""}`} style={empty ? { background: colour, color: inkFor(colour) } : undefined} onClick={() => (first && !mapOpen && !site ? onInfo(first, a ?? null) : onPick(group.name))} aria-label={group.name}>{inner}</button>
        <span className="fd-card-name">{group.label ?? group.name}</span>
      </div>
    )
  }
  return (
    <div ref={ref} className="fd-card">
      <button type="button" className="fd-mosaic" style={empty ? { background: stripFor(group.name) } : undefined} onClick={() => onPick(group.name)} aria-label={group.name}>
        <Slot src={a} />
        <Slot src={b} />
        <Slot src={c} />
        <span className="fd-small">{[0, 1, 2, 3].map((i) => <Slot key={i} src={small[i]} small />)}</span>
      </button>
      <span className="fd-card-name">{group.label ?? group.name}</span>
    </div>
  )
}

// Objects of a site that have no precise place are not in the precise groups: they follow as single cards at the end.
const LEFTOVER_PAGE = 60
const LEFTOVER_PAGES = 5
function Leftovers({ dates, institution, country, site, onInfo }: { dates: EraDateFilters; institution?: string; country: string; site: string; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const [rows, setRows] = useState<{ object: MuseumObject; photo: string | null }[]>([])
  useEffect(() => {
    let active = true
    setRows([])
    ;(async () => {
      for (let page = 1; page <= LEFTOVER_PAGES; page++) {
        const { objects } = await fetchObjectsByCountry(country, page, LEFTOVER_PAGE, site, institution, false, dates)
        const own = objects.filter((o) => !o.attributes.precise_place?.trim())
        const next = await Promise.all(own.map(async (object) => {
          const url = displayImageUrl(object.attributes.img_url)
          return { object, photo: (await isLouvreSoughtCard(url)) ? null : url }
        }))
        if (!active) return
        setRows((r) => [...r, ...next])
        if (objects.length < LEFTOVER_PAGE) return
      }
    })().catch(() => {})
    return () => { active = false }
  }, [country, site, institution, dates])
  return (
    <>
      {rows.map(({ object, photo }) => {
        const number = object.attributes.inventory_number || String(object.id)
        const colour = stripFor(number)
        return (
          <div key={object.id} className="fd-card">
            <button type="button" className={`fd-single${photo ? "" : " fd-blank"}`} style={photo ? undefined : { background: colour, color: inkFor(colour) }} onClick={() => onInfo(object, photo)} aria-label={number}>
              {photo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={resolveImageSrc(photo, 300)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span className="fd-inv">{number}</span>}
            </button>
            <span className="fd-card-name">{number}</span>
          </div>
        )
      })}
    </>
  )
}

export function GroupCards({ groups, dates, institution, country, site, onPick, mapOpen, onInfo }: { groups: Group[]; dates: EraDateFilters; institution?: string; country: string | null; site?: string; onPick: (name: string) => void; mapOpen?: boolean; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  return (
    <div className="fd-groups">
      {groups.map((g) => <Card key={JSON.stringify([country, site, institution, dates, g.name])} group={g} dates={dates} institution={institution} country={country} site={site} onPick={onPick} mapOpen={mapOpen} onInfo={onInfo} />)}
      {country && site && <Leftovers dates={dates} institution={institution} country={country} site={site} onInfo={onInfo} />}
    </div>
  )
}
