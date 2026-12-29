import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { pageMeta } from "@/lib/page-meta"
import { byMonth, UPDATES } from "@/lib/updates"

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "updatesPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/updates", locale })
}

export default async function UpdatesPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("updatesPage")
  const day = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, { ...options, timeZone: "UTC" }).format(new Date(date))
  return (
    <MinimalShell title={t("heading")}>
      <div className="fd-doc fd-titled">
        <main>
          <h1>{t("heading")}</h1>
          {byMonth(UPDATES).map(([month, updates]) => (
            <section key={month}>
              <h2>{day(`${month}-01`, { month: "long", year: "numeric" })}</h2>
              <ul className="rows fd-updates">
                {updates.map((u) => (
                  <li key={"collection" in u ? u.collection : "group" in u ? u.group : u.change}>
                    <time dateTime={u.date}>{day(u.date, { day: "numeric", month: "short" })}</time>
                    <span>
                      {"collection" in u ? <Link href={`/?institution=${encodeURIComponent(u.collection)}`} prefetch={false}>{u.collection}</Link> : "group" in u ? <Link href="/collections">{t(u.group)}</Link> : t(u.change)}
                      {"count" in u && <small>{t("artifacts", { count: u.count })}</small>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </main>
      </div>
    </MinimalShell>
  )
}
