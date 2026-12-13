"use client"

import { ArrowRight, ArrowUpRight, Globe } from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { inkFor, stripFor } from "./palette"
import { RecordMap, type Arc } from "./record-map"

export type Connections = { country?: string | null; site?: string | null; institution?: string | null; year?: number | string | null }

const feed = (params: Record<string, string>) => `/?${new URLSearchParams(params)}`

// Where a record leads: its places of origin, its museum, its year. Each is its name and what it is.
function ways({ country, site, institution, year }: Connections) {
  const list: { href: string; name: ReactNode; kind: string }[] = []
  if (country && site) list.push({ href: feed({ place: country, site }), name: site, kind: "Site" })
  if (country) list.push({ href: feed({ place: country }), name: country, kind: "Place" })
  if (country && institution) list.push({ href: feed({ place: country, institution }), name: <>{country} {arrow} {institution}</>, kind: "Arc" })
  if (institution) list.push({ href: feed({ institution }), name: institution, kind: "Collection" })
  if (year) list.push({ href: feed({ migration: `year-${year}` }), name: String(year), kind: "Acquisition year" })
  return list
}

// The arc between two names, drawn with the same line icons as the other arrows.
const arrow = <ArrowRight className="fd-arrow" size={14} strokeWidth={1.5} role="img" aria-label="to" />

// Shares (or copies) the artifact's own address; `shared` says when it was copied.
export function useShare(id: string | number, title: string) {
  const [shared, setShared] = useState("")
  useEffect(() => { setShared("") }, [id])
  const share = async () => {
    const url = `${window.location.origin}/object/${id}`
    try {
      if (navigator.share) await navigator.share({ title, url })
      else { await navigator.clipboard.writeText(url); setShared("Link copied") }
    } catch { /* the share sheet was closed */ }
  }
  return { share, shared }
}

// One record, the same in the panel a picture opens and on the artifact's own page: the
// picture, then its heading, facts, actions, the ways on and its arc. Phones stack them.
export function RecordBody({ id, title, heading: Heading = "h2", from, institution, source, image, rows, actions, links, arc, onNavigate }: {
  id: string | number
  title: string
  heading?: "h1" | "h2"
  from: string
  institution?: string | null
  source: string | null
  image: ReactNode
  rows: [string, ReactNode][]
  actions?: ReactNode
  links: Connections
  arc?: Arc | null
  onNavigate?: () => void
}) {
  const onward = ways(links)
  const { share, shared } = useShare(id, title)
  // No picture, or one that did not load: the record's colour in the feed takes its place.
  const picture = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState<string | number | null>(null)
  useEffect(() => {
    const img = picture.current?.querySelector("img")
    if (img?.complete && img.naturalWidth === 0) setFailed(id) // failed before the page was live
  }, [id])
  const shown = image && failed !== id ? image : null
  const colour = stripFor(/^Artifact( \d+)?$/.test(title) ? String(id) : title)
  const content = shown ?? <span className="fd-info-swatch" style={{ background: colour, color: inkFor(colour) }}>{title}</span>
  return (
    <>
      {source && <a className="fd-info-url" href={source} target="_blank" rel="noopener noreferrer"><Globe size={16} strokeWidth={1.5} aria-hidden="true" /><span>{source}</span><ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" /></a>}
      <div ref={picture} className="fd-info-image" onErrorCapture={() => setFailed(id)}>
        {source ? <a href={source} target="_blank" rel="noopener noreferrer" aria-label={shown ? undefined : `${title}: museum record`}>{content}</a> : content}
      </div>
      <div className="fd-info-side">
      <div className="fd-info-head">
        <Heading>{title}</Heading>
        <p>{from}{institution && <> {arrow} {institution}</>}</p>
      </div>
      <table className="fd-facts">
        <tbody>
          {rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}
        </tbody>
      </table>
      {/* The panel has Share in its bar; the artifact's own page has no bar, so it is here. */}
      {actions && <div className="fd-info-actions">
        <button type="button" onClick={share}>Share</button>
        {actions}
        <span role="status" className="fd-muted">{shared}</span>
      </div>}
      {onward.length > 0 && <nav className="fd-info-links" aria-label="Related">
        <h3>Related</h3>
        <ul>{onward.map((w) => <li key={w.href}><Link href={w.href} prefetch={false} onClick={onNavigate}><span>{w.name}</span><small>{w.kind}</small></Link></li>)}</ul>
      </nav>}
      {arc && <RecordMap arc={arc} label={`${from} → ${institution ?? "museum"}`} onNavigate={onNavigate}
        href={links.country ? feed({ place: links.country, ...(links.site ? { site: links.site } : {}), map: "1" }) : "/?map=1"} />}
      </div>
    </>
  )
}
