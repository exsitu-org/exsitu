"use client"

import { useEffect, useRef, useState } from "react"
import { Maximize2, Minimize2, Minus, Plus, Scan, X } from "lucide-react"
import type { Map as MapLibreMap } from "maplibre-gl"
import { siteKey } from "@/lib/site-key"

// The map beside the feed: the same basemap and arc layer as /map, nothing else. Arcs run
// in the live map's colours; the picked country's arcs are solid, the
// rest faint. Click an arc to pick its country.
type ArcRow = {
  place_name: string
  place_name_normalized?: string
  latitude: number
  longitude: number
  institution_name: string
  institution_latitude: number
  institution_longitude: number
  object_count: number
}
type Arc = { place: string; from: [number, number]; to: [number, number]; count: number }
type Engine = typeof import("@/lib/map-engine")

// Where the camera was when the map was last closed: opening it again on the same pick
// starts there instead of flying in from the whole world each time.
let lastCamera: { key: string; center: [number, number]; zoom: number } | null = null

import { BLUE_RGB, RED_RGB } from "./palette"
import { sansLabels } from "./map-labels"
const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const
const ORIGIN: [number, number, number] = RED_RGB // red: where an object comes from
const MUSEUM: [number, number, number] = BLUE_RGB // blue: the museum, and the arcs in general

