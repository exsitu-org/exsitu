"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import type { MuseumObject } from "@/types"
import { fetchObjectsByCountry, type PlaceLevel } from "@/lib/api"
import type { EraDateFilters } from "@/lib/era-buckets"
import { LARGE_WIDTH, resolveImageSrc, THUMB_WIDTH } from "@/lib/image-src"
import { cardPhoto, loadCardImages, MOSAIC_IMAGES, type Group } from "./group-card-images"
import { measureImage, withDeadline } from "./measure-image"
import { SpinnerMark } from "@/components/ui/spinner"
import { turnedImageRatio } from "./grid-image-layout"
import { inkFor, ratioFor, STRIP, stripFor } from "./palette"

// ratio is null while a slow picture is still on its way.
type SingleImage = { photo: string; src: string; ratio: number | null } | null
type OpenRecord = (object: MuseumObject, photo: string | null) => void
type GroupScope = { dates: EraDateFilters; institution?: string; country: string | null; site?: string }

function groupImageSources(photo: string, width: number): string[] {
  const thumbnail = resolveImageSrc(photo, width)
  if (!thumbnail.startsWith("https://search.smb.museum/media/images/thumbs/large/")) return [thumbnail]
  return [thumbnail, thumbnail.replace("/thumbs/large/", "/thumbs/extra_large/")]
}

// A batch waits this long for its pictures; one slow museum server must not leave the page empty.
const PICTURE_WAIT_MS = 2500

async function measureSources(photo: string, sources: string[]): Promise<SingleImage> {
  for (const src of sources) {
    const size = await measureImage(src, "no-referrer")
    if (size) return { photo, src, ratio: size.ratio }
  }
  return null
}

function prepareImage(photo: string | null): Promise<SingleImage> {
  if (!photo) return Promise.resolve(null)
  const sources = groupImageSources(photo, THUMB_WIDTH)
  return withDeadline(measureSources(photo, sources), PICTURE_WAIT_MS, { photo, src: sources[0], ratio: null })
}

function MosaicImage({ photo, width }: { photo: string; width: number }) {
  const sources = groupImageSources(photo, width)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (retry.current) clearTimeout(retry.current) }, [])

  const handleError = () => {
    setLoaded(false)
    if (retry.current) return
    // SMB can rate-limit either rendition. Try the other size, then let its
    // server recover before one last attempt at the thumbnail. Other museums'
    // pictures get one more try, for a connection that dropped.
    if (attempt >= (sources.length === 1 ? 1 : 2)) {
      setUnavailable(true)
      return
    }
    const delay = sources.length === 1 ? 2000 : attempt === 0 ? 500 : 4500
    retry.current = setTimeout(() => {
      retry.current = null
      setAttempt(attempt + 1)
    }, delay + Math.random() * 900)
  }

  if (unavailable) return null
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={attempt} src={sources[attempt % sources.length]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{ visibility: loaded ? "visible" : "hidden" }} onLoad={() => setLoaded(true)} onError={handleError} />
  )
}

function SingleCard({ label, object, image, onClick }: { label: string; object: MuseumObject | null; image: SingleImage; onClick: (photo: string | null) => void }) {
  const [failed, setFailed] = useState(false)
  const [src, setSrc] = useState(image?.src)
  const [loadedRatio, setLoadedRatio] = useState<number | null>(null)
  const photo = failed ? null : image?.photo
  const ratio = image?.ratio ?? loadedRatio
  const pending = !!photo && ratio === null
  const number = object?.attributes.inventory_number || (object ? String(object.id) : label)
  const blank = object && (!photo || pending)
  const colour = stripFor(number)
  const across = turnedImageRatio(ratio)
  const style = {
    aspectRatio: String(across ? 1 / across : ratio ?? ratioFor(number)),
    background: blank ? colour : undefined,
    color: blank ? inkFor(colour) : undefined,
    "--fd-r": across,
  } as React.CSSProperties

  return (
    <button
      type="button"
      className={`fd-tile fd-single${blank ? " fd-blank" : ""}${photo && across ? " fd-turned" : ""}`}
      style={style}
      onClick={() => onClick(photo ?? null)}
      aria-label={label}
    >
      {blank && <span className="fd-inv">{number}</span>}
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          style={{ visibility: pending ? "hidden" : "visible" }}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget
            if (naturalWidth && naturalHeight) setLoadedRatio(naturalWidth / naturalHeight)
          }}
          onError={() => {
            const sources = groupImageSources(photo, THUMB_WIDTH)
            const next = sources[sources.indexOf(src ?? "") + 1]
            if (next) setSrc(next)
            else setFailed(true)
          }}
        />
      )}
    </button>
  )
}

