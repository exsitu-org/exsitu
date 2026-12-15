import type { Metadata } from "next"
import FeedClient from "@/components/minimal/feed-client"
import { fetchArcTotals, findGroup, groupByInstitution, groupByPlace } from "@/lib/arc-index"
import { MAP_DEFAULT_TITLE, mapPreviewImage, mapTitle, withSiteName, SITE_PREVIEW_IMAGE } from "@/lib/map-title"
import { slugify } from "@/lib/slug"

export const dynamic = "force-dynamic"

type Params = { [key: string]: string | string[] | undefined }
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

function names(related: { name: string }[], max = 3) {
  const shown = related.slice(0, max).map((r) => r.name)
  return related.length > max ? `${shown.join(", ")} +${related.length - max}` : shown.join(", ")
}

// A page's openGraph replaces the layout's entirely, so each block is written out in full.
function pageMetadata(o: {
  title: string
  description?: string
  canonical: string
  /** A narrowed view names no og:url: messaging apps follow it, and would show the country's card. */
  narrowed?: boolean
  image: { url: string; width: number; height: number; alt: string }
  robots?: Metadata["robots"]
}): Metadata {
  return {
    title: { absolute: o.title },
    ...(o.description ? { description: o.description } : {}),
    alternates: { canonical: o.canonical },
    ...(o.robots ? { robots: o.robots } : {}),
    openGraph: { title: o.title, ...(o.description ? { description: o.description } : {}), ...(o.narrowed ? {} : { url: o.canonical }), siteName: MAP_DEFAULT_TITLE, type: "website", images: [o.image] },
    twitter: { card: o.image.width === o.image.height ? "summary" : "summary_large_image", title: o.title, ...(o.description ? { description: o.description } : {}), images: [o.image.url] },
  }
}

// The permanent pages are /place/<slug> and /collection/<slug>; the home page with a
// place or museum picked previews like them but points search engines there.
export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const p = await searchParams
  const place = one(p.place)
  const site = one(p.site)
  const precise = place && site ? one(p.precise) : undefined
  const institution = one(p.institution)
  if (!place && !institution) {
    return pageMetadata({
      title: "exsitu.org",
      description: "Explore cultural artifacts by place of origin and the institutions that hold them today.",
      canonical: "/",
      image: SITE_PREVIEW_IMAGE,
    })
  }

  const arcs = await fetchArcTotals()
  const group = place ? findGroup(groupByPlace(arcs), place) : findGroup(groupByInstitution(arcs), institution!)
  if (!group) return { robots: { index: false } }

  const narrowed = !!site || !!(place && institution)
  const view = place ? { place: group.name, site, precise, institution } : { institution: group.name }
  const title = withSiteName(mapTitle(view)!)
  // A picked site has no count of its own here: the country's totals would describe the wrong place.
  const description = site ? `Artifacts from ${site.split("|").length > 1 ? group.name : [precise, site, group.name].filter(Boolean).join(", ")}` : `${group.count.toLocaleString("en-US")} artifacts · ${names(group.related)}`
  const image = mapPreviewImage(view)
  const canonical = place ? `/place/${slugify(group.name)}` : `/collection/${slugify(group.name)}`
  return pageMetadata({ title, description, canonical, narrowed, image, robots: narrowed ? { index: false, follow: true } : undefined })
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams
  return (
    <FeedClient
      country={one(p.place) ?? null}
      site={one(p.site)}
      precise={one(p.place) && one(p.site) ? one(p.precise) : undefined}
      institution={one(p.institution)}
      era={one(p.era)}
      migration={one(p.migration)}
      search={one(p.search) === "1"}
      view={one(p.view) === "rows" || one(p.view) === "grid" || one(p.view) === "group" || one(p.view) === "list" ? (one(p.view) as "rows" | "grid" | "group" | "list") : "column"}
    />
  )
}
