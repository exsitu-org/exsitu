import { sourceHost } from "@/lib/source-host"
import { eraOf } from "@/lib/era-buckets"
import { Suspense, type ReactNode } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { Link } from "@/i18n/navigation"
import { EntityPage } from "@/components/entity-page"
import { CiteButton } from "@/components/minimal/cite-button"
import { RecordBackLink } from "@/components/minimal/record-back-link"
import { OwnRecord } from "@/components/minimal/own-record"
import { MinimalShell } from "@/components/minimal/shell"
import { fetchObject } from "@/lib/entity-data"
import { artifactCorrectionUrl } from "@/lib/correction-link"
import { imageCreditLine } from "@/lib/image-rights"
import { displayImage, LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { louvreSoughtStatus } from "@/lib/louvre-image-server"
import { MAP_DEFAULT_TITLE, objectPreviewImage, withSiteName } from "@/lib/map-title"
import { objectFeedUrl } from "@/lib/object-map-url"
import { displayObjectDate } from "@/lib/object-date"
import { countryDisplay, countryOriginDisplay, siteDisplay } from "@/lib/origin-display"
import { originFromLabel } from "@/lib/place-label"
import { placeSearchHref } from "@/lib/place-search-href"
import { OTHER_PLACES, otherPlaceSite } from "@/lib/other-places"
import { siteUrl } from "@/lib/site"
import { museumCityParams } from "@/lib/museum-cities"
import { siteKey } from "@/lib/site-key"
import { arcOf } from "@/lib/record-arc"
import { MakerLinks } from "@/components/minimal/maker-links"
import { recordData, scriptJson } from "@/lib/record-data"
import { slugify } from "@/lib/slug"
import { isWithdrawn, withdrawnSourceUrl } from "@/lib/withdrawn"
import type { MuseumObject } from "@/types"

export const revalidate = 600

type Props = { params: Promise<{ locale: string; id: string }> }

const clean = (v?: string | null) => (v && v.trim() !== "" ? v.trim() : null)

// The link text in a record can carry a title; the host says where it leads.
function hostOf(url: string) {
  try { return sourceHost(url) } catch { return url }
}

function facts(o: MuseumObject, locale: string) {
  const a = o.attributes
  const country = clean(a.country_en)
  const origin = originFromLabel(a, (name) => siteDisplay(name, country, locale))
  const label = country && countryDisplay(country, locale)
  const originText = locale !== "en" ? countryOriginDisplay(origin, country, locale) : origin && label && !origin.toLowerCase().includes(label.toLowerCase()) ? `${origin}, ${label}` : origin ?? label
  const institution = clean(a.institution_name)
  const institutionCity = clean(a.institution_city_en)
  return { a, originText, institution, institutionCity, inventory: clean(a.inventory_number) }
}

// The t("from") value with its site and country leading to their own views, as in the feed's panel.
type Origin = { label: string; country_en: string | null }

/** A record naming several places ("Egypt or Syria"): each place the map draws is a link. */
function splitOriginLinks(text: string, origins: Origin[], locale: string): ReactNode {
  const parts: ReactNode[] = []
  let rest = text
  for (const o of origins) {
    const stored = o.label.replace(/\?$/, "")
    // The text names places without their country, so only names it spells the same way are found.
    const name = siteDisplay(stored, null, locale)
    const at = rest.indexOf(name)
    if (!o.country_en || at < 0) continue
    const params: Record<string, string> = { place: o.country_en }
    if (stored !== o.country_en) params.site = o.label
    parts.push(rest.slice(0, at), <Link key={parts.length} href={`/?${new URLSearchParams(params)}`} className="fd-lk">{name}</Link>)
    rest = rest.slice(at + name.length)
  }
  return parts.length ? <span key="o">{parts}{rest}</span> : <a key="o" href={placeSearchHref(text, locale)} className="fd-lk">{text}</a>
}

function originLinks(text: string, country: string | null, site: string | null, locale: string, otherSite: string | null = null): ReactNode {
  const link = (params: Record<string, string>, name: string) => <Link href={`/?${new URLSearchParams(params)}`} className="fd-lk">{name}</Link>
  // No country: its group under "Other places", else the search for the name.
  if (!country && otherSite) return <span key="o">{link({ place: OTHER_PLACES, site: otherSite }, text)}</span>
  const countryLabel = country ? countryDisplay(country, locale) : ""
  const siteLabel = site ? siteDisplay(site, country, locale) : ""
  // No country, so no place view: the name opens the search for it.
  if (!country) return <a key="o" href={placeSearchHref(text, locale)} className="fd-lk">{text}</a>
  const at = text.lastIndexOf(countryLabel)
  if (at < 0) return text
  const head = text.slice(0, at)
  const s = site ? head.indexOf(siteLabel) : -1
  return <span key="o">
    {site && s >= 0 ? <>{head.slice(0, s)}{link({ place: country, site }, siteLabel)}{head.slice(s + siteLabel.length)}</> : head}
    {link({ place: country }, countryLabel)}{text.slice(at + countryLabel.length)}
  </span>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params
  const t = await getTranslations({ locale, namespace: "record" })
  const result = await fetchObject(id)
  if (result.status !== "ok") return { robots: { index: false } }
  const { a, originText, institution, inventory } = facts(result.object, locale)
  const label = inventory ?? t("artifactNumber", { id })
  const title = withSiteName(label)
  const description = [originText && institution ? `${originText} → ${institution}` : originText ?? institution, displayObjectDate(a.object_date, locale)]
    .filter(Boolean).join(" · ") || undefined
  const url = localeUrl(`/object/${id}`, locale)
  const image = objectPreviewImage(id, label, locale)
  return {
    // The tab and search engines name the place too; a shared link shows it under the title already.
    // A museum's raw list of places ("Sénégal < Afrique ; Turquie < Asie") is no title.
    title: originText && originText.length <= 80 && !originText.includes("<") ? withSiteName(`${label}, ${originText}`) : title,
    description,
    alternates: { ...localeAlternates(`/object/${id}`, locale), types: { "application/ld+json": siteUrl(`/api/linked-data/objects/${id}`) } },
    robots: isWithdrawn(result.object) ? { index: false } : undefined,
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function ObjectPage({ params }: Props) {
  const { locale, id } = await params
  setRequestLocale(locale)
  const t = await getTranslations("record")
  const result = await fetchObject(id)
  if (result.status === "missing") notFound()
  if (result.status === "error") {
    return (
      <EntityPage kind={t("artifact")} title={t("artifactNumber", { id })} mapHref={objectFeedUrl(null)}>
        <Suspense><RecordBackLink id={id} /></Suspense>
        <p className="fd-muted">{t("loadFailed")}</p>
      </EntityPage>
    )
  }
  const o = result.object
  const { a, originText, institution, institutionCity, inventory } = facts(o, locale)
  const label = inventory ?? t("artifactNumber", { id })
  const sought = await louvreSoughtStatus(a.img_url)
  const photo = isWithdrawn(o) || sought ? null : displayImage(a.img_url, a.image_rights)
  const sourceUrl = isWithdrawn(o) ? withdrawnSourceUrl(o) : clean(a.source_link)
  const date = displayObjectDate(a.object_date, locale)

  const a_ = { title: a.title, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, place_name_normalized: a.place_name_normalized, country_en: a.country_en, latitude: a.latitude, longitude: a.longitude, manual_latitude: a.manual_latitude, manual_longitude: a.manual_longitude, geocoding_status: a.geocoding_status, source_link: a.source_link }
  const rows: [string, ReactNode][] = []
  // The same credit row as in the panel a picture opens.
  if (photo) rows.push([t("imageCredit"), imageCreditLine(a.institution_name ?? "", a.image_rights)])
  else if (!a.img_url?.trim()) rows.push([t("imageLabel"), t("imageNotOpen")])
  const country = clean(a.country_en)
  const siteName = clean(a.place_name_normalized) ?? clean(a.place_name)
  const ownSite = siteName && country && siteKey(siteName) !== siteKey(country) ? siteName : null
  const splitOrigins: Origin[] = (a as { origins?: Origin[] }).origins ?? []
  rows.push([t("from"), originText && !/^n\/?a$/i.test(originText) ? (!country && splitOrigins.length ? splitOriginLinks(originText, splitOrigins, locale) : originLinks(originText, country, ownSite, locale, otherPlaceSite(a))) : t("notRecorded")])
  const maker = clean(a.maker)
  if (maker) rows.push([t("maker"), <MakerLinks key="m" maker={maker} locale={locale} />])
  const cityPlace = institutionCity && museumCityParams(institutionCity)
  if (institution) {
    rows.push([
      t("institution"),
      <span key="i">
        <Link href={`/collection/${slugify(institution)}`} className="fd-lk">{institution}</Link>
        {institutionCity ? <>, <span style={{ whiteSpace: "nowrap" }}>{cityPlace ? <Link href={`/?${new URLSearchParams(cityPlace)}`} className="fd-lk">{institutionCity}</Link> : institutionCity}</span></> : null}
      </span>,
    ])
  }
  if (inventory) rows.push([t("inventoryNumber"), <Link key="i" href={`/object/${o.id}`} className="fd-lk">{inventory}</Link>])
  if (sought) rows.push([t("louvreStatus"), "Œuvre recherchée"])
  const era = date ? eraOf(o, displayObjectDate(a.object_date)) : null
  if (date) rows.push([t("date"), era ? <Link key="d" href={`/?${new URLSearchParams({ era: era.id })}`} className="fd-lk">{date}</Link> : date])
  if (a.acquisition_year) rows.push([t("acquisitionYear"), String(a.acquisition_year)])
  if (sourceUrl) {
    rows.push([
      t("source"),
      <a key="s" href={sourceUrl} style={{ wordBreak: "break-all" }}>
        {hostOf(sourceUrl)}
      </a>,
    ])
  }

  // Always in English, as in the API, whichever language the page is read in.
  const named = facts(o, "en").originText
  const data = isWithdrawn(o) ? null : recordData({
    id, label, inventory, institution, institutionCity, sourceUrl, country: country && countryDisplay(country, "en"),
    origin: named && !/^n\/?a$/i.test(named) ? named : null, located: !!ownSite,
    latitude: a.manual_latitude ?? a.latitude, longitude: a.manual_longitude ?? a.longitude, date: displayObjectDate(a.object_date) || null,
  })

  const citable = { id, inventory_number: a.inventory_number, institution_name: a.institution_name, place_name: a.place_name, source_link: sourceUrl }
  const image = photo ? <img src={resolveImageSrc(photo.url, LARGE_WIDTH)} alt={label} decoding="async" /> : null
  return (
    <MinimalShell>
      {data && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(data) }} />}
      <main className="fd-rec-page">
        <Suspense><RecordBackLink id={id} artifact={citable} /></Suspense>
        <div className="fd-info-sheet fd-rec">
          <OwnRecord key={id} object={o} photo={photo?.url ?? null} id={id} links={{ country, site: ownSite, institution, year: a.acquisition_year }} title={label} heading="h1" source={sourceUrl} image={image} rows={rows}
            from={originText && !/^n\/?a$/i.test(originText) ? originText : t("placeNotRecorded")} institution={institution} arc={arcOf(a)}
            actions={<>
              <CiteButton artifact={citable} />
              <Link href={objectFeedUrl(o)}>{t("openOnMap")}</Link>
              <a href={artifactCorrectionUrl({ id, ...a_ })}>{t("feedback")}</a>
            </>} />
        </div>
      </main>
    </MinimalShell>
  )
}
