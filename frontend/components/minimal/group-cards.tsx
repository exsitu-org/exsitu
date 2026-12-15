"use client"

import { useEffect, useRef, useState } from "react"
import type { MuseumObject } from "@/types"
import { fetchObjectsByCountry } from "@/lib/api"
import type { EraDateFilters } from "@/lib/era-buckets"
import { resolveImageSrc } from "@/lib/image-src"
import { cardPhoto, loadCardImages, type Group } from "./group-card-images"
import { inkFor, stripFor } from "./palette"

function SingleCard({ label, object, photo, onClick }: { label: string; object: MuseumObject | null; photo: string | null; onClick: (photo: string | null) => void }) {
  const [failed, setFailed] = useState(false)
  const image = failed ? null : photo
  const number = object?.attributes.inventory_number || (object ? String(object.id) : label)
  const blank = object && !image
  const colour = stripFor(number)

  return (
    <>
      <button type="button" className={`fd-single${blank ? " fd-blank" : ""}`} style={blank ? { background: colour, color: inkFor(colour) } : undefined} onClick={() => onClick(image)} aria-label={label}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={resolveImageSrc(image, 300)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        ) : blank ? <span className="fd-inv">{number}</span> : null}
      </button>
      {(!blank || label !== number) && <span className="fd-card-name">{label}</span>}
    </>
  )
}

function Mosaic({ images, label, empty, onClick }: { images: string[]; label: string; empty: boolean; onClick: () => void }) {
  const [failed, setFailed] = useState<string[]>([])
  const visible = images.filter((src) => !failed.includes(src))
  const slot = (src: string, small = false) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={src} src={resolveImageSrc(src, small ? 120 : 300)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed((prev) => [...prev, src])} />
  )

  return (
    <button type="button" className="fd-mosaic" data-images={visible.length} style={empty && !visible.length ? { background: stripFor(label) } : undefined} onClick={onClick} aria-label={label}>
      {visible.slice(0, visible.length > 4 ? 3 : 4).map((src) => slot(src))}
      {visible.length > 4 && <span className="fd-small" data-images={visible.length - 3}>{visible.slice(3).map((src) => slot(src, true))}</span>}
    </button>
  )
}

function Card({ group, dates, institution, country, site, onPick, mapOpen, onInfo }: { group: Group; dates: EraDateFilters; institution?: string; country: string | null; site?: string; onPick: (name: string) => void; mapOpen?: boolean; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadCardImages>> | null>(null)
  const { name, count } = group

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let active = true
    const start = () => {
      loadCardImages({ name, count }, dates, institution, country, site)
        .then((data) => { if (active) setResult(data) })
        .catch(() => {})
    }
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      io.disconnect()
      start()
    }, { rootMargin: "300px" })
    io.observe(el)
    return () => { active = false; io.disconnect() }
  }, [name, count, country, site, dates, institution])

  const first = result?.first ?? null
  const label = group.label ?? name
  return (
    <div ref={ref} className="fd-card">
      {count === 1 ? (
        <SingleCard label={label} object={first} photo={result?.urls[0] ?? null} onClick={(photo) => {
          if (first && (site || !mapOpen)) onInfo(first, photo)
          else onPick(name)
        }} />
      ) : (
        <>
          <Mosaic label={name} images={result?.urls ?? []} empty={result !== null} onClick={() => onPick(name)} />
          <span className="fd-card-name">{label}</span>
        </>
      )}
    </div>
  )
}

// Objects at the site without a precise place appear after its precise groups.
const LEFTOVER_PAGE = 60
function Leftovers({ dates, institution, country, site, onInfo }: { dates: EraDateFilters; institution?: string; country: string; site: string; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const [rows, setRows] = useState<{ object: MuseumObject; photo: string | null }[]>([])
  useEffect(() => {
    let active = true
    async function load() {
      for (let page = 1; active; page++) {
        const { objects, pagination } = await fetchObjectsByCountry(country, page, LEFTOVER_PAGE, site, institution, false, dates)
        if (!active) return
        const own = objects.filter((object) => !object.attributes.precise_place?.trim())
        const next = await Promise.all(own.map(async (object) => ({ object, photo: await cardPhoto(object) })))
        if (!active) return
        setRows((current) => [...current, ...next])
        if (page >= pagination.pageCount) return
      }
    }
    load().catch(() => {})
    return () => { active = false }
  }, [country, site, institution, dates])

  return rows.map(({ object, photo }) => {
    const number = object.attributes.inventory_number || String(object.id)
    return (
      <div key={object.id} className="fd-card">
        <SingleCard label={number} object={object} photo={photo} onClick={(image) => onInfo(object, image)} />
      </div>
    )
  })
}

export function GroupCards({ groups, dates, institution, country, site, onPick, mapOpen, onInfo }: { groups: Group[]; dates: EraDateFilters; institution?: string; country: string | null; site?: string; onPick: (name: string) => void; mapOpen?: boolean; onInfo: (o: MuseumObject, photo: string | null) => void }) {
  const scope = JSON.stringify([country, site, institution, dates])
  return (
    <div className="fd-groups">
      {groups.map((group) => <Card key={JSON.stringify([scope, group.name, group.count])} group={group} dates={dates} institution={institution} country={country} site={site} onPick={onPick} mapOpen={mapOpen} onInfo={onInfo} />)}
      {country && site && <Leftovers key={scope} dates={dates} institution={institution} country={country} site={site} onInfo={onInfo} />}
    </div>
  )
}
