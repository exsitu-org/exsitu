"use client"
import { sourceHost } from "@/lib/source-host"
import { eraOf } from "@/lib/era-buckets"

import { useLocale, useTranslations } from "next-intl"
import { Link } from "@/i18n/navigation"
import { useEffect, useRef, type ReactNode, type RefObject } from "react"
import { LogoLower } from "./logo"
import { CiteButton } from "./cite-button"
import { RecordBody, useShare } from "./record"
import { normalSize, zoomed } from "./zoom-reset"
import { arcOf } from "@/lib/record-arc"
import { ERA_BUCKETS } from "@/lib/era-buckets"
import { imageCreditLine } from "@/lib/image-rights"
import { LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { displayObjectDate } from "@/lib/object-date"
import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import { museumCityParams } from "@/lib/museum-cities"
import { siteKey } from "@/lib/site-key"
import { originPlaceParts } from "@/lib/place-label"
import { MakerLinks } from "@/components/minimal/maker-links"
import { placeSearchHref } from "@/lib/place-search-href"
import { OTHER_PLACES, otherPlaceSite } from "@/lib/other-places"
import type { MuseumObject } from "@/types"

const feed = (params: Record<string, string>, mapOpen: boolean) => `/?${new URLSearchParams(mapOpen ? { ...params, map: "1" } : params)}`

// The century a record's earliest year falls in, as the Time filter counts it.
// Records without structured years give a link only where the text states a year or a century.

// A record over the page: it takes the focus and the keys, and the page behind it stands still.
export function useDialog(box: RefObject<HTMLDivElement | null>, actions: { onClose: () => void; onPrev?: () => void; onNext?: () => void }) {
  const keys = useRef(actions)
  keys.current = actions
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
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = overflow; normalSize(); before?.focus?.() }
  }, [box])
}

// What both panels say about an artifact: where it is from, its facts and where they lead.
export function useRecord({ object, photo, mapOpen, onNavigate }: { object: MuseumObject; photo: string | null; mapOpen: boolean; onNavigate: () => void }) {
  const t = useTranslations("record")
  const locale = useLocale()
  const a = object.attributes
  const source = a.source_link || null
  const country = a.country_en?.trim()
  const origin = originPlaceParts(a, (name) => siteDisplay(name, country, locale))
  const site = a.place_name_normalized?.trim() || a.place_name?.trim() || ""
  const ownSite = country && origin.site && site && siteKey(site) !== siteKey(country) ? site : null
  const precise = origin.precise && siteKey(origin.precise) !== siteKey(country) ? origin.precise : null
  const countryLabel = country ? countryDisplay(country, locale) : null
  const siteLabel = country && !ownSite ? null : origin.site
  const from = [precise, siteLabel, countryLabel].filter(Boolean).join(", ")
  const date = displayObjectDate(a.object_date, locale)
  const era = eraOf(object, displayObjectDate(a.object_date))
  const link = (href: string, text: ReactNode) => <Link href={href} className="fd-lk" replace onNavigate={onNavigate}>{text}</Link>

  const rows: [string, ReactNode][] = []
  // The credit leads the table so it stands right under the picture, on the first screen.
  if (photo) rows.push([t("imageCredit"), imageCreditLine(a.institution_name ?? "", a.image_rights)])
  else if (!a.img_url?.trim()) rows.push([t("imageLabel"), t("imageNotOpen")])
  // No country: the name leads to its group under "Other places", or, if it names no place
  // the API groups, to the search for it (a full load, so the panel opens).
  const otherSite = otherPlaceSite(a)
  rows.push([t("from"), from && !country ? (otherSite ? link(feed({ place: OTHER_PLACES, site: otherSite }, mapOpen), from) : <a href={placeSearchHref(from, locale)} className="fd-lk">{from}</a>) : from ? <>
    {precise && <>{country && ownSite && a.precise_place ? link(feed({ place: country, site: ownSite, precise: a.precise_place.trim() }, mapOpen), precise) : precise}{(siteLabel || country) && ", "}</>}
    {siteLabel && <>{country && ownSite ? link(feed({ place: country, site: ownSite }, mapOpen), siteLabel) : siteLabel}{country && ", "}</>}
    {country && link(feed({ place: country }, mapOpen), countryLabel)}
  </> : t("notRecorded")])
  if (a.maker) rows.push([t("maker"), <MakerLinks key="m" maker={a.maker} locale={locale} />])
  const city = a.institution_city_en?.trim()
  const cityPlace = city && museumCityParams(city)
  if (a.institution_name) rows.push([t("institution"), <>{link(feed({ institution: a.institution_name }, mapOpen), a.institution_name)}{city && <>, <span style={{ whiteSpace: "nowrap" }}>{cityPlace ? link(feed(cityPlace, mapOpen), city) : city}</span></>}</>])
  if (a.inventory_number) rows.push([t("inventoryNumber"), link(`/object/${object.id}`, a.inventory_number)])
  if (date) rows.push([t("date"), era ? link(feed({ era: era.id }, mapOpen), date) : date])
  if (a.acquisition_year) rows.push([t("acquisitionYear"), link(feed({ migration: `year-${a.acquisition_year}` }, mapOpen), a.acquisition_year)])
  if (source) rows.push([t("source"), <a key="s" href={source} target="_blank" rel="noopener noreferrer">{sourceHost(source)}</a>])

  return { source, rows, from: from || t("placeNotRecorded"), institution: a.institution_name, arc: arcOf(a), links: { country, site: ownSite, institution: a.institution_name, year: a.acquisition_year } }
}

