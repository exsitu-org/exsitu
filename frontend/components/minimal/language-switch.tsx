"use client"

import { useLocale, useTranslations } from "next-intl"
import { getPathname, usePathname } from "@/i18n/navigation"
import { routing } from "@/i18n/routing"
import { track } from "@/lib/analytics"

// The same page in the other languages, with whatever is picked (?place=…&map=1) kept.
// A full load, so every text and number is rendered again in the chosen language.
export function LanguageSwitch() {
  const t = useTranslations("nav")
  const current = useLocale()
  const path = usePathname()
  return (
    <span className="fd-lang" role="group" aria-label={t("language")}>
      {routing.locales.map((locale) => {
        const href = getPathname({ href: path, locale })
        return (
          <a key={locale} href={href} lang={locale} hrefLang={locale} className={locale === current ? "fd-on" : undefined} aria-current={locale === current ? "true" : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
              e.preventDefault()
              track("language_change", { value: locale })
              window.location.assign(href + window.location.search + window.location.hash)
            }}>{locale.toUpperCase()}</a>
        )
      })}
    </span>
  )
}
