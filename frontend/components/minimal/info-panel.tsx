"use client"

import Link from "next/link"
import { useEffect, useRef, type ReactNode } from "react"
import { LogoLower } from "./logo"
import { CiteButton } from "./cite-button"
import { RecordBody, useShare } from "./record"
import { arcOf } from "@/lib/record-arc"
import { ERA_BUCKETS } from "@/lib/era-buckets"
import { imageCreditLine } from "@/lib/image-rights"
import { LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { displayObjectDate } from "@/lib/object-date"
import { siteKey } from "@/lib/site-key"
import type { MuseumObject } from "@/types"

const feed = (params: Record<string, string>, mapOpen: boolean) => `/?${new URLSearchParams(mapOpen ? { ...params, map: "1" } : params)}`

// The century a record's earliest year falls in, as the Time filter counts it.
// Records without structured years give a link only where the text states a year or a century.
function eraOf(o: MuseumObject, shown: string) {
  let year = parseInt(String((o.attributes as { time?: { time_start?: string | null }[] | null }).time?.[0]?.time_start ?? ""), 10)
  if (Number.isNaN(year)) year = yearFromText(shown)
  if (Number.isNaN(year)) year = Number((o.attributes as { object_date_earliest?: number | null }).object_date_earliest ?? NaN)
  if (Number.isNaN(year)) return null
  return ERA_BUCKETS.find((b) => !b.undated && (b.start === null || year >= b.start) && (b.end === null || year <= b.end)) ?? null
}

function yearFromText(text: string) {
  const bce = /\bBCE?\b/.test(text)
  const century = text.match(/(\d{1,2})(?:st|nd|rd|th)[^\d]{0,12}century/)
  if (century) return bce ? -Number(century[1]) * 100 : (Number(century[1]) - 1) * 100 + 1
  const millennium = text.match(/(\d{1,2})(?:st|nd|rd|th)[^\d]{0,12}millennium/)
  if (millennium) return bce ? -Number(millennium[1]) * 1000 + 1 : (Number(millennium[1]) - 1) * 1000 + 1
  // "1970er", "1970s", "1880-1890": a year needs no word boundary after it.
  const year = text.match(bce ? /(?<!\d)\d{1,4}(?!\d)/ : /(?<!\d)[12]\d{3}(?!\d)/)
  return year ? (bce ? -Number(year[0]) : Number(year[0])) : NaN
}

// What a picture in the feed opens: the picture, then its record as a ruled table. Every value
// leads to its own view, like a wiki; the picture and the source link lead to the museum.
export function InfoPanel({ object, photo, mapOpen, onClose, onPrev, onNext }: { object: MuseumObject; photo: string | null; mapOpen: boolean; onClose: () => void; onPrev?: () => void; onNext?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const keys = useRef({ onClose, onPrev, onNext })
  keys.current = { onClose, onPrev, onNext }
  const touch = useRef<[number, number] | null>(null)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [object.id])
  // While a record is open the address is the record's own, so copying it gives that artifact.
  // Only the address changes (the router keeps the feed); closing puts the feed's back.
  useEffect(() => {
    const before = window.location.pathname + window.location.search + window.location.hash
    return () => { if (window.location.pathname.startsWith("/object/")) window.history.replaceState(window.history.state, "", before) }
  }, [])
  useEffect(() => { window.history.replaceState(window.history.state, "", `/object/${object.id}`) }, [object.id])
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.(".fd-cite")) return // Escape closes the citation box only
      if (e.key !== "Escape" && (e.target as HTMLElement).closest?.(".fd-rec-map")) return // the arrows move the map
      if (e.key === "Escape") keys.current.onClose()
      if (e.key === "ArrowLeft") keys.current.onPrev?.()
      if (e.key === "ArrowRight") keys.current.onNext?.()
    }
    window.addEventListener("keydown", key)
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = overflow; before?.focus?.() }
  }, [])

  const a = object.attributes
  const { share, shared } = useShare(object.id, a.inventory_number ?? "Artifact")
  const source = a.source_link || null
  const country = a.country_en?.trim()
  const site = (a.place_name_normalized || a.place_name || "").trim()
  const ownSite = country && site && siteKey(site) !== siteKey(country) ? site : null
  const date = a.object_date ? displayObjectDate(a.object_date) : ""
  const era = eraOf(object, date)
  const link = (href: string, text: ReactNode) => <Link href={href} className="fd-lk" onClick={onClose}>{text}</Link>
  const image = photo ? <img src={resolveImageSrc(photo, LARGE_WIDTH)} alt={a.inventory_number ?? "Artifact"} decoding="async" referrerPolicy="no-referrer" /> : null

  const rows: [string, ReactNode][] = []
  // The credit leads the table so it stands right under the picture, on the first screen.
  if (photo) rows.push(["Image credit", imageCreditLine(a.institution_name ?? "", a.image_rights)])
  rows.push(["From", country ? <>{ownSite ? <>{link(feed({ place: country, site: ownSite }, mapOpen), ownSite)}, </> : null}{link(feed({ place: country }, mapOpen), country)}</> : site || "Not recorded"])
  if (a.institution_name) rows.push(["Institution", link(feed({ institution: a.institution_name }, mapOpen), a.institution_name)])
  if (a.inventory_number) rows.push(["Inventory number", link(`/object/${object.id}`, a.inventory_number)])
  if (date) rows.push(["Date", era ? link(feed({ era: era.id }, mapOpen), date) : date])
  if (a.acquisition_year) rows.push(["Acquisition year", link(feed({ migration: `year-${a.acquisition_year}` }, mapOpen), a.acquisition_year)])
  if (source) rows.push(["Source", <a key="s" href={source} target="_blank" rel="noopener noreferrer">{new URL(source, "https://exsitu.org").hostname}</a>])

  return (
    <div ref={box} className="fd-info" role="dialog" aria-modal="true" aria-label={a.inventory_number ?? "Artifact"} tabIndex={-1} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onTouchStart={(e) => { touch.current = e.touches.length === 1 && !(e.target as HTMLElement).closest(".fd-rec-map, .fd-cite") ? [e.touches[0].clientX, e.touches[0].clientY] : null }}
      onTouchEnd={(e) => {
        const from = touch.current
        touch.current = null
        if (!from) return
        const dx = e.changedTouches[0].clientX - from[0]
        const dy = e.changedTouches[0].clientY - from[1]
        // A clear sideways swipe steps through the pictures; anything else is scrolling.
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) (dx < 0 ? onNext : onPrev)?.()
      }}>
      <div className="fd-info-sheet fd-rec">
        <a href="/" className="fd-info-logo" aria-label="exsitu"><LogoLower /></a>
        {/* Words like the site's menu, always in the same place: top left, on a phone along the foot. */}
        <nav className="fd-info-bar" aria-label="Record">
          <button type="button" className="fd-info-close" onClick={onClose}>Close</button>
          <button type="button" onClick={onPrev} disabled={!onPrev}>Previous</button>
          <button type="button" onClick={onNext} disabled={!onNext}>Next</button>
          <button type="button" className="fd-info-share" onClick={share} aria-live="polite">{shared || "Share"}</button>
          <CiteButton key={object.id} artifact={{ id: object.id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: a.source_link }} />
        </nav>
        <RecordBody id={object.id} onNavigate={onClose} links={{ country, site: ownSite, institution: a.institution_name, year: a.acquisition_year }} title={a.inventory_number ?? "Artifact"} source={source} image={image} rows={rows}
          from={[ownSite, country].filter(Boolean).join(", ") || site || "Place not recorded"} institution={a.institution_name} arc={arcOf(a)} />      </div>
    </div>
  )
}