// What a picture in the feed opens: the picture, then its record as a ruled table. Every value
// leads to its own view, like a wiki; the source link leads to the museum, and so does the picture,
// except on phones, where it opens on the whole screen (swipe-panel.tsx).
export function InfoPanel({ object, photo, mapOpen, onClose, onNavigate, onPrev, onNext, onPicture, onNearEnd }: { object: MuseumObject; photo: string | null; mapOpen: boolean; onClose: () => void; onNavigate: () => void; onPrev?: () => void; onNext?: () => void; onPicture?: () => void; onNearEnd?: () => void }) {
  const t = useTranslations("record")
  const box = useRef<HTMLDivElement>(null)
  const touch = useRef<[number, number] | null>(null)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [object.id])
  useDialog(box, { onClose, onPrev, onNext })
  useEffect(() => { onNearEnd?.() }, [object.id, onNearEnd])

  const a = object.attributes
  const { share, shared } = useShare(object.id, a.inventory_number ?? t("artifact"))
  const record = useRecord({ object, photo, mapOpen, onNavigate })
  const image = photo ? <img src={resolveImageSrc(photo, LARGE_WIDTH)} alt={a.inventory_number ?? t("artifact")} decoding="async" referrerPolicy="no-referrer" /> : null

  return (
    <div ref={box} className="fd-info" role="dialog" aria-modal="true" aria-label={a.inventory_number ?? t("artifact")} tabIndex={-1} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onTouchStart={(e) => { touch.current = e.touches.length === 1 && !zoomed() && !(e.target as HTMLElement).closest(".fd-rec-map, .fd-cite") ? [e.touches[0].clientX, e.touches[0].clientY] : null }}
      onTouchEnd={(e) => {
        const from = touch.current
        touch.current = null
        if (!from) return
        const dx = e.changedTouches[0].clientX - from[0]
        const dy = e.changedTouches[0].clientY - from[1]
        // A clear sideways swipe steps through the pictures; anything else is scrolling,
        // and in a zoomed picture it moves the picture.
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) (dx < 0 ? onNext : onPrev)?.()
      }}>
      {onPicture && <i className="fd-edge" aria-hidden="true" />}
      <div className="fd-info-sheet fd-rec">
        <Link href="/" replace onNavigate={onNavigate} className="fd-info-logo" aria-label="exsitu"><LogoLower /></Link>
        <nav className="fd-info-bar" aria-label={t("record")}>
          <button type="button" className="fd-info-close" onClick={onClose}>{t("close")}</button>
          <button type="button" onClick={onPrev} disabled={!onPrev}>{t("previous")}</button>
          <button type="button" onClick={onNext} disabled={!onNext}>{t("next")}</button>
          <button type="button" className="fd-info-share" onClick={share} aria-live="polite">{shared || t("share")}</button>
          <CiteButton key={object.id} artifact={{ id: object.id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: a.source_link }} />
        </nav>
        <RecordBody id={object.id} onNavigate={onNavigate} title={a.inventory_number ?? t("artifact")} image={image} onPicture={onPicture} {...record} />
      </div>
    </div>
  )
}
