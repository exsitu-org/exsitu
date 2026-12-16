import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { Link } from "@/i18n/navigation"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { EntityArtifactGrid, EntityPage, FactList, type EntitySearchParams } from "@/components/entity-page"
import { collectionBySlug, placeSites } from "@/lib/entity-data"
import { MAP_DEFAULT_TITLE, mapPreviewImage, withSiteName } from "@/lib/map-title"
import { bySlug, slugify } from "@/lib/slug"

export const revalidate = 600

type Props = { params: Promise<{ locale: string; slug: string; place: string; site: string }>; searchParams: EntitySearchParams }

async function details(params: Props["params"]) {
  const { slug, place, site } = await params
  const collection = await collectionBySlug(slug)
  if (!collection) return null
  const country = bySlug(collection.related, place)
  if (!country) return null
  const group = bySlug(await placeSites(country.name, collection.name), site)
  if (!group) return null
  const parent = `/collection/${slugify(collection.name)}/${slugify(country.name)}`
  return { collection, country, group, parent, path: `${parent}/${slugify(group.name)}` }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await details(params)
  if (!d) return { robots: { index: false } }
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "meta" })
  const title = withSiteName(`${siteDisplay(d.group.name, d.country.name, locale)}, ${countryDisplay(d.country.name, locale)} · ${d.collection.name}`)
  const description = t("countFromIn", { count: d.group.count, place: `${siteDisplay(d.group.name, d.country.name, locale)}, ${countryDisplay(d.country.name, locale)}`, collection: d.collection.name })
  const url = localeUrl(d.path, locale)
  const image = mapPreviewImage({ place: d.country.name, site: d.group.name, institution: d.collection.name }, locale)
  return {
    title,
    description,
    alternates: localeAlternates(d.path, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function CollectionSitePage({ params, searchParams }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("entity")
  const d = await details(params)
  if (!d) notFound()
  const { collection, country, group, parent, path } = d
  const view = { place: country.name, site: group.name, institution: collection.name }
  const map = new URLSearchParams({ ...view, map: "1" })
  return (
    <EntityPage kind={t("site")} title={`${siteDisplay(group.name, country.name, locale)} · ${collection.name}`} mapHref={`/?${map}`}>
      <FactList rows={[
        [t("place"), <Link key={parent} href={parent} className="fd-lk">{countryDisplay(country.name, locale)}</Link>],
        [t("siteEverywhere"), <Link key="s" href={`/place/${slugify(country.name)}/site/${slugify(group.name)}`} className="fd-lk">{siteDisplay(group.name, country.name, locale)}</Link>],
        [t("collection"), <Link key="c" href={`/collection/${slugify(collection.name)}`} className="fd-lk">{collection.name}</Link>],
        [t("located"), group.count.toLocaleString(locale)],
      ]} />
      <EntityArtifactGrid view={view} path={path} searchParams={searchParams} />
    </EntityPage>
  )
}