function MosaicCard({ group, dates, institution, country: scopeCountry, site: scopeSite, onPick }: GroupScope & { group: Group; onPick: (name: string, group: Group) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [images, setImages] = useState<string[]>([])
  const { name, count } = group
  const country = group.country ?? scopeCountry
  const site = group.site ?? scopeSite

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let active = true
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      io.disconnect()
      loadCardImages({ name, count }, dates, institution, country, site)
        .then(({ urls }) => { if (active) setImages(urls) })
        .catch(() => {})
    }, { rootMargin: "300px" })
    io.observe(el)
    return () => { active = false; io.disconnect() }
  }, [name, count, country, site, dates, institution])

  const slots = Array.from({ length: Math.min(count, MOSAIC_IMAGES) }, (_, index) => images[index])
  const groupedSlots = slots.length > 4
  const colourOffset = STRIP.indexOf(stripFor(name))
  const slot = (photo: string | undefined, index: number, small = false) => (
    <span key={index} className="fd-mosaic-slot" aria-hidden="true" style={{ backgroundColor: STRIP[(colourOffset + index) % STRIP.length] }}>
      {photo && <MosaicImage key={photo} photo={photo} width={small ? 120 : THUMB_WIDTH} />}
    </span>
  )

  return (
    <div ref={ref} className="fd-card">
      <button type="button" className="fd-mosaic" data-images={slots.length} onClick={() => onPick(name, group)} aria-label={group.label ?? name}>
        {slots.slice(0, groupedSlots ? 3 : 4).map((photo, index) => slot(photo, index))}
        {groupedSlots && <span className="fd-small" data-images={slots.length - 3}>{slots.slice(3).map((photo, index) => slot(photo, index + 3, true))}</span>}
      </button>
      <span className="fd-card-name">{group.label ?? name}</span>
    </div>
  )
}

function BatchSentinel({ load }: { load: () => void }) {
  const label = useTranslations("feed")("loadingGroups")
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let active = true
    const io = new IntersectionObserver((entries) => {
      if (!active || !entries.some((entry) => entry.isIntersecting)) return
      active = false
      io.disconnect()
      load()
    }, { rootMargin: "1200px" })
    io.observe(el)
    return () => { active = false; io.disconnect() }
  }, [load])
  // Shown for as long as more cards are still to come.
  return <div ref={ref} className="fd-group-sentinel fd-loading" role="status" aria-label={label}><SpinnerMark size="2" /></div>
}

// An artifact with no place of its own, ready for the attached rows of the feed.
export type RestItem = { object: MuseumObject; photo: string | null; ratio: number | null; width: number }
type RenderRest = (items: RestItem[]) => ReactNode

async function prepareRest(object: MuseumObject): Promise<RestItem> {
  const photo = await cardPhoto(object)
  // A picture still on its way takes a square tile; only one that errors has no ratio.
  const size = photo ? await withDeadline(measureImage(resolveImageSrc(photo, LARGE_WIDTH)), PICTURE_WAIT_MS, { ratio: 1, width: 0 }) : null
  return { object, photo, ratio: size?.ratio ?? null, width: size?.width ?? 0 }
}

