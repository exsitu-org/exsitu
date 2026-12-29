"use client"

import { useLocale, useTranslations } from "next-intl"
import { useEffect, useRef, useState } from "react"
import { Maximize2, Minimize2, Minus, Plus, Scan, X } from "lucide-react"
import type { Map as MapLibreMap } from "maplibre-gl"
import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import { dateParams, type EraDateFilters } from "@/lib/era-buckets"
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
type Arc = { place: string; label?: string; from: [number, number]; to: [number, number]; count: number }
type LevelArcRow = { country: string; site: string; spot?: string; lat: number; lng: number; ilat: number; ilng: number; count: number }
type Engine = typeof import("@/lib/map-engine")

// Where the camera was when the map was last closed: opening it again on the same pick
// starts there instead of flying in from the whole world each time.
let lastCamera: { key: string; center: [number, number]; zoom: number } | null = null

import { BLUE_RGB, PINK_RGB } from "./palette"
import { sansLabels } from "./map-labels"
const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const
const ORIGIN: [number, number, number] = PINK_RGB // pink: where an object comes from
const MUSEUM: [number, number, number] = BLUE_RGB // blue: the museum, and the arcs in general

// The date filters, and the words of a search (q): dateParams sends both.
export type MapFilters = EraDateFilters & { q?: string }

// The museum's, the date filters and a search narrow the arcs as they narrow the feed.
async function loadArcs(institution: string | null, dates: MapFilters, country: string | null): Promise<ArcRow[]> {
  const params = dateParams(dates, new URLSearchParams(country ? { zoom: "4", country } : { zoom: "1" }))
  const res = await fetch(`/api/proxy/geospatial?${params}`)
  const rows: ArcRow[] = res.ok ? (await res.json()).data ?? [] : []
  // Picked here, not by the API: its institution filter splits names at commas.
  return rows.filter((r) => (!institution || r.institution_name === institution)
    && [r.latitude, r.longitude, r.institution_latitude, r.institution_longitude].every((v) => typeof v === "number"))
}

// The world view adds detail as it zooms in: one arc per country and museum, then per site
// and museum (from zoom 4), then per precise place and museum (from zoom 9).
type MapLevel = "places" | "sites" | "spots"
const levelAt = (zoom: number): MapLevel => (zoom < 4 ? "places" : zoom < 9 ? "sites" : "spots")
async function loadLevelArcs(level: "sites" | "spots", institution: string | null, dates: MapFilters, locale: string): Promise<Arc[]> {
  const params = dateParams(dates, new URLSearchParams({ level: level === "spots" ? "spot-arcs" : "site-arcs", ...(institution ? { institution } : {}) }))
  const res = await fetch(`/api/proxy/place-list?${params}`)
  const rows: LevelArcRow[] = res.ok ? (await res.json()).data ?? [] : []
  return rows.filter((r) => [r.lat, r.lng, r.ilat, r.ilng].every((v) => typeof v === "number"))
    .map((r) => {
      const site = siteDisplay(r.site, r.country, locale)
      return { place: r.country, label: r.spot ? `${r.spot}, ${site}` : site, from: [r.lng, r.lat], to: [r.ilng, r.ilat], count: r.count }
    })
}

const loadWorld = async (institution: string | null, dates: MapFilters) => worldArcs(await loadArcs(institution, dates, null))

function worldArcs(rows: ArcRow[]): Arc[] {
  const sum = new Map<string, Arc>()
  for (const r of rows) {
    const k = `${r.place_name}|${r.institution_name}`
    const e = sum.get(k)
    if (e) e.count += r.object_count
    else sum.set(k, { place: r.place_name, from: [r.longitude, r.latitude], to: [r.institution_longitude, r.institution_latitude], count: r.object_count })
  }
  return [...sum.values()]
}

