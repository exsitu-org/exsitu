import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { notFound } from "next/navigation"
import type { ReactNode } from "react"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { placeGroups, placeList } from "@/lib/entity-data"
import { countryDisplay, siteDisplay } from "@/lib/origin-display"
import { pageMeta } from "@/lib/page-meta"
import { placeDisplayLabels } from "@/lib/place-label"

export const revalidate = 3600

type Props = { params: Promise<{ locale: string; level?: string[] }> }

// The three levels of Search: /places, /places/sites, /places/spots.
const LEVELS = ["places", "sites", "spots"] as const
type Level = (typeof LEVELS)[number]
const pathOf = (level: Level) => (level === "places" ? "/places" : `/places/${level}`)
// Sites run to thousands: the page shows the ones with the most artifacts, Search has all of them.
const SHOWN = 500

function levelOf(segments?: string[]): Level | null {
  if (!segments?.length) return "places"
  return segments.length === 1 && (segments[0] === "sites" || segments[0] === "spots") ? segments[0] : null
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, level: segments } = await params
  const level = levelOf(segments)
  if (!level) return { robots: { index: false } }
  const t = await getTranslations({ locale, namespace: "placesPage" })
  return pageMeta({ title: `${t(level)} | exsitu`, description: t("description"), path: pathOf(level), locale })
}

export default async function PlacesPage({ params }: Props) {
  const { locale, level: segments } = await params
  const level = levelOf(segments)
  if (!level) notFound()
  setRequestLocale(locale)
  const t = await getTranslations("placesPage")
  const groups = await placeGroups()
  const labels = placeDisplayLabels(groups.map((g) => g.name))
  const placeName = (name: string) => countryDisplay(labels.get(name) ?? name, locale)
  const fmt = (n: number) => n.toLocaleString(locale)
  const href = (view: Record<string, string>) => `/?${new URLSearchParams(view)}`

  let total = 0
  let rows: { key: string; href: string; name: string; count: number; more: ReactNode }[] = []
  if (level === "places") {
    total = groups.length
    rows = [...groups].sort((a, b) => b.count - a.count).map((g) => ({
      key: g.name, href: href({ place: g.name }), name: placeName(g.name), count: g.count,
      more: [...g.related].sort((a, b) => b.count - a.count).slice(0, 3).map((r) => r.name).join(", "),
    }))
  } else {
    const list = await placeList(level)
    total = list.length
    rows = list.slice(0, SHOWN).map((r) => {
      const site = r.site ? siteDisplay(r.site, r.country, locale) : null
      const place = r.country ? placeName(r.country) : null
      return {
        key: `${r.country}|${r.site ?? ""}|${r.name}`,
        href: href({ ...(r.country ? { place: r.country } : {}), site: r.site ?? r.name, ...(r.site ? { precise: r.name } : {}) }),
        name: r.site ? r.name : siteDisplay(r.name, r.country, locale),
        count: r.count,
        more: [site, place].filter(Boolean).join(", "),
      }
    })
  }

  return (
    <MinimalShell title={t("places")}>
      <div className="fd-doc fd-titled">
        <section className="hero">
          <h1>{t(level)}</h1>
          <nav className="btns fd-levels" aria-label={t("places")}>
            {LEVELS.map((l) => <Link key={l} href={pathOf(l)} aria-current={l === level ? "page" : undefined}>{t(l)}</Link>)}
          </nav>
          <p>{rows.length === 0 ? t("noCounts") : <>{t(`${level}Count`, { count: total })}{rows.length < total && <> {t("most", { count: rows.length })}</>}</>}</p>
        </section>
        {rows.length > 0 && (
          <section className="end">
            <div className="scroll">
              <table className="table stack fd-places-table">
                <thead>
                  <tr><th>{t("name")}</th><th className="num">{t("artifacts")}</th><th>{level === "places" ? t("heldBy") : t("in")}</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td><Link href={r.href} prefetch={false}>{r.name}</Link></td>
                      <td className="num" data-label={t("artifacts")}>{fmt(r.count)}</td>
                      <td data-label={level === "places" ? t("heldBy") : t("in")}>{r.more}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </MinimalShell>
  )
}