// Read whole pages in order so the unnamed objects can continue below the place cards.
const LEFTOVER_PAGE = 20
function SiteArtifacts({ dates, institution, country, site, includeAll, unplaced, renderRest }: { dates: EraDateFilters; institution?: string; country: string | null; site?: string; includeAll?: boolean; unplaced?: PlaceLevel; renderRest: RenderRest }) {
  const [rows, setRows] = useState<RestItem[]>([])
  const [page, setPage] = useState<number | null>(1)
  const load = useCallback(async () => {
    if (page === null) return
    try {
      const { objects, pagination } = await fetchObjectsByCountry(country, page, LEFTOVER_PAGE, site, institution, false, dates, undefined, unplaced)
      const own = includeAll ? objects : objects.filter((object) => !object.attributes.precise_place?.trim())
      const next = await Promise.all(own.map(prepareRest))
      setRows((current) => [...current, ...next])
      setPage(page < pagination.pageCount ? page + 1 : null)
    } catch {
      setPage(null)
    }
  }, [country, site, institution, dates, page, includeAll, unplaced])

  return (
    <>
      {rows.length > 0 && renderRest(rows)}
      {page !== null && <BatchSentinel load={load} />}
    </>
  )
}

type GroupProps = GroupScope & { groups: Group[]; unlocatedSite?: string; unplaced?: PlaceLevel; onPick: (name: string, group: Group) => void; mapOpen?: boolean; onInfo: OpenRecord; renderRest: RenderRest }
const GROUP_BATCH = 12
const groupKey = (g: Group) => JSON.stringify([g.country, g.site, g.name])

function GroupGrid({ groups, dates, institution, country, site, unlocatedSite, unplaced, onPick, mapOpen, onInfo, renderRest }: GroupProps) {
  const [ready, setReady] = useState<{ group: Group; object: MuseumObject | null; image: SingleImage }[]>([])
  const offset = ready.length
  const firstSingle = site ? ready.findIndex(({ group }) => group.count === 1) : -1
  const artifactSite = site ?? unlocatedSite
  const load = useCallback(async () => {
    // Append in order only after the single tiles have their final proportions.
    const batch = await Promise.all(groups.slice(offset, offset + GROUP_BATCH).map(async (group) => {
      if (group.count !== 1) return { group, object: null, image: null }
      const result = await loadCardImages(group, dates, institution, group.country ?? country, group.site ?? site).catch(() => null)
      return { group, object: result?.first ?? null, image: await prepareImage(result?.urls[0] ?? null) }
    }))
    setReady((current) => current.length === offset ? [...current, ...batch] : current)
  }, [groups, offset, dates, institution, country, site])

  return (
    <>
    <div className="fd-groups">
      {ready.map(({ group, object, image }, index) => {
        if (group.count !== 1) return <MosaicCard key={groupKey(group)} group={group} dates={dates} institution={institution} country={country} site={site} onPick={onPick} />
        const label = group.label ?? group.name
        return (
          <div key={groupKey(group)} className={index === firstSingle ? "fd-card fd-group-row-start" : "fd-card"}>
            <SingleCard label={label} object={object} image={image} onClick={(photo) => {
              if (object && (site || !mapOpen)) onInfo(object, photo)
              else onPick(group.name, group)
            }} />
            <span className="fd-card-name">{label}</span>
          </div>
        )
      })}
      {offset < groups.length && <BatchSentinel load={load} />}
    </div>
    {offset >= groups.length && country && artifactSite && <SiteArtifacts dates={dates} institution={institution} country={country} site={artifactSite} includeAll={!site} renderRest={renderRest} />}
    {offset >= groups.length && unplaced && <SiteArtifacts dates={dates} institution={institution} country={country} includeAll unplaced={unplaced} renderRest={renderRest} />}
    </>
  )
}

export function GroupCards(props: GroupProps) {
  const { country, site, institution, dates, groups, unlocatedSite, unplaced } = props
  return <GroupGrid key={JSON.stringify([country, site, institution, dates, groups, unlocatedSite, unplaced])} {...props} />
}
