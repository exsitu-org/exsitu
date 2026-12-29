import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { localeAlternates, localeUrl, openGraphLocale } from "@/i18n/alternates"
import FeedClient from "@/components/minimal/feed-client"
import { fetchArcTotals, findGroup, groupByInstitution, groupByPlace } from "@/lib/arc-index"
import { MAP_DEFAULT_TITLE, mapPreviewImage, mapTitle, withSiteName, SITE_PREVIEW_IMAGE } from "@/lib/map-title"
import { slugify } from "@/lib/slug"
import { parseImageUses } from "@/lib/image-uses"

export const dynamic = "force-dynamic"

type Params = { [key: string]: string | string[] | undefined }
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

function names(related: { name: string }[], locale: string, countries: boolean, max = 3) {
  const shown = related.slice(0, max).map((r) => countries ? countryDisplay(r.name, locale) : r.name)
  return related.length > max ? `${shown.join(", ")} +${related.length - max}` : shown.join(", ")
}

// A page's openGraph replaces the layout's entirely, so each block is written out in full.
function pageMetadata(o: {
  title: string
  description?: string
  canonical: string
  locale: string
  narrowed?: boolean
  image: { url: string; width: number; height: number; alt: string }
  robots?: Metadata["robots"]
}): Metadata {
  return {
    title: { absolute: o.title },
    ...(o.description ? { description: o.description } : {}),
    // A narrowed view is noindex and names no canonical: apps that follow canonical (Telegram) would show the country's preview instead of this view's.
    ...(o.narrowed ? {} : { alternates: localeAlternates(o.canonical, o.locale) }),
    ...(o.robots ? { robots: o.robots } : {}),
    openGraph: { locale: openGraphLocale(o.locale), title: o.title, ...(o.description ? { description: o.description } : {}), ...(o.narrowed ? {} : { url: localeUrl(o.canonical, o.locale) }), siteName: MAP_DEFAULT_TITLE, type: "website", images: [o.image] },
    twitter: { card: o.image.width === o.image.height ? "summary" : "summary_large_image", title: o.title, ...(o.description ? { description: o.description } : {}), images: [o.image.url] },
  }
}

// The permanent pages are /place/<slug> and /collection/<slug>; the home page with a
// place or museum picked previews like them but points search engines there.
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Params> }

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "meta" })
  const p = await searchParams
  const place = one(p.place)
  const site = one(p.site)
  const precise = place && site ? one(p.precise) : undefined
  const institution = one(p.institution)
  if (!place && !institution) {
    return pageMetadata({
      title: "exsitu.org",
      description: t("explore"),
      canonical: "/",
      locale,
      image: SITE_PREVIEW_IMAGE,
    })
  }

  const arcs = await fetchArcTotals()
  const group = place ? findGroup(groupByPlace(arcs), place) : findGroup(groupByInstitution(arcs), institution!)
  if (!group) return { robots: { index: false } }

  const narrowed = !!site || !!(place && institution)
  const view = place ? { place: group.name, site, precise, institution } : { institution: group.name }
  const title = withSiteName(mapTitle(view, locale)!)
  // A picked site has no count of its own here: the country's totals would describe the wrong place.
  const description = site ? t("from", { place: site.split("|").length > 1 ? countryDisplay(group.name, locale) : [precise, siteDisplay(site, group.name, locale), countryDisplay(group.name, locale)].filter(Boolean).join(", ") }) : `${t("artifacts", { count: group.count })} · ${names(group.related, locale, !place)}`
  const image = mapPreviewImage(view, locale)
  const canonical = place ? `/place/${slugify(group.name)}` : `/collection/${slugify(group.name)}`
  return pageMetadata({ title, description, canonical, locale, narrowed, image, robots: narrowed ? { index: false, follow: true } : undefined })
}

export default async function HomePage({ params, searchParams }: Props) {
  setRequestLocale((await params).locale)
  const p = await searchParams
  return (
    <FeedClient
      country={one(p.place) ?? null}
      site={one(p.site)}
      precise={one(p.place) && one(p.site) ? one(p.precise) : undefined}
      institution={one(p.institution)}
      era={one(p.era)}
      migration={one(p.migration)}
      images={parseImageUses(one(p.images))?.join(",")}
      search={one(p.search) === "1"}
      level={one(p.level) === "places" || one(p.level) === "sites" || one(p.level) === "spots" ? (one(p.level) as "places" | "sites" | "spots") : undefined}
      searchQuery={one(p.q)?.trim() || undefined}
      view={one(p.view) === "rows" || one(p.view) === "grid" || one(p.view) === "group" || one(p.view) === "list" ? (one(p.view) as "rows" | "grid" | "group" | "list") : "column"}
    />
  )
}
