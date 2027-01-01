"use client"

import { ArrowRight, ArrowUpRight } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { imageCreditLine } from "@/lib/image-rights"
import { LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { sourceHost } from "@/lib/source-host"
import { CiteButton } from "./cite-button"
import { useDialog, useRecord } from "./info-panel"
import { inkFor, stripFor } from "./palette"
import { useShare } from "./record"
import { normalSize, zoomed } from "./zoom-reset"
import type { MuseumObject } from "@/types"

export type SwipeItem = { object: MuseumObject; photo: string | null; src?: string }

const NEAR = 2 // pictures kept ready on each side of the one shown
export const AHEAD = 12 // artifacts left before the next batch is asked for
const SETTLE_MS = 150

// What a tap on the picture of a record opens on a phone: the picture on the whole screen, a swipe
// up for the next in the feed's order, with its name, place, credit and source and the record's bar
// on it. Another tap clears those away or brings them back. Close, or a tap on the words, leads back
// to the record, of the picture then shown.
export function SwipePanel({ items, id, mapOpen, onShow, onNearEnd, onClose, onNavigate }: {
  items: SwipeItem[]
  id: MuseumObject["id"]
  mapOpen: boolean
  onShow: (item: SwipeItem) => void
  onNearEnd: () => void
  onClose: () => void
  onNavigate: () => void
}) {
  const t = useTranslations("record")
  const box = useRef<HTMLDivElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const [shownId, setShownId] = useState(id)
  const [clear, setClear] = useState(false) // only the picture, no words on it
  const [failed, setFailed] = useState<Set<MuseumObject["id"]>>(new Set())
  const at = Math.max(0, items.findIndex((it) => it.object.id === shownId))
  const item = items[at]
  const a = item.object.attributes
  const title = a.inventory_number ?? t("artifact")
  const { share, shared } = useShare(item.object.id, title)
  const record = useRecord({ object: item.object, photo: item.photo, mapOpen, onNavigate })

  // The feed hears of a new picture once the swipe has come to rest: its address and its
  // state then change once, not at every picture passed.
  const told = useRef(id)
  const settle = useRef<number | undefined>(undefined)
  const now = useRef({ items, at, onShow })
  now.current = { items, at, onShow }
  const tell = useCallback(() => {
    window.clearTimeout(settle.current)
    const { items, at, onShow } = now.current
    if (items[at].object.id === told.current) return
    told.current = items[at].object.id
    onShow(items[at])
  }, [])
  useEffect(() => () => window.clearTimeout(settle.current), [])
  useEffect(() => { if (id !== told.current) { told.current = id; setShownId(id) } }, [id])

  // The scroll position says which picture is shown, except on opening and when the screen turns.
  const align = useCallback(() => {
    const el = pages.current
    if (el && Math.round(el.scrollTop / el.clientHeight) !== now.current.at) el.scrollTo({ top: now.current.at * el.clientHeight, behavior: "instant" })
  }, [])
  useLayoutEffect(align, [at, align])
  useEffect(() => {
    const fit = new ResizeObserver(align)
    if (pages.current) fit.observe(pages.current)
    return () => fit.disconnect()
  }, [align])
  const onScroll = () => {
    const el = pages.current
    if (!el || !el.clientHeight) return
    const i = Math.min(items.length - 1, Math.max(0, Math.round(el.scrollTop / el.clientHeight)))
    if (i !== at) setShownId(items[i].object.id)
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => { aim.current = null; tell() }, SETTLE_MS)
  }
  // Next and Previous change the picture at once; only a finger moves it. Pressed again before the last
  // step has landed, they count from where that step was going.
  const aim = useRef<number | null>(null)
  const go = (by: number) => {
    const el = pages.current
    const to = (aim.current ?? at) + by
    if (!el || !items[to]) return
    aim.current = to
    normalSize()
    el.scrollTo({ top: to * el.clientHeight, behavior: "instant" })
  }
  useEffect(() => { if (at >= items.length - AHEAD) onNearEnd() }, [at, items.length, onNearEnd])

  const closing = useRef(false) // a second tap must not go back twice
  const close = () => {
    if (closing.current) return
    closing.current = true
    tell()
    onClose()
  }
  useDialog(box, {
    onClose: close,
    onPrev: () => go(-1),
    onNext: () => go(1),
  })

  // Browsers that take the colour of their bars from the page's theme colour get black with the picture.
  useEffect(() => {
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    const before = metas.map((m) => m.content)
    for (const m of metas) m.content = "#000000"
    return () => metas.forEach((m, i) => { m.content = before[i] })
  }, [])

  // Touches pass through the words, so a swipe can start on them; a tap there is told by its height.
  const onTap = (e: React.MouseEvent) => {
    if (!clear && words.current && e.clientY >= words.current.getBoundingClientRect().top) close()
    else setClear(!clear)
  }

  const [museum, ...rest] = (a.institution_name ?? "").split(" ") // the arrow never ends a line without the name
  return (
    <div ref={box} className={`fd-info fd-swipe${clear ? " fd-swipe-clear" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <div ref={pages} className="fd-swipe-pages" onScroll={onScroll} onClick={onTap} tabIndex={-1}>
        {items.map((it, i) => {
          const number = it.object.attributes.inventory_number || String(it.object.id)
          const near = Math.abs(i - at) <= NEAR
          const photo = failed.has(it.object.id) ? null : it.photo
          const colour = stripFor(number)
          return (
            <div key={it.object.id} className="fd-swipe-page" aria-hidden={i !== at} style={photo ? undefined : { background: colour, color: inkFor(colour) }}>
              {photo
                // eslint-disable-next-line @next/next/no-img-element
                ? near && <img src={it.src ?? resolveImageSrc(photo, LARGE_WIDTH)} alt={number} decoding="async" draggable={false} onError={() => setFailed((s) => new Set(s).add(it.object.id))} />
                : <span>{number}</span>}
            </div>
          )
        })}
      </div>
      <div className="fd-swipe-words" inert={clear}><div ref={words}>
        <div className="fd-swipe-line">
          <h2>{title}</h2>
          {record.source && <a href={record.source} target="_blank" rel="noopener noreferrer">{sourceHost(record.source)}<ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></a>}
        </div>
        <p className="fd-swipe-from">{record.from}{a.institution_name && <> <span className="fd-swipe-to"><ArrowRight className="fd-arrow" size={14} strokeWidth={1.5} role="img" aria-label={t("to")} /> {museum}</span>{rest.map((word) => ` ${word}`)}</>}</p>
        <p className="fd-swipe-credit">{item.photo ? imageCreditLine(a.institution_name ?? "", a.image_rights) : ""}</p>
      </div></div>
      <nav className="fd-info-bar" inert={clear} aria-label={t("record")}>
        <button type="button" className="fd-info-close" onClick={close}>{t("close")}</button>
        {items.length > 1 && <>
          <button type="button" onClick={() => go(-1)} disabled={at === 0}>{t("previous")}</button>
          <button type="button" onClick={() => go(1)} disabled={at === items.length - 1}>{t("next")}</button>
        </>}
        <button type="button" className="fd-info-share" onClick={share} aria-live="polite">{shared || t("share")}</button>
        <CiteButton key={item.object.id} artifact={{ id: item.object.id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: a.source_link }} />
      </nav>
      {/* Safari gives its own bars the colour of what stands at the screen's edges. */}
      <i className="fd-edge" aria-hidden="true" /><i className="fd-edge fd-edge-end" aria-hidden="true" />
    </div>
  )
}
