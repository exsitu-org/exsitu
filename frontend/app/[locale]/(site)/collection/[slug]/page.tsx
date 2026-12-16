import { countryDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { EntityArtifactGrid, EntityPage, FactList, LinkList, type EntitySearchParams } from "@/components/entity-page"
import { collectionBySlug, placeGroups } from "@/lib/entity-data"
import { MAP_DEFAULT_TITLE, mapPreviewImage, mapTitle, withSiteName } from "@/lib/map-title"
import { placeDisplayLabels } from "@/lib/place-label"
import { bySlug, slugify } from "@/lib/slug"

export const revalidate = 86400

type Props = { params: Promise<{ locale: string; slug: string }>; searchParams: EntitySearchParams }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params
  const group = await collectionBySlug(slug)
  if (!group) return { robots: { index: false } }
  const title = withSiteName(mapTitle({ institution: group.name })!)
  const t = await getTranslations({ locale, namespace: "meta" })
  const shown = group.related.slice(0, 3).map((r) => r.name).join(", ")
  const more = group.related.length > 3 ? ` +${group.related.length - 3}` : ""
  const description = `${t("located", { count: group.count })} · ${shown}${more}`
  const url = localeUrl(`/collection/${slugify(group.name)}`, locale)
  const image = mapPreviewImage({ institution: group.name }, locale)
  return {
    title,
    description,
    alternates: localeAlternates(`/collection/${slugify(group.name)}`, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function CollectionPage({ params, searchParams }: Props) {
  const { locale, slug } = await params
  setRequestLocale(locale)
  const t = await getTranslations("entity")
  const group = await collectionBySlug(slug)
  if (!group) notFound()
  const places = await placeGroups()
  const labels = placeDisplayLabels(places.map((g) => g.name))

  return (
    <EntityPage kind={t("collection")} title={group.name} mapHref={`/?institution=${encodeURIComponent(group.name)}&map=1`}>
      <FactList rows={[[t("located"), group.count.toLocaleString(locale)], [t("placesOfOrigin"), String(group.related.length)]]} />
      <EntityArtifactGrid view={{ institution: group.name }} path={`/collection/${slugify(group.name)}`} searchParams={searchParams} />
      <LinkList
        heading={t("from")}
        items={group.related.flatMap((r) => {
          const place = bySlug(places, slugify(r.name))
          return place ? [{ href: `/collection/${slugify(group.name)}/${slugify(r.name)}`, label: countryDisplay(labels.get(place.name) ?? place.name, locale), count: r.count }] : []
        })}
      />
    </EntityPage>
  )
}
