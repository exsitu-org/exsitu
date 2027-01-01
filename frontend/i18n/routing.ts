import { defineRouting } from "next-intl/routing"

// English keeps the addresses it has; the other languages sit under /de/…, /fr/… and /tr/….
// The address alone decides the language (no cookie, no guessing from the browser), so a
// shared link reads the same for everyone and search engines can index each language.
export const routing = defineRouting({
  locales: ["en", "de", "fr", "tr"],
  defaultLocale: "en",
  localePrefix: "as-needed",
  localeDetection: false,
  localeCookie: false,
  alternateLinks: false,
})

export type Locale = (typeof routing.locales)[number]
