import { hasLocale } from "next-intl"
import { getRequestConfig } from "next-intl/server"
import en from "@/messages/en.json"
import { routing } from "./routing"

type Messages = { [key: string]: string | Messages }

// A text missing from a translation shows in English.
function withFallback(base: Messages, translated: Messages): Messages {
  const merged: Messages = { ...base }
  for (const [key, value] of Object.entries(translated)) {
    const fallback = base[key]
    merged[key] = typeof value === "object" && typeof fallback === "object" ? withFallback(fallback, value) : value
  }
  return merged
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale
  if (locale === routing.defaultLocale) return { locale, messages: en }
  const translated = (await import(`../messages/${locale}.json`)).default
  return { locale, messages: withFallback(en, translated) }
})
