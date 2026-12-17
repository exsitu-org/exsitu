"use client"

import { Maximize2, Minus, Plus, Scan } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Link } from "@/i18n/navigation"
import { useEffect, useRef, useState } from "react"
import "maplibre-gl/dist/maplibre-gl.css"
import type { Map as MapLibreMap } from "maplibre-gl"
import { sansLabels } from "./map-labels"
import { BLUE_RGB, PINK_RGB } from "./palette"

export type Arc = { from: [number, number]; to: [number, number] }

// Tilted, so the arc stands up from the ground.
const PITCH = 45
// The same icons, in the same corners, as the map beside the feed.
const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const

// The record's own arc, from where it comes from (pink) to the museum that holds it (blue).
// It can be dragged, zoomed and turned (two fingers on a phone, so the page still scrolls under
// one). One map is kept while the panel steps through records; the link opens the full map.
export function RecordMap({ arc, href, label, onNavigate }: { arc: Arc; href: string; label: string; onNavigate?: () => void }) {
  const t = useTranslations("map")
  const locale = useLocale()
  const mapLabel = t("title")
  const box = useRef<HTMLDivElement>(null)
  const show = useRef<(a: Arc) => void>(() => {})
  const zoom = useRef<(by: 1 | -1) => void>(() => {})
  const latest = useRef(arc)
  latest.current = arc
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let map: MapLibreMap | null = null
    let off = false
    import("@/lib/map-engine").then((engine) => {
      if (off || !box.current) return
      const overlay = new engine.MapboxOverlay({ interleaved: true, layers: [] } as never)
      map = new engine.maplibregl.Map({ container: box.current, style: sansLabels(engine.localizedDarkStyle(locale), locale), center: latest.current.from, zoom: 1, pitch: PITCH, cooperativeGestures: true, locale: { "Map.Title": mapLabel }, attributionControl: false })
      map.addControl(overlay as never)
      zoom.current = (by) => { if (by > 0) map!.zoomIn(); else map!.zoomOut() }
      show.current = (a) => {
        // The shorter way round: a museum across the date line is drawn past 180°, not back over the world.
        const near = a.to[0] - 360 * Math.round((a.to[0] - a.from[0]) / 360)
        // Both ends in the world copy the camera looks at, or the layer draws them off the picture.
        const shift = 360 * Math.round((a.from[0] + near) / 720)
        const from: [number, number] = [a.from[0] - shift, a.from[1]]
        const to: [number, number] = [near - shift, a.to[1]]
        overlay.setProps({ layers: [
          new engine.ArcLayer({ id: "record-arc", data: [a], getSourcePosition: () => from, getTargetPosition: () => to, getSourceColor: PINK_RGB, getTargetColor: BLUE_RGB, getWidth: 2, getHeight: 0.5 }),
        ] })
        map!.fitBounds([[Math.min(from[0], to[0]), Math.min(from[1], to[1])], [Math.max(from[0], to[0]), Math.max(from[1], to[1])]], { padding: { top: 48, bottom: 24, left: 44, right: 44 }, maxZoom: 5, pitch: PITCH, bearing: 0, animate: false })
        // The fit reckons on a flat map: step back until both ends show in the tilted view,
        // with room above them for the arc.
        const { clientWidth: w, clientHeight: h } = map!.getContainer()
        const inView = () => [from, to].every((p) => { const at = map!.project(p); return at.x >= 24 && at.x <= w - 24 && at.y >= h * 0.3 && at.y <= h - 24 })
        for (let i = 0; i < 16 && !inView() && map!.getZoom() > 0; i++) map!.jumpTo({ zoom: map!.getZoom() - 0.25 })
      }
      map.once("load", () => { show.current(latest.current); setReady(true) })
    })
    return () => { off = true; show.current = () => {}; zoom.current = () => {}; map?.remove() }
  }, [locale, mapLabel])

  useEffect(() => { show.current(arc) }, [arc.from[0], arc.from[1], arc.to[0], arc.to[1]]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="fd-rec-mapsection" aria-label={t("title")}>
    <h3>{t("title")}</h3>
    <div className={ready ? "fd-rec-map ready" : "fd-rec-map"}>
      <div ref={box} />
      {/* The column scrolls on a desktop: the buttons stay with the part of the map in view. */}
      <div className="fd-rec-mapnav"><div>
        <span className="fd-rec-mapctl">
          <button type="button" onClick={() => show.current(latest.current)} aria-label={t("fit")} title={t("fit")}><Scan {...ICON} /></button>
          <Link href={href} prefetch={false} replace={!!onNavigate} onNavigate={onNavigate} aria-label={t("openOnMap", { label })} title={t("full")}><Maximize2 {...ICON} /></Link>
        </span>
        <span className="fd-rec-mapzoom">
          <button type="button" onClick={() => zoom.current(1)} aria-label={t("zoomIn")} title={t("zoomIn")}><Plus {...ICON} /></button>
          <button type="button" onClick={() => zoom.current(-1)} aria-label={t("zoomOut")} title={t("zoomOut")}><Minus {...ICON} /></button>
        </span>
      </div></div>
      <p>© OpenStreetMap, Protomaps</p>
    </div>
    </section>
  )
}
