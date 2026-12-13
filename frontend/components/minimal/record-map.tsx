"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import type { Map as MapLibreMap } from "maplibre-gl"
import { sansLabels } from "./map-labels"
import { BLUE_RGB, RED_RGB } from "./palette"

export type Arc = { from: [number, number]; to: [number, number] }

// The record's own arc, from where it comes from (red) to the museum that holds it (blue).
// One map is kept while the panel steps through records; a press opens the full map.
export function RecordMap({ arc, href, label, onNavigate }: { arc: Arc; href: string; label: string; onNavigate?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const show = useRef<(a: Arc) => void>(() => {})
  const latest = useRef(arc)
  latest.current = arc
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let map: MapLibreMap | null = null
    let off = false
    import("@/lib/map-engine").then((engine) => {
      if (off || !box.current) return
      const overlay = new engine.MapboxOverlay({ interleaved: true, layers: [] } as never)
      map = new engine.maplibregl.Map({ container: box.current, style: sansLabels(engine.DARK_STYLE), center: latest.current.from, zoom: 1, interactive: false, attributionControl: false })
      map.addControl(overlay as never)
      show.current = (a) => {
        // The shorter way round: a museum across the date line is drawn past 180°, not back over the world.
        const near = a.to[0] - 360 * Math.round((a.to[0] - a.from[0]) / 360)
        // Both ends in the world copy the camera looks at, or the layer draws them off the picture.
        const shift = 360 * Math.round((a.from[0] + near) / 720)
        const from: [number, number] = [a.from[0] - shift, a.from[1]]
        const to: [number, number] = [near - shift, a.to[1]]
        overlay.setProps({ layers: [
          new engine.ArcLayer({ id: "record-arc", data: [a], getSourcePosition: () => from, getTargetPosition: () => to, getSourceColor: RED_RGB, getTargetColor: BLUE_RGB, getWidth: 2 }),
        ] })
        map!.fitBounds([[Math.min(from[0], to[0]), Math.min(from[1], to[1])], [Math.max(from[0], to[0]), Math.max(from[1], to[1])]], { padding: { top: 48, bottom: 24, left: 44, right: 44 }, maxZoom: 5, animate: false })
      }
      map.once("load", () => { show.current(latest.current); setReady(true) })
    })
    return () => { off = true; show.current = () => {}; map?.remove() }
  }, [])

  useEffect(() => { show.current(arc) }, [arc.from[0], arc.from[1], arc.to[0], arc.to[1]]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="fd-rec-mapsection" aria-label="Map">
    <h3>Map</h3>
    <div className={ready ? "fd-rec-map ready" : "fd-rec-map"}>
      <div ref={box} aria-hidden="true" />
      <Link href={href} prefetch={false} onClick={onNavigate} aria-label={`${label}: open on the map`} />
      <p>© OpenStreetMap, Protomaps</p>
    </div>
    </section>
  )
}
