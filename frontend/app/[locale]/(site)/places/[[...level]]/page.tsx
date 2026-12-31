import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { notFound } from "next/navigation"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { PlacesTable, type PlaceRow } from "@/components/minimal/sort-table"
import { placeGroups, placeList } from "@/lib/entity-data"
import { listedPlaceRow } from "@/lib/listed-place-row"
import { countryDisplay } from "@/lib/origin-display"
import { pageMeta } from "@/lib/page-meta"
import { placeDisplayLabels } from "@/lib/place-label"

export const revalidate = 3600

type Props = { params: Promise<{ locale: string; level?: string[] }> }

// The three levels of Search: /places, /places/sites, /places/spots.
const LEVELS = ["places", "sites", "spots"] as const
type Level = (typeof LEVELS)[number]
const pathOf = (level: Level) => (level === "places" ? "/places" : `/places/${level}`)
// Sites run to thousands: the page comes with the ones with the most artifacts, the table reads the rest.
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
  const placeNames = Object.fromEntries(groups.map((g) => [g.name, countryDisplay(labels.get(g.name) ?? g.name, locale)]))

  let total = 0
  let rows: PlaceRow[] = []
  if (level === "places") {
    total = groups.length
    rows = [...groups].sort((a, b) => b.count - a.count).map((g) => ({
      key: g.name, href: `/?${new URLSearchParams({ place: g.name })}`, name: placeNames[g.name], count: g.count,
      more: [...g.related].sort((a, b) => b.count - a.count).slice(0, 3).map((r) => r.name).join(", "),
    }))
  } else {
    const list = await placeList(level)
    total = list.length
    rows = list.slice(0, SHOWN).map((r) => listedPlaceRow(r, placeNames, locale))
  }

  return (
    <MinimalShell title={t("places")}>
      <div className="fd-doc fd-titled">
        <section className="hero">
          <h1>{t(level)}</h1>
          <nav className="btns fd-choice" aria-label={t("places")}>
            {LEVELS.map((l) => <Link key={l} href={pathOf(l)} aria-current={l === level ? "page" : undefined}>{t(l)}</Link>)}
          </nav>
          <p>{rows.length === 0 ? t("noCounts") : t(`${level}Count`, { count: total })}</p>
        </section>
        {rows.length > 0 && (
          <section className="end">
            <PlacesTable key={level} level={level} rows={rows} total={total} placeNames={placeNames} />
          </section>
        )}
      </div>
    </MinimalShell>
  )
}
