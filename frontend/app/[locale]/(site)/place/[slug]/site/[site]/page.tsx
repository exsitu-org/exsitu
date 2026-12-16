import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { Link } from "@/i18n/navigation"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { EntityArtifactGrid, EntityPage, FactList, type EntitySearchParams } from "@/components/entity-page"
import { placeBySlug, placeSites } from "@/lib/entity-data"
import { MAP_DEFAULT_TITLE, mapPreviewImage, withSiteName } from "@/lib/map-title"
import { bySlug, slugify } from "@/lib/slug"

export const revalidate = 600

type Props = { params: Promise<{ locale: string; slug: string; site: string }>; searchParams: EntitySearchParams }

async function siteDetails(params: Props["params"]) {
  const { slug, site } = await params
  const country = await placeBySlug(slug)
  if (!country) return null
  const group = bySlug(await placeSites(country.name), site)
  if (!group) return null
  const parent = `/place/${slugify(country.name)}`
  const path = `${parent}/site/${slugify(group.name)}`
  return { country, group, parent, path }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const details = await siteDetails(params)
  if (!details) return { robots: { index: false } }
  const { country, group, path } = details
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "meta" })
  const title = withSiteName(`${siteDisplay(group.name, country.name, locale)}, ${countryDisplay(country.name, locale)}`)
  const description = t("countFrom", { count: group.count, place: `${siteDisplay(group.name, country.name, locale)}, ${countryDisplay(country.name, locale)}` })
  const url = localeUrl(path, locale)
  const image = mapPreviewImage({ place: country.name, site: group.name }, locale)
  return {
    title,
    description,
    alternates: localeAlternates(path, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function SitePage({ params, searchParams }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("entity")
  const details = await siteDetails(params)
  if (!details) notFound()
  const { country, group, parent, path } = details
  const view = { place: country.name, site: group.name }
  const map = new URLSearchParams({ ...view, map: "1" })
  return (
    <EntityPage kind={t("site")} title={siteDisplay(group.name, country.name, locale)} mapHref={`/?${map}`}>
      <FactList rows={[
        [t("place"), <Link key={parent} href={parent} className="fd-lk">{countryDisplay(country.name, locale)}</Link>],
        [t("located"), group.count.toLocaleString(locale)],
      ]} />
      <EntityArtifactGrid view={view} path={path} searchParams={searchParams} />
    </EntityPage>
  )
}