export default function SplitMap({ country, site, onPick, onPickSite, full, onFull, onClose, onViewport, focus }: { focus: { lng: number; lat: number; key: number } | null; country: string | null; site: string | null; onViewport: (b: { north: number; south: number; east: number; west: number } | null) => void; onPick: (place: string) => void; onPickSite: (site: string) => void; full: boolean; onFull: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const engineRef = useRef<Engine | null>(null)
  const overlayRef = useRef<{ setProps: (p: object) => void } | null>(null)
  const arcsRef = useRef<Arc[]>([])
  const countryRef = useRef(country)
  const siteRef = useRef(site)
  const viewportRef = useRef(onViewport)
  const hoverRef = useRef<string | null>(null)
  const pickSiteRef = useRef(onPickSite)
  const siteArcsRef = useRef<Arc[]>([])
  const [sitesFor, setSitesFor] = useState<string | null>(null)
  const pickRef = useRef(onPick)
  const [ready, setReady] = useState(false)
  pickRef.current = onPick
  countryRef.current = country
  siteRef.current = site
  pickSiteRef.current = onPickSite
  viewportRef.current = onViewport

  // Clicking an arc zooms in on where it starts; the automatic fit stays out of the way meanwhile.
  const flownAt = useRef(0)
  // While the pick is the one the map opened with, the camera is placed, not flown.
  const pickKey = () => `${countryRef.current ?? ""}|${siteRef.current ?? ""}`
  const openedWith = useRef<string | null>(null)
  const restored = useRef(false)
  const flyToArc = (arc: Arc, siteMode: boolean) => {
    const map = mapRef.current
    if (!map) return
    flownAt.current = Date.now()
    map.flyTo({ center: arc.from, zoom: siteMode ? 6 : 4, duration: 1600, essential: true })
  }

  const draw = () => {
    const engine = engineRef.current
    if (!engine || !overlayRef.current) return
    const c = countryRef.current
    const sel = siteRef.current
    const hover = hoverRef.current
    const siteMode = !!c && sitesFor === c && siteArcsRef.current.length > 0
    // The live map's look: with nothing chosen every arc is a faint museum-coloured line,
    // alpha by count; a chosen country's arcs get the origin-to-museum gradient, still
    // translucent; the rest step back to a faint context.
    const arcs = siteMode ? siteArcsRef.current : arcsRef.current
    const logMax = Math.log(Math.max(1, ...arcs.map((d) => d.count)) + 1)
    const [minA, maxA] = !c ? [25, 90] : arcs.length > 150 ? [40, 130] : [70, 190]
    const alpha = (d: Arc) => Math.round(minA + (maxA - minA) * (Math.log(d.count + 1) / logMax))
    const width = (d: Arc) => {
      const base = Math.max(1.5, Math.min(4, 1.5 + Math.log(d.count + 1) * 0.5))
      if (siteMode) return d.place === sel ? Math.max(base * 1.5, 4) : d.place === hover ? base * 1.25 : sel ? base * 0.5 : base * 0.75
      return !c ? base * 0.5 : d.place === c ? base * 0.75 : base * 0.5
    }
    overlayRef.current.setProps({
      layers: [
        new engine.ArcLayer<Arc>({
          id: "split-arcs",
          data: arcs,
          getSourcePosition: (d: Arc) => d.from,
          getTargetPosition: (d: Arc) => d.to,
          getSourceColor: (d: Arc): [number, number, number, number] => (siteMode ? (d.place === sel || d.place === hover ? [...ORIGIN, 255] : !sel ? [...ORIGIN, alpha(d)] : [...MUSEUM, 60]) : !c ? [...ORIGIN, alpha(d)] : d.place === c ? [...ORIGIN, alpha(d)] : [...MUSEUM, 60]),
          getTargetColor: (d: Arc): [number, number, number, number] => (siteMode ? (d.place === sel || d.place === hover ? [...MUSEUM, 255] : !sel ? [...MUSEUM, alpha(d)] : [...MUSEUM, 60]) : !c ? [...ORIGIN, alpha(d)] : d.place === c ? [...MUSEUM, alpha(d)] : [...MUSEUM, 60]),
          getWidth: width,
          widthMinPixels: 1.5,
          pickable: true,
          updateTriggers: { getSourceColor: [c, sel, hover, siteMode], getTargetColor: [c, sel, hover, siteMode], getWidth: [c, sel, hover, siteMode] },
          onHover: (info: { object?: Arc }) => { const h = info.object?.place ?? null; if (h !== hoverRef.current) { hoverRef.current = h; draw() } },
          onClick: (info: { object?: Arc }) => { if (!info.object) return; flyToArc(info.object, siteMode); if (siteMode) pickSiteRef.current(info.object.place); else pickRef.current(info.object.place) },
          beforeId: engine.ARC_ANCHOR_LAYER,
        } as never),
      ],
      getTooltip: ({ object }: { object?: Arc }) => (object ? { text: object.place, style: { fontFamily: "Arial", fontSize: "12px", color: "#fff", background: "#000", borderRadius: "0", padding: "3px 6px" } } : null),
    })
  }

  // Whatever changes the container's size (Full, Half, rotation, the phone's toolbars),
  // the canvas is resized to match.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const mountedAt = Date.now()
    const ro = new ResizeObserver(() => {
      mapRef.current?.resize()
      // While the layout is still settling (half/full, panel, toolbars) keep the fit on the visible area.
      if (Date.now() - mountedAt < 2500) setTimeout(() => fitRef.current(), 150)
    })
    ro.observe(el)
    window.addEventListener("orientationchange", () => mapRef.current?.resize())
    return () => ro.disconnect()
  }, [])

  // A picked object: fly to where it comes from and drop a pin there.
  const pinRef = useRef<import("maplibre-gl").Marker | null>(null)
  const focusRef = useRef(focus)
  focusRef.current = focus
  useEffect(() => {
    const map = mapRef.current
    const engine = engineRef.current
    if (!ready || !map || !engine) return
    pinRef.current?.remove()
    pinRef.current = null
    if (!focus) return
    const el = document.createElement("div")
    el.className = "fd-pin"
    pinRef.current = new engine.maplibregl.Marker({ element: el }).setLngLat([focus.lng, focus.lat]).addTo(map)
    map.flyTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.getZoom(), 5), duration: 1400, essential: true })
  }, [focus, ready])

  const fitRef = useRef<() => void>(() => {})
  const fit = (auto = true) => {
    const opening = auto && openedWith.current === pickKey()
    if (opening && restored.current) return
    const map = mapRef.current
    if (!map || focusRef.current) return // a picked object keeps the view
    if (Date.now() - flownAt.current < 3000) return // an arc click keeps its zoom
    const c = countryRef.current
    const siteMode = !!c && sitesFor === c && siteArcsRef.current.length > 0
    const pts = siteMode ? siteArcsRef.current.flatMap((a) => [a.from, a.to]) : arcsRef.current.filter((a) => !c || a.place === c).flatMap((a) => [a.from, a.to])
    if (pts.length === 0) return
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    const bounds: [[number, number], [number, number]] = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]
    const cam = map.cameraForBounds(bounds, { padding: 60, maxZoom: 6 })
    // Fly there like the live map does, instead of a quick pan.
    if (opening && cam?.center) map.jumpTo({ center: cam.center, zoom: cam.zoom })
    else if (cam && cam.center) map.flyTo({ center: cam.center as [number, number], zoom: cam.zoom, duration: 1600, essential: true })
    else map.fitBounds(bounds, { padding: 60, duration: 1200, maxZoom: 6 })
  }
  fitRef.current = fit

  useEffect(() => {
    let cancelled = false
    let map: MapLibreMap | undefined
    ;(async () => {
      const [engine, res] = await Promise.all([import("@/lib/map-engine"), fetch("/api/proxy/geospatial?zoom=1")])
      if (cancelled || !box.current) return
      engineRef.current = engine
      const rows: ArcRow[] = res.ok ? (await res.json()).data ?? [] : []
      const sum = new Map<string, Arc>()
      for (const r of rows) {
        if (![r.latitude, r.longitude, r.institution_latitude, r.institution_longitude].every((v) => typeof v === "number")) continue
        const k = `${r.place_name}|${r.institution_name}`
        const e = sum.get(k)
        if (e) e.count += r.object_count
        else sum.set(k, { place: r.place_name, from: [r.longitude, r.latitude], to: [r.institution_longitude, r.institution_latitude], count: r.object_count })
      }
      arcsRef.current = [...sum.values()]
      openedWith.current = pickKey()
      const saved = lastCamera?.key === openedWith.current ? lastCamera : null
      restored.current = !!saved
      map = new engine.maplibregl.Map({
        container: box.current,
        style: sansLabels(engine.DARK_STYLE),
        center: saved?.center ?? [20, 25],
        zoom: saved?.zoom ?? 1.3,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      })
      mapRef.current = map
      const overlay = new engine.MapboxOverlay({
        interleaved: true,
        layers: [],
        // A thin arc is hard to hit: the click or touch counts within this many pixels of it (wider for a finger).
        pickingRadius: window.matchMedia("(pointer: coarse)").matches ? 14 : 8,
      } as never)
      overlayRef.current = overlay
      map.addControl(overlay as never)
      // As on the live map: zoomed in on the world view, the feed shows the objects in view.
      let timer: ReturnType<typeof setTimeout> | undefined
      map.on("moveend", () => {
        if (map) { const at = map.getCenter(); lastCamera = { key: pickKey(), center: [at.lng, at.lat], zoom: map.getZoom() } }
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          if (focusRef.current) return // selecting an artifact does not reload the grid under it
          if (!map || countryRef.current) { viewportRef.current(null); return }
          if (map.getZoom() < 7) { viewportRef.current(null); return }
          const b = map.getBounds()
          const r = (n: number) => Math.round(n * 100) / 100
          viewportRef.current({ north: r(b.getNorth()), south: r(b.getSouth()), east: r(b.getEast()), west: r(b.getWest()) })
        }, 500)
      })
      map.on("load", () => {
        if (cancelled) return
        draw()
        fit()
        setReady(true)
      })
    })()
    return () => {
      cancelled = true
      map?.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [])

  // A picked country opens into its sites: each site's arc to its museum, as on the live map.
  useEffect(() => {
    if (!country) { siteArcsRef.current = []; setSitesFor(null); return }
    let off = false
    fetch(`/api/proxy/geospatial?${new URLSearchParams({ zoom: "4", country })}`)
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((d: { data?: ArcRow[] }) => {
        if (off) return
        const sum = new Map<string, Arc>()
        for (const r of d.data ?? []) {
          if (![r.latitude, r.longitude, r.institution_latitude, r.institution_longitude].every((v) => typeof v === "number")) continue
          const place = (r.place_name_normalized || r.place_name).trim()
          const k = `${siteKey(place)}|${r.institution_name}`
          const e = sum.get(k)
          if (e) e.count += r.object_count
          else sum.set(k, { place, from: [r.longitude, r.latitude], to: [r.institution_longitude, r.institution_latitude], count: r.object_count })
        }
        siteArcsRef.current = [...sum.values()]
        setSitesFor(country)
      })
      .catch(() => {})
    return () => { off = true }
  }, [country])

  // Once the pick changes, moves are flown again.
  useEffect(() => { if (openedWith.current !== null && openedWith.current !== pickKey()) openedWith.current = null }, [country, site])

  useEffect(() => {
    if (!ready) return
    draw()
    const map = mapRef.current
    if (!map || focusRef.current) return
    if (openedWith.current === pickKey() && restored.current) return
    // A site picked in the panel (or on the map): fly in to where it starts; cleared: back out to the country.
    if (site && sitesFor === countryRef.current) {
      const arc = siteArcsRef.current.find((a) => siteKey(a.place) === siteKey(site))
      if (arc) { flownAt.current = Date.now(); if (openedWith.current === pickKey()) map.jumpTo({ center: arc.from, zoom: 7 }); else map.flyTo({ center: arc.from, zoom: 7, duration: 1800, essential: true }) }
    } else if (!site) fit()
  }, [site, sitesFor, ready])

  useEffect(() => {
    if (!ready) return
    draw()
    fit()
  }, [country, sitesFor, ready])

  return (
    <div className="fd-mapbox">
      <div ref={box} className="fd-mapcanvas" />
      <p className="fd-mapcredit"><a href="https://protomaps.com" target="_blank" rel="noopener noreferrer">Protomaps</a> | © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></p>
      <div className="fd-mapzoom">
        <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in" title="Zoom in"><Plus {...ICON} /></button>
        <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out" title="Zoom out"><Minus {...ICON} /></button>
      </div>
      <div className="fd-mapctl">
        <button type="button" onClick={() => fit(false)} aria-label="Fit" title="Fit"><Scan {...ICON} /></button>
        <button type="button" className="fd-fullbtn" onClick={onFull} aria-label={full ? "Half" : "Full"} title={full ? "Half" : "Full"}>{full ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}</button>
        <button type="button" onClick={onClose} aria-label="Close" title="Close"><X {...ICON} /></button>
      </div>
    </div>
  )
}
