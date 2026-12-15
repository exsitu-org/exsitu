import { eraOf } from "@/lib/era-buckets"
import type { ReactNode } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { EntityPage } from "@/components/entity-page"
import { CiteButton } from "@/components/minimal/cite-button"
import { RecordBody } from "@/components/minimal/record"
import { MinimalShell } from "@/components/minimal/shell"
import { fetchObject } from "@/lib/entity-data"
import { artifactCorrectionUrl } from "@/lib/correction-link"
import { imageCreditLine } from "@/lib/image-rights"
import { displayImage, LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { louvreSoughtStatus } from "@/lib/louvre-image-server"
import { MAP_DEFAULT_TITLE, objectPreviewImage, withSiteName } from "@/lib/map-title"
import { objectFeedUrl } from "@/lib/object-map-url"
import { displayObjectDate } from "@/lib/object-date"
import { originFromLabel } from "@/lib/place-label"
import { siteUrl } from "@/lib/site"
import { siteKey } from "@/lib/site-key"
import { arcOf } from "@/lib/record-arc"
import { slugify } from "@/lib/slug"
import { isWithdrawn, withdrawnSourceUrl } from "@/lib/withdrawn"
import type { MuseumObject } from "@/types"

export const revalidate = 600

type Props = { params: Promise<{ id: string }> }

const clean = (v?: string | null) => (v && v.trim() !== "" ? v.trim() : null)

// The link text in a record can carry a title; the host says where it leads.
function hostOf(url: string) {
  try { return new URL(url).hostname } catch { return url }
}

function facts(o: MuseumObject) {
  const a = o.attributes
  const origin = originFromLabel(a)
  const country = clean(a.country_en)
  const originText = origin && country && !origin.toLowerCase().includes(country.toLowerCase()) ? `${origin}, ${country}` : origin ?? country
  const institution = clean(a.institution_name)
  const institutionCity = clean(a.institution_city_en)
  return { a, originText, institution, institutionCity, inventory: clean(a.inventory_number) }
}

// The "From" value with its site and country leading to their own views, as in the feed's panel.
type Origin = { label: string; country_en: string | null }

/** A record naming several places ("Egypt or Syria"): each place the map draws is a link. */
function splitOriginLinks(text: string, origins: Origin[]): ReactNode {
  const parts: ReactNode[] = []
  let rest = text
  for (const o of origins) {
    const name = o.label.replace(/\?$/, "")
    const at = rest.indexOf(name)
    if (!o.country_en || at < 0) continue
    const params: Record<string, string> = { place: o.country_en }
    if (name !== o.country_en) params.site = o.label
    parts.push(rest.slice(0, at), <Link key={parts.length} href={`/?${new URLSearchParams(params)}`} className="fd-lk">{name}</Link>)
    rest = rest.slice(at + name.length)
  }
  return parts.length ? <span key="o">{parts}{rest}</span> : text
}

function originLinks(text: string, country: string | null, site: string | null): ReactNode {
  const link = (params: Record<string, string>, name: string) => <Link href={`/?${new URLSearchParams(params)}`} className="fd-lk">{name}</Link>
  const at = country ? text.lastIndexOf(country) : -1
  if (!country || at < 0) return text
  const head = text.slice(0, at)
  const s = site ? head.indexOf(site) : -1
  return <span key="o">
    {site && s >= 0 ? <>{head.slice(0, s)}{link({ place: country, site }, site)}{head.slice(s + site.length)}</> : head}
    {link({ place: country }, country)}{text.slice(at + country.length)}
  </span>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  const result = await fetchObject(id)
  if (result.status !== "ok") return { robots: { index: false } }
  const { a, originText, institution, inventory } = facts(result.object)
  const label = inventory ?? `Artifact ${id}`
  const title = withSiteName(label)
  const description = [originText && institution ? `${originText} → ${institution}` : originText ?? institution, displayObjectDate(a.object_date)]
    .filter(Boolean).join(" · ") || undefined
  const url = siteUrl(`/object/${id}`)
  const image = objectPreviewImage(id, label)
  return {
    title,
    description,
    alternates: { canonical: url, types: { "application/ld+json": siteUrl(`/api/linked-data/objects/${id}`) } },
    robots: isWithdrawn(result.object) ? { index: false } : undefined,
    openGraph: { title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function ObjectPage({ params }: Props) {
  const { id } = await params
  const result = await fetchObject(id)
  if (result.status === "missing") notFound()
  if (result.status === "error") {
    return (
      <EntityPage kind="Artifact" title={`Artifact ${id}`} mapHref={objectFeedUrl(null)}>
        <p className="fd-muted">This record could not be loaded right now.</p>
      </EntityPage>
    )
  }
  const o = result.object
  const { a, originText, institution, institutionCity, inventory } = facts(o)
  const label = inventory ?? `Artifact ${id}`
  const sought = await louvreSoughtStatus(a.img_url)
  const photo = isWithdrawn(o) || sought ? null : displayImage(a.img_url, a.image_rights)
  const sourceUrl = isWithdrawn(o) ? withdrawnSourceUrl(o) : clean(a.source_link)
  const date = displayObjectDate(a.object_date)

  const a_ = { title: a.title, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, place_name_normalized: a.place_name_normalized, country_en: a.country_en, latitude: a.latitude, longitude: a.longitude, manual_latitude: a.manual_latitude, manual_longitude: a.manual_longitude, geocoding_status: a.geocoding_status, source_link: a.source_link }
  const rows: [string, ReactNode][] = []
  // The same credit row as in the panel a picture opens.
  if (photo) rows.push(["Image credit", imageCreditLine(a.institution_name ?? "", a.image_rights)])
  const country = clean(a.country_en)
  const siteName = clean(a.place_name_normalized) ?? clean(a.place_name)
  const ownSite = siteName && country && siteKey(siteName) !== siteKey(country) ? siteName : null
  const splitOrigins: Origin[] = (a as { origins?: Origin[] }).origins ?? []
  rows.push(["From", originText && !/^n\/?a$/i.test(originText) ? (!country && splitOrigins.length ? splitOriginLinks(originText, splitOrigins) : originLinks(originText, country, ownSite)) : "Not recorded"])
  if (institution) {
    rows.push([
      "Institution",
      <span key="i">
        <Link href={`/collection/${slugify(institution)}`} className="fd-lk">{institution}</Link>
        {institutionCity ? <>, <span style={{ whiteSpace: "nowrap" }}>{institutionCity}</span></> : null}
      </span>,
    ])
  }
  if (inventory) rows.push(["Inventory number", <Link key="i" href={`/object/${o.id}`} className="fd-lk">{inventory}</Link>])
  if (sought) rows.push(["Louvre catalogue status", "Œuvre recherchée"])
  const era = date ? eraOf(o, date) : null
  if (date) rows.push(["Date", era ? <Link key="d" href={`/?${new URLSearchParams({ era: era.id })}`} className="fd-lk">{date}</Link> : date])
  if (a.acquisition_year) rows.push(["Acquisition year", String(a.acquisition_year)])
  if (sourceUrl) {
    rows.push([
      "Source record",
      <a key="s" href={sourceUrl} style={{ wordBreak: "break-all" }}>
        {hostOf(sourceUrl)}
      </a>,
    ])
  }

  const image = photo ? <img src={resolveImageSrc(photo.url, LARGE_WIDTH)} alt={label} decoding="async" /> : null
  return (
    <MinimalShell>
      <main className="fd-rec-page">
        <div className="fd-info-sheet fd-rec">
          <RecordBody id={id} links={{ country, site: ownSite, institution, year: a.acquisition_year }} title={label} heading="h1" source={sourceUrl} image={image} rows={rows}
            from={originText && !/^n\/?a$/i.test(originText) ? originText : "Place not recorded"} institution={institution} arc={arcOf(a)}
            actions={<>
              <CiteButton artifact={{ id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: sourceUrl }} />
              <Link href={objectFeedUrl(o)}>Open on map</Link>
              <a href={artifactCorrectionUrl({ id, ...a_ })}>Send feedback</a>
            </>} />
        </div>
      </main>
    </MinimalShell>
  )
}