export default function SplitMap({ institution, dates, country, site, onPick, onPickSite, full, onFull, onClose, onViewport, focus }: { institution: string | null; dates: MapFilters; focus: { lng: number; lat: number; key: number } | null; country: string | null; site: string | null; onViewport: (b: { north: number; south: number; east: number; west: number } | null) => void; onPick: (place: string) => void; onPickSite: (site: string) => void; full: boolean; onFull: () => void; onClose: () => void }) {
  const t = useTranslations("map")
  const locale = useLocale()
  const mapLabel = t("title")
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const engineRef = useRef<Engine | null>(null)
  const overlayRef = useRef<{ setProps: (p: object) => void } | null>(null)
  const arcsRef = useRef<Arc[]>([])
  const placesRef = useRef<Arc[]>([])
  const levelArcs = useRef(new Map<string, Promise<Arc[]>>())
  const levelFor = useRef("")
  const applyLevelRef = useRef<() => void>(() => {})
  const countryRef = useRef(country)
  const siteRef = useRef(site)
  const viewportRef = useRef(onViewport)
  const filterKey = `${institution ?? ""}|${dateParams(dates)}`
  const filterRef = useRef({ institution, dates, key: filterKey })
  filterRef.current = { institution, dates, key: filterKey }
  const worldFor = useRef("")
  const [worldVersion, setWorldVersion] = useState(0)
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
  const pickKey = () => `${countryRef.current ?? ""}|${siteRef.current ?? ""}|${filterRef.current.key}`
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
    // The few arcs of a search are as strong as a chosen country's.
    const arcs = siteMode ? siteArcsRef.current : arcsRef.current
    const logMax = Math.log(Math.max(1, ...arcs.map((d) => d.count)) + 1)
    const [minA, maxA] = !c && !(filterRef.current.dates.q && arcs.length <= 300) ? [25, 90] : arcs.length > 150 ? [40, 130] : [70, 190]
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
      getTooltip: ({ object }: { object?: Arc }) => (object ? { text: siteMode ? siteDisplay(object.place, c, locale) : object.label ?? countryDisplay(object.place, locale), style: { fontFamily: "Arial", fontSize: "12px", color: "#fff", background: "#000", borderRadius: "0", padding: "3px 6px" } } : null),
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

  // The world view's arcs for the current zoom: loaded once per level and filter, then kept.
  applyLevelRef.current = () => {
    const map = mapRef.current
    if (!map || countryRef.current) return
    const level = levelAt(map.getZoom())
    const key = `${level}|${filterRef.current.key}`
    if (levelFor.current === key) return
    levelFor.current = key
    if (level === "places") { arcsRef.current = placesRef.current; draw(); return }
    let arcs = levelArcs.current.get(key)
    if (!arcs) {
      arcs = loadLevelArcs(level, filterRef.current.institution, filterRef.current.dates, locale)
      arcs.catch(() => levelArcs.current.delete(key))
      levelArcs.current.set(key, arcs)
    }
    arcs.then((rows) => { if (levelFor.current === key && !countryRef.current) { arcsRef.current = rows; draw() } }).catch(() => {})
  }

  const fitRef = useRef<() => void>(() => {})
  const fit = (auto = true) => {
    const opening = auto && openedWith.current === pickKey()
    if (opening && restored.current) return
    const map = mapRef.current
    if (!map || focusRef.current) return // a picked object keeps the view
    if (Date.now() - flownAt.current < 3000) return // an arc click keeps its zoom
    const c = countryRef.current
    const siteMode = !!c && sitesFor === c && siteArcsRef.current.length > 0
    const pts = siteMode ? siteArcsRef.current.flatMap((a) => [a.from, a.to]) : (c ? arcsRef.current.filter((a) => a.place === c) : placesRef.current).flatMap((a) => [a.from, a.to])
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
      const first = filterRef.current
      const [engine, world] = await Promise.all([import("@/lib/map-engine"), loadWorld(first.institution, first.dates).catch(() => [] as Arc[])])
      if (cancelled || !box.current) return
      engineRef.current = engine
      placesRef.current = world
      arcsRef.current = world
      worldFor.current = first.key
      openedWith.current = pickKey()
      const saved = lastCamera?.key === openedWith.current ? lastCamera : null
      restored.current = !!saved
      map = new engine.maplibregl.Map({
        container: box.current,
        style: sansLabels(engine.localizedDarkStyle(locale), locale),
        center: saved?.center ?? [20, 25],
        zoom: saved?.zoom ?? 1.3,
        attributionControl: false,
        locale: { "Map.Title": mapLabel },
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
        applyLevelRef.current()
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
  }, [locale, mapLabel])

  // A changed filter redraws the world arcs.
  useEffect(() => {
    if (!ready || worldFor.current === filterKey) return
    let off = false
    loadWorld(institution, dates).then((world) => {
      if (off) return
      placesRef.current = world
      arcsRef.current = world
      levelFor.current = ""
      applyLevelRef.current()
      worldFor.current = filterKey
      setWorldVersion((v) => v + 1)
    }).catch(() => {})
    return () => { off = true }
  }, [filterKey, ready])

  // A picked country opens into its sites: each site's arc to its museum, as on the live map.
  useEffect(() => {
    siteArcsRef.current = []
    setSitesFor(null)
    // A picked country draws its sites over the countries; cleared, the zoom picks the arcs again.
    levelFor.current = ""
    if (!country) { applyLevelRef.current(); return }
    arcsRef.current = placesRef.current
    let off = false
    loadArcs(institution, dates, country)
      .then((rows) => {
        if (off) return
        const sum = new Map<string, Arc>()
        for (const r of rows) {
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
  }, [country, filterKey])

  // Once the pick changes, moves are flown again.
  useEffect(() => { if (openedWith.current !== null && openedWith.current !== pickKey()) openedWith.current = null }, [country, site, filterKey])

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
  }, [country, sitesFor, worldVersion, ready])

  return (
    <div className="fd-mapbox">
      <div ref={box} className="fd-mapcanvas" />
      <p className="fd-mapcredit"><a href="https://protomaps.com" target="_blank" rel="noopener noreferrer">Protomaps</a> | © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a></p>
      <div className="fd-mapzoom">
        <button type="button" onClick={() => mapRef.current?.zoomIn()} aria-label={t("zoomIn")} title={t("zoomIn")}><Plus {...ICON} /></button>
        <button type="button" onClick={() => mapRef.current?.zoomOut()} aria-label={t("zoomOut")} title={t("zoomOut")}><Minus {...ICON} /></button>
      </div>
      <div className="fd-mapctl">
        <button type="button" onClick={() => fit(false)} aria-label={t("fit")} title={t("fit")}><Scan {...ICON} /></button>
        <button type="button" className="fd-fullbtn" onClick={onFull} aria-label={full ? t("half") : t("full")} title={full ? t("half") : t("full")}>{full ? <Minimize2 {...ICON} /> : <Maximize2 {...ICON} />}</button>
        <button type="button" onClick={onClose} aria-label={t("close")} title={t("close")}><X {...ICON} /></button>
      </div>
    </div>
  )
}
