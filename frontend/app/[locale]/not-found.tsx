import { useLocale, useTranslations } from "next-intl"
import { getPathname } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"

export const metadata = { title: "Page not found — exsitu", robots: { index: false } }

export default function NotFound() {
  const t = useTranslations("page")
  const home = getPathname({ href: "/", locale: useLocale() })
  return (
    <MinimalShell>
      <main className="fd-doc">
        <p>{t("notFound")}</p>
        <p>
          <a href={home} className="fd-lk">{t("home")}</a>
        </p>
      </main>
    </MinimalShell>
  )
}
