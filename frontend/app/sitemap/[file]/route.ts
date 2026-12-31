import { notFound } from 'next/navigation'
import { OBJECTS_PER_SITEMAP, collectionGroups, objectIdsInRange, objectSitemapCount, placeGroups, placeSites } from '@/lib/entity-data'
import { siteUrl } from '@/lib/site'
import { slugify, withOwnSlug } from '@/lib/slug'
import { localeUrl } from '@/i18n/alternates'
import { routing } from '@/i18n/routing'

// One sitemap file per request (/sitemap/0.xml, /sitemap/1.xml …), listed by the index at
// /sitemap.xml (app/sitemap.xml/route.ts). Written by hand because Next's sitemap.ts
// takes over /sitemap.xml and leaves no room for an index.
//   0.xml     home, the info pages, every place, site and collection page
//   1.xml …   object pages, OBJECTS_PER_SITEMAP ids each (the limit is 50,000 URLs)
export const revalidate = 86400

const locales = [...routing.locales, "x-default"]

const xml = (urls: { url: string; changefreq: string; priority: number }[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls
    .map((u) => {
      const path = new URL(u.url).pathname
      const alternates = locales.map((locale) => {
        const href = localeUrl(path, locale === "x-default" ? routing.defaultLocale : locale)
        return `<xhtml:link rel="alternate" hreflang="${locale}" href="${href}" />`
      }).join('')
      return `<url><loc>${u.url}</loc><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority>${alternates}</url>`
    })
    .join('')}</urlset>\n`

// /place/<country>/site/<site>. One request per country, a few at a time to spare the API.
async function sitePaths(places: { name: string }[]) {
  const countries = withOwnSlug(places)
  const paths: string[] = []
  for (let i = 0; i < countries.length; i += 8) {
    const batch = await Promise.all(countries.slice(i, i + 8).map(async (c) =>
      withOwnSlug(await placeSites(c.name)).map((s) => `/place/${slugify(c.name)}/site/${slugify(s.name)}`)))
    paths.push(...batch.flat())
  }
  return paths
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const match = /^(\d+)\.xml$/.exec((await params).file)
  if (!match) notFound()
  const id = Number(match[1])
  let urls: { url: string; changefreq: string; priority: number }[]
  if (id === 0) {
    const [places, collections] = await Promise.all([placeGroups(), collectionGroups()])
    urls = [
      { url: siteUrl('/'), changefreq: 'weekly', priority: 1 },
      ...['/about', '/places', '/places/sites', '/places/spots', '/collections', '/methodology', '/developers', '/privacy'].map((path) => ({ url: siteUrl(path), changefreq: 'monthly', priority: 0.6 })),
      ...places.filter((g) => slugify(g.name)).map((g) => ({ url: siteUrl(`/place/${slugify(g.name)}`), changefreq: 'weekly', priority: 0.7 })),
      ...(await sitePaths(places)).map((path) => ({ url: siteUrl(path), changefreq: 'weekly', priority: 0.6 })),
      ...collections.filter((g) => slugify(g.name)).map((g) => ({ url: siteUrl(`/collection/${slugify(g.name)}`), changefreq: 'weekly', priority: 0.7 })),
      // One museum's objects from one country: /collection/<museum>/<country>
      ...collections.filter((g) => slugify(g.name)).flatMap((g) => g.related.filter((r) => slugify(r.name)).map((r) => ({ url: siteUrl(`/collection/${slugify(g.name)}/${slugify(r.name)}`), changefreq: 'weekly', priority: 0.6 }))),
    ]
  } else {
    if (id > (await objectSitemapCount())) notFound()
    const start = (id - 1) * OBJECTS_PER_SITEMAP
    const ids = await objectIdsInRange(start, start + OBJECTS_PER_SITEMAP)
    urls = ids.map((objectId) => ({ url: siteUrl(`/object/${objectId}`), changefreq: 'yearly', priority: 0.4 }))
  }
  return new Response(xml(urls), { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600' } })
}
