import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { Link } from "@/i18n/navigation"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { EntityArtifactGrid, EntityPage, FactList, LinkList, type EntitySearchParams } from "@/components/entity-page"
import { collectionBySlug, placeSites } from "@/lib/entity-data"
import { MAP_DEFAULT_TITLE, mapPreviewImage, withSiteName } from "@/lib/map-title"
import { bySlug, slugify } from "@/lib/slug"

export const revalidate = 600

type Props = { params: Promise<{ locale: string; slug: string; place: string }>; searchParams: EntitySearchParams }

// One museum's objects from one country (/collection/the-metropolitan-museum-of-art/turkey),
// with the sites of that country the museum holds objects from.
async function details(params: Props["params"]) {
  const { slug, place } = await params
  const collection = await collectionBySlug(slug)
  if (!collection) return null
  const country = bySlug(collection.related, place)
  if (!country) return null
  const parent = `/collection/${slugify(collection.name)}`
  return { collection, country, parent, path: `${parent}/${slugify(country.name)}` }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await details(params)
  if (!d) return { robots: { index: false } }
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "meta" })
  const title = withSiteName(`${countryDisplay(d.country.name, locale)} · ${d.collection.name}`)
  const description = t("countFromIn", { count: d.country.count, place: countryDisplay(d.country.name, locale), collection: d.collection.name })
  const url = localeUrl(d.path, locale)
  const image = mapPreviewImage({ place: d.country.name, institution: d.collection.name }, locale)
  return {
    title,
    description,
    alternates: localeAlternates(d.path, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function CollectionPlacePage({ params, searchParams }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("entity")
  const d = await details(params)
  if (!d) notFound()
  const { collection, country, parent, path } = d
  const sites = await placeSites(country.name, collection.name)
  const map = new URLSearchParams({ place: country.name, institution: collection.name, map: "1" })
  return (
    <EntityPage kind={t("collection")} title={`${countryDisplay(country.name, locale)} · ${collection.name}`} mapHref={`/?${map}`}>
      <FactList rows={[
        [t("collection"), <Link key={parent} href={parent} className="fd-lk">{collection.name}</Link>],
        [t("place"), <Link key="p" href={`/place/${slugify(country.name)}`} className="fd-lk">{countryDisplay(country.name, locale)}</Link>],
        [t("located"), country.count.toLocaleString(locale)],
      ]} />
      <EntityArtifactGrid view={{ place: country.name, institution: collection.name }} path={path} searchParams={searchParams} />
      <LinkList heading={t("sites")} items={sites.map((s) => ({ href: `${path}/${slugify(s.name)}`, label: siteDisplay(s.name, country.name, locale), count: s.count })).filter((i) => i.href.slice(path.length + 1))} />
    </EntityPage>
  )
}
