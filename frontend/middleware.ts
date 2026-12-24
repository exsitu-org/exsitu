import createIntlMiddleware from "next-intl/middleware"
import { NextResponse, type NextRequest } from "next/server"
import { routing } from "@/i18n/routing"
import { renamedCountry } from "@/lib/country-names.server"
import { canonicalSlugPath } from "@/lib/slug"

// The old map lives on the home page now: /map?place=…&site=…&institution=… opens the
// feed with the map open on the same view; /map?artifactId=… opens the object page; a bare
// /map shows everything. Viewport params (lat, lng, zoom, precise …) are dropped. An older
// spelling of a country (/map?place=Ivory Coast) is renamed on the way.
//
// Every page address also picks its language here (i18n/routing.ts): /de/… and /tr/…, English without.
const intl = createIntlMiddleware(routing)
const LOCALE_PREFIX = new RegExp(`^/(${routing.locales.filter((l) => l !== routing.defaultLocale).join("|")})(?=/|$)`)

// Invisible direction marks, zero-width spaces and byte-order marks, as they stand in an address. Copying
// a link from a chat can add one, and "Iznik" plus such a mark is no site: the feed stayed empty.
const INVISIBLE = /%E2%80%(?:8[BEF]|A[A-E])|%E2%81%A[6-9]|%EF%BB%BF/gi

export function middleware(request: NextRequest) {
  const url = request.nextUrl.clone()
  const search = url.search.replace(INVISIBLE, "")
  if (search !== url.search) {
    url.search = search
    return NextResponse.redirect(url, 308)
  }
  // /place/Ethiopia or /collection/Weltmuseum%20Wien (old /research/… links land here): the page is at its slug.
  const slugPath = canonicalSlugPath(url.pathname)
  if (slugPath) {
    url.pathname = slugPath
    return NextResponse.redirect(url, 308)
  }
  const prefix = LOCALE_PREFIX.exec(url.pathname)?.[0] ?? ""
  const path = url.pathname.slice(prefix.length) || "/"
  if (path !== "/map") {
    if (path !== "/" || !url.searchParams.has("all")) return intl(request)
    url.searchParams.delete("all")
    return NextResponse.redirect(url, 308)
  }

  const q = request.nextUrl.searchParams
  const artifactId = q.get("artifactId")
  url.search = ""
  if (artifactId) {
    url.pathname = `${prefix}/object/${encodeURIComponent(artifactId)}`
    return NextResponse.redirect(url, 308)
  }
  url.pathname = prefix || "/"
  const place = q.get("place")
  const site = q.get("site")
  const institution = q.get("institution")
  if (place) url.searchParams.set("place", renamedCountry(place) ?? place)
  if (site) url.searchParams.set("site", site)
  if (institution) url.searchParams.set("institution", institution)
  url.searchParams.set("map", "1")
  return NextResponse.redirect(url, 308)
}

// Pages only: not the API, the preview image, the sitemaps, Next's own files or anything with a file name.
export const config = { matcher: ["/((?!api/|og$|og/|sitemap/|_next/|.*\\..*).*)"], runtime: "nodejs" }
