"use client"

import { ArrowRight, ArrowUpRight } from "lucide-react"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Link } from "@/i18n/navigation"
import { imageCreditLine } from "@/lib/image-rights"
import { LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { sourceHost } from "@/lib/source-host"
import { CiteButton } from "./cite-button"
import { useDialog, useRecord } from "./info-panel"
import { LogoLower } from "./logo"
import { inkFor, stripFor } from "./palette"
import { RecordBody, useShare } from "./record"
import { normalSize, zoomed } from "./zoom-reset"
import type { MuseumObject } from "@/types"

export type SwipeItem = { object: MuseumObject; photo: string | null; src?: string }

const NEAR = 2 // pictures kept ready on each side of the one shown
const AHEAD = 12 // artifacts left before the next batch is asked for
const SETTLE_MS = 150
const DRAG_PX = 6
const PICTURE = 0.48 // of the screen, for the logo and the picture above the record (--fd-split in minimal.css)
const REST = 52 // px of the logo, which stays above a record that has the screen (--fd-rest)

/** The drawer: closed, the record under the picture, the record alone. */
type Stage = 0 | 1 | 2

// What a picture in the feed opens on a phone: the picture with its record under it. A tap on the
// picture gives it the screen, with nothing on it: one picture at a time, in the feed's order, a swipe
// up for the next. One more tap brings its name, place and credit and the bar. The record comes back
// pulled up from there, and reading on gives it the screen. The logo stays above the record.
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
  const sheet = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [shownId, setShownId] = useState(id)
  const [stage, setStage] = useState<Stage>(1)
  const open = stage > 0
  const [dragging, setDragging] = useState(false)
  const [clear, setClear] = useState(false) // only the picture, no words on it
  const [filled, setFilled] = useState<MuseumObject["id"] | null>(id) // whose record the drawer holds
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
    // The drawer opens as far as the height of its closed part leaves room for.
    const fit = new ResizeObserver(() => {
      if (head.current) box.current?.style.setProperty("--fd-head", `${head.current.offsetHeight}px`)
      align()
    })
    if (head.current) fit.observe(head.current)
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
  // Next and Previous change the picture at once; only a finger moves it. Pressed again before the
  // last step has landed, they count from where that step was going.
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

  const show = (to: Stage) => {
    if (to) setFilled(item.object.id)
    if (to < 2) body.current?.scrollTo(0, 0)
    setStage(to)
  }
  useEffect(() => { body.current?.scrollTo(0, 0) }, [item.object.id])
  const close = () => { tell(); onClose() }
  useDialog(box, {
    onClose: () => (open ? show(0) : close()),
    onPrev: () => go(-1),
    onNext: () => go(1),
  })

  // The drawer follows the finger by its closed part, and opens or closes by the way it was going.
  const drag = useRef<{ x: number; y: number; time: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  // How far up the sheet stands at each stage.
  const stops = () => {
    const full = body.current?.offsetHeight ?? 0
    return [0, Math.max(0, full - (window.innerHeight * PICTURE - REST)), full]
  }
  const onPointerDown = (e: React.PointerEvent) => {
    dragged.current = false
    drag.current = e.isPrimary && !zoomed() ? { x: e.clientX, y: e.clientY, time: e.timeStamp, moved: false } : null
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const from = drag.current
    if (!from || !sheet.current) return
    const dy = e.clientY - from.y
    if (!from.moved) {
      if (Math.abs(dy) < DRAG_PX || Math.abs(dy) < Math.abs(e.clientX - from.x)) return
      from.moved = dragged.current = true
      setFilled(item.object.id)
      setDragging(true)
    }
    const at = stops()
    const up = Math.min(at[2], Math.max(0, at[stage] - dy))
    sheet.current.style.transition = "none"
    sheet.current.style.transform = `translateY(${-up}px)`
    box.current?.style.setProperty("--fd-pulled", String(Math.min(1, up / Math.max(1, at[1]))))
  }
  const release = (e: React.PointerEvent, cancelled = false) => {
    const from = drag.current
    drag.current = null
    if (!from?.moved || !sheet.current) return
    sheet.current.style.transition = ""
    sheet.current.style.transform = ""
    box.current?.style.removeProperty("--fd-pulled")
    setDragging(false)
    if (cancelled) return
    const dy = e.clientY - from.y
    const speed = dy / Math.max(1, e.timeStamp - from.time)
    const at = stops()
    const up = at[stage] - dy
    if (Math.abs(speed) > 0.4) show(Math.min(2, Math.max(0, stage - Math.sign(speed))) as Stage)
    else show(up < at[1] / 2 ? 0 : up < (at[1] + at[2]) / 2 ? 1 : 2)
  }
  const handles = {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: React.PointerEvent) => release(e),
    onPointerCancel: (e: React.PointerEvent) => release(e, true),
    onClickCapture: (e: React.MouseEvent) => { if (dragged.current) { dragged.current = false; e.preventDefault(); e.stopPropagation() } },
  }
  // With the record open, a clear sideways swipe steps through the pictures.
  const side = useRef<[number, number] | null>(null)
  // A record pulled down from its top goes back a stage.
  const pull = useRef<number | null>(null)

  const source = record.source
  const [museum, ...rest] = (a.institution_name ?? "").split(" ") // the arrow never ends a line without the name
  return (
    <div ref={box} className={`fd-info fd-swipe${open ? " fd-swipe-open" : clear ? " fd-swipe-clear" : ""}${stage === 2 ? " fd-swipe-full" : ""}${open || dragging ? " fd-swipe-up" : ""}${dragging ? " fd-swipe-dragged" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
      onTouchStart={(e) => { side.current = open && e.touches.length === 1 && !zoomed() && !(e.target as HTMLElement).closest(".fd-rec-map, .fd-cite") ? [e.touches[0].clientX, e.touches[0].clientY] : null }}
      onTouchEnd={(e) => {
        const from = side.current
        side.current = null
        if (!from) return
        const dx = e.changedTouches[0].clientX - from[0]
        const dy = e.changedTouches[0].clientY - from[1]
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? 1 : -1)
      }}>
      <div ref={pages} className="fd-swipe-pages" onScroll={onScroll} onClick={() => setClear((c) => !c)} tabIndex={-1}>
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
      {open && <div className="fd-swipe-shade" aria-hidden="true" {...handles} onClick={() => { setClear(true); show(0) }} />}
      <div className="fd-swipe-logo" inert={!open}><Link href="/" replace onNavigate={onNavigate} className="fd-info-logo" aria-label="exsitu"><LogoLower /></Link></div>
      <div ref={sheet} className="fd-swipe-sheet fd-rec">
        <div ref={head} className="fd-swipe-head" {...handles}
          onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) show(open ? 0 : 1) }}>
          <button type="button" className="fd-swipe-handle" aria-expanded={open} aria-label={t("record")}><i /></button>
          <div className="fd-swipe-line">
            <h2>{title}</h2>
            {source && <a href={source} target="_blank" rel="noopener noreferrer">{sourceHost(source)}<ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></a>}
          </div>
          <p className="fd-swipe-from">{record.from}{a.institution_name && <> <span className="fd-swipe-to"><ArrowRight className="fd-arrow" size={14} strokeWidth={1.5} role="img" aria-label={t("to")} /> {museum}</span>{rest.map((word) => ` ${word}`)}</>}</p>
          <p className="fd-swipe-credit">{item.photo ? imageCreditLine(a.institution_name ?? "", a.image_rights) : ""}</p>
        </div>
        <div ref={body} className="fd-swipe-body" inert={!open}
          onScroll={(e) => { if (stage === 1 && e.currentTarget.scrollTop > 4) show(2) }}
          onTouchStart={(e) => { pull.current = e.touches.length === 1 && e.currentTarget.scrollTop <= 0 && !zoomed() && !(e.target as HTMLElement).closest(".fd-rec-map") ? e.touches[0].clientY : null }}
          onTouchEnd={(e) => { if (pull.current !== null && e.changedTouches[0].clientY - pull.current > 80) show(stage === 2 ? 1 : 0); pull.current = null }}>
          {/* The credit, the first row, already stands over the table. */}
          {(open || filled === item.object.id) && <RecordBody bare id={item.object.id} onNavigate={onNavigate} title={title} image={null} {...record} rows={item.photo ? record.rows.slice(1) : record.rows} />}
        </div>
      </div>
      <nav className="fd-info-bar" inert={clear && !open} aria-label={t("record")}>
        <button type="button" className="fd-info-close" onClick={close}>{t("close")}</button>
        <button type="button" onClick={() => go(-1)} disabled={at === 0}>{t("previous")}</button>
        <button type="button" onClick={() => go(1)} disabled={at === items.length - 1}>{t("next")}</button>
        <button type="button" className="fd-info-share" onClick={share} aria-live="polite">{shared || t("share")}</button>
        <CiteButton key={item.object.id} artifact={{ id: item.object.id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: a.source_link }} />
      </nav>
    </div>
  )
}
