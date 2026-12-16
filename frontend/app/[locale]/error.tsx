"use client"

import { useLocale, useTranslations } from "next-intl"
import { getPathname } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"

export default function Error({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = useTranslations("page")
  const home = getPathname({ href: "/", locale: useLocale() })
  return (
    <MinimalShell>
      <main className="fd-doc">
        <p>{t("wrong")}</p>
        <p>
          <button type="button" className="fd-lk" onClick={() => reset()}>{t("refresh")}</button>
          {" "}
          <a href={home} className="fd-lk">{t("home")}</a>
        </p>
      </main>
    </MinimalShell>
  )
}
