import type { Metadata } from "next"
import { siteUrl } from "@/lib/site"
import { getPathname } from "./navigation"
import { routing, type Locale } from "./routing"

export const localeUrl = (path: string, locale: string) => siteUrl(getPathname({ href: path, locale: locale as Locale }))

export const openGraphLocale = (locale: string) => locale === "de" ? "de_DE" : locale === "fr" ? "fr_FR" : locale === "tr" ? "tr_TR" : "en_US"

// The canonical address of a translated page in its own language, and the same page in the others.
export function localeAlternates(path: string, locale: string): NonNullable<Metadata["alternates"]> {
  return {
    canonical: localeUrl(path, locale),
    languages: Object.fromEntries([...routing.locales.map((l) => [l, localeUrl(path, l)]), ["x-default", localeUrl(path, routing.defaultLocale)]]),
  }
}
