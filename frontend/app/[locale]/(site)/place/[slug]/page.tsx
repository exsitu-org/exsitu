import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import { EntityArtifactGrid, EntityPage, FactList, LinkList, type EntitySearchParams } from "@/components/entity-page"
import { collectionGroups, placeBySlug, placeGroups, placeSites } from "@/lib/entity-data"
import { MAP_DEFAULT_TITLE, mapPreviewImage, mapTitle, withSiteName } from "@/lib/map-title"
import { placeDisplayLabels } from "@/lib/place-label"
import { bySlug, slugify } from "@/lib/slug"

export const revalidate = 86400

type Props = { params: Promise<{ locale: string; slug: string }>; searchParams: EntitySearchParams }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params
  const group = await placeBySlug(slug)
  if (!group) return { robots: { index: false } }
  const title = withSiteName(mapTitle({ place: group.name }, locale)!)
  const t = await getTranslations({ locale, namespace: "meta" })
  const shown = group.related.slice(0, 3).map((r) => r.name).join(", ")
  const more = group.related.length > 3 ? ` +${group.related.length - 3}` : ""
  const description = `${t("artifacts", { count: group.count })} · ${shown}${more}`
  const url = localeUrl(`/place/${slugify(group.name)}`, locale)
  const image = mapPreviewImage({ place: group.name }, locale)
  return {
    title,
    description,
    alternates: localeAlternates(`/place/${slugify(group.name)}`, locale),
    openGraph: { locale: openGraphLocale(locale), title, description, url, siteName: MAP_DEFAULT_TITLE, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  }
}

export default async function PlacePage({ params, searchParams }: Props) {
  const { locale, slug } = await params
  setRequestLocale(locale)
  const t = await getTranslations("entity")
  const group = await placeBySlug(slug)
  if (!group) notFound()
  const [institutions, places, sites] = await Promise.all([collectionGroups(), placeGroups(), placeSites(group.name)])
  const labels = placeDisplayLabels(places.map((g) => g.name))
  const label = countryDisplay(labels.get(group.name) ?? group.name, locale)
  const path = `/place/${slugify(group.name)}`

  return (
    <EntityPage kind={t("place")} title={label} mapHref={`/?place=${encodeURIComponent(group.name)}&map=1`}>
      <FactList rows={[[t("artifacts"), group.count.toLocaleString(locale)], [t("institutions"), String(group.related.length)]]} />
      <EntityArtifactGrid view={{ place: group.name }} path={path} searchParams={searchParams} />
      <LinkList heading={t("sites")} items={sites.flatMap((site) => {
        const slug = slugify(site.name)
        return slug && bySlug(sites, slug) === site ? [{ href: `${path}/site/${slug}`, label: siteDisplay(site.name, group.name, locale), count: site.count }] : []
      })} />
      <LinkList
        heading={t("heldBy")}
        items={group.related.flatMap((r) => {
          const inst = bySlug(institutions, slugify(r.name))
          return inst ? [{ href: `/collection/${slugify(inst.name)}/${slugify(group.name)}`, label: inst.name, count: r.count }] : []
        })}
      />
    </EntityPage>
  )
}
