import type { ReactNode } from "react"
import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { SortTable } from "@/components/minimal/sort-table"
import { collectionCredit } from "@/lib/collection-credit"
import { VHMML_COLLECTIONS } from "@/lib/vhmml-collections"
import { museumCityParams } from "@/lib/museum-cities"
import { countryDisplay } from "@/lib/origin-display"
import { pageMeta } from "@/lib/page-meta"

export const revalidate = 3600

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "collectionsPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/collections", locale })
}

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

type Inst = { name: string; place: string | null; totalObjects: number; geocodedCount: number; addedAt?: string | null; sourceSite?: string | null; imageCredits?: string[] }

async function loadInstitutions(): Promise<{ totals: { total: number; located: number }; institutions: Inst[] } | null> {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/resolver-stats`, { next: { revalidate: 3600 } })
    if (!res.ok) return null
    const d = await res.json()
    return {
      totals: { total: d.totals.totalObjects, located: d.totals.totalGeocoded },
      institutions: d.institutions as Inst[],
    }
  } catch {
    return null
  }
}

// What we know about the collections read directly from the institution (not through an aggregator).
// Licence: what the institution states for what it publishes. Check the source link of a record.
type Licence = { terms: string; images?: true } | { message: "licenceOpenData" | "licenceCc0Marked" }

const DIRECT: Record<string, Licence> = {
  "Ethnologisches Museum": { terms: "CC BY-NC-SA", images: true },
  "Rijksmuseum": { message: "licenceOpenData" },
  "Weltmuseum Wien": { terms: "CC BY-NC-SA 4.0, © KHM", images: true },
  "Art Institute of Chicago": { message: "licenceCc0Marked" },
  "The Metropolitan Museum of Art": { terms: "CC0" },
  "Victoria and Albert Museum": { terms: "© V&A", images: true },
  "Museum für Islamische Kunst": { terms: "CC BY-NC-SA", images: true },
  "The Walters Art Museum": { terms: "CC0" },
  "The Cleveland Museum of Art": { terms: "CC0" },
  "Penn Museum": { terms: "courtesy of the Penn Museum", images: true },
  "Musée du quai Branly – Jacques Chirac": { terms: "© musée du quai Branly – Jacques Chirac" },
  "National Museum of Asian Art": { terms: "CC0" },
  "Cooper Hewitt, Smithsonian Design Museum": { terms: "CC0" },
  "National Museum of African American History and Culture": { terms: "CC0" },
  "Ägyptisches Museum und Papyrussammlung": { terms: "CC BY-NC-SA", images: true },
  "Antikensammlung": { terms: "CC BY-NC-SA", images: true },
  "Museum für Asiatische Kunst": { terms: "CC BY-NC-SA", images: true },
  "Vorderasiatisches Museum": { terms: "CC BY-NC-SA", images: true },
  "Musée du Louvre": { terms: "© Musée du Louvre", images: true },
}

// The site a collection's records link to comes with its counts. Here only where those links are identifiers
// (id.rijksmuseum.nl, n2t.net) or lead to an aggregator: the museum's own public site instead.
const SOURCE_SITE: Record<string, string> = {
  "Ethnologisches Museum": "search.smb.museum",
  "Rijksmuseum": "www.rijksmuseum.nl",
  "Penn Museum": "penn.museum",
  "Cooper Hewitt, Smithsonian Design Museum": "www.si.edu",
  "Museum für Islamische Kunst": "search.smb.museum",
  "The Walters Art Museum": "art.thewalters.org",
  "Ägyptisches Museum und Papyrussammlung": "search.smb.museum",
  "Antikensammlung": "search.smb.museum",
  "Museum für Asiatische Kunst": "search.smb.museum",
  "Vorderasiatisches Museum": "search.smb.museum",
}

// "Vienna, Austria" → "Austria"; a few museums have only their city.
const countryOf = (place: string | null) => place?.includes(",") ? place.slice(place.lastIndexOf(",") + 1).trim() : place ? museumCityParams(place)?.place : undefined

const percent = (a: number, b: number, locale: string) => (b ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(a / b) : "")

function InstLink({ name }: { name: string }) {
  return <Link href={`/?institution=${encodeURIComponent(name)}`}>{name}</Link>
}

export default async function CollectionsPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("collectionsPage")
  const data = await loadInstitutions()
  const fmt = (n: number) => n.toLocaleString(locale)
  const live = (chunks: ReactNode) => <span className="live">{chunks}</span>
  const b = (chunks: ReactNode) => <b>{chunks}</b>
  // Newest first; collections of the same day by size.
  const all = data ? [...data.institutions].sort((a, b) => (b.addedAt ?? "").localeCompare(a.addedAt ?? "") || b.totalObjects - a.totalObjects) : []
  const countryName = (i: Inst) => { const country = countryOf(i.place); return country && countryDisplay(country, locale) }
  const viaEuropeana = all.filter((i) => !DIRECT[i.name])
  const head = <tr><th>{t("institution")}</th><th className="num">{t("artifacts")}</th><th className="num">{t("located")}</th><th>{t("source")}</th><th>{t("licence")}</th></tr>
  const row = (i: Inst) => {
    const vhmml = VHMML_COLLECTIONS.has(i.name)
    const licence = DIRECT[i.name] ?? (vhmml ? { terms: "HMML, CC BY 4.0" } : undefined)
    const site = SOURCE_SITE[i.name] ?? (vhmml ? "www.vhmml.org" : i.sourceSite)
    const terms = !licence
      ? collectionCredit(i.imageCredits)
      : "message" in licence
        ? t(licence.message)
        : licence.images ? t("licenceImages", { terms: licence.terms }) : licence.terms
    return (
      <tr key={i.name}>
        <td><InstLink name={i.name} />{i.place ? <div className="side">{i.place}</div> : null}</td>
        <td className="num" data-label={t("artifacts")}>{fmt(i.totalObjects)}</td>
        <td className="num" data-label={t("located")}>{percent(i.geocodedCount, i.totalObjects, locale)}</td>
        <td data-label={t("source")}>{site ? <a href={`https://${site}`} target="_blank" rel="noopener noreferrer">{site}</a> : null}</td>
        <td data-label={t("licence")}>{terms}</td>
      </tr>
    )
  }

  return (
    <MinimalShell title={t("heading")}>
      <div className="fd-doc fd-titled">

        <section className="hero">
          <h1>{t("heading")}</h1>
          {data ? (
            <p>{t.rich("counts", { live, total: fmt(data.totals.total), institutions: fmt(data.institutions.length), located: fmt(data.totals.located), unlocated: fmt(data.totals.total - data.totals.located) })}</p>
          ) : (
            <p>{t("noCounts")}</p>
          )}
          <p>{t("links")}</p>
        </section>

        {all.length > 0 && (
          <section>
            <SortTable newest className="fd-collections-table" head={head} rows={all.map((i) => ({ key: i.name, name: i.name, count: i.totalObjects, row: row(i), country: countryName(i) }))} />
            <p className="side" style={{ marginTop: 14 }}>
              {t("aggregator")}
              {viaEuropeana.length > 0 && <> {t("aggregatorRule")}</>}
            </p>
          </section>
        )}

        <section className="end">
          <p className="side">
            {t.rich("tellUs", { mail: (chunks) => <a href="mailto:contact@exsitu.org">{chunks}</a> })}
          </p>
        </section>
      </div>
    </MinimalShell>
  )
}
