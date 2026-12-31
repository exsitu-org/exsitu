import type { ReactNode } from "react"
import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { LATEST } from "@/lib/new-collections"
import { pageMeta } from "@/lib/page-meta"

export const revalidate = 3600

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "collectionsPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/collections", locale })
}

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

type Inst = { name: string; place: string | null; totalObjects: number; geocodedCount: number }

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

// Where the records link to: the institution's own site, as seen in the source links of its records.
// Identifier resolvers (id.smb.museum, purl.…) are shown by the public site they lead to; the Berlin museums share search.smb.museum.
const SOURCE_SITE: Record<string, string> = {
  "Musée du Louvre": "collections.louvre.fr",
  "Ethnologisches Museum": "search.smb.museum",
  "Rijksmuseum": "www.rijksmuseum.nl",
  "Weltmuseum Wien": "www.weltmuseumwien.at",
  "The Cleveland Museum of Art": "clevelandart.org",
  "Penn Museum": "penn.museum",
  "Musée du quai Branly – Jacques Chirac": "collections.quaibranly.fr",
  "National Museum of Asian Art": "asia.si.edu",
  "Cooper Hewitt, Smithsonian Design Museum": "www.si.edu",
  "National Museum of African American History and Culture": "nmaahc.si.edu",
  "Art Institute of Chicago": "www.artic.edu",
  "Museum of Ethnography": "collections.smvk.se",
  "The Metropolitan Museum of Art": "www.metmuseum.org",
  "Victoria and Albert Museum": "collections.vam.ac.uk",
  "Museum of Far Eastern Antiquities": "collections.smvk.se",
  "Museum für Islamische Kunst": "search.smb.museum",
  "The Museum of Mediterranean and Near Eastern Antiquities": "collections.smvk.se",
  "The Walters Art Museum": "art.thewalters.org",
  "Museum of World Culture": "collections.smvk.se",
  "Dresden State Art Collections. Porcelain collection": "skd-online-collection.skd.museum",
  "Ägyptisches Museum und Papyrussammlung": "search.smb.museum",
  "Antikensammlung": "search.smb.museum",
  "Museum für Asiatische Kunst": "search.smb.museum",
  "Vorderasiatisches Museum": "search.smb.museum",
  "Chester Beatty": "viewer.cbl.ie",
  "Museum of Gothenburg": "samlingar.goteborgsstadsmuseum.se",
  "East Asian Collections in Slovenia": "vazcollections.si",
  "Vänersborgs museum": "digitaltmuseum.se",
  "Sörmland Museum": "sokisamlingar.sormlandsmuseum.se",
  "Army Museum": "digitaltmuseum.se",
  "Manos & Anastasia Faltaits Folk Art & Ethnographic Museum": "faltaits.gr",
  "Skansen": "digitaltmuseum.se",
  "National Museum of Art of Romania": "clasate.cimec.ro",
  "Peleș National Museum": "clasate.cimec.ro",
  "Lusto - The Finnish Forest Museum": "kantapuu.finna.fi",
  "Museum for Sepulchral Culture": "hessen.museum-digital.de",
  "Asia and Pacific Museum": "fbc.pionier.net.pl",
  "Naval Museum": "digitaltmuseum.se",
  "Riksidrottsmuseum": "rim.kulturhotell.se",
  "Skelleftea museum": "samlingar.skellefteamuseum.se",
  "National Museum of Lithuania": "www.limis.lt",
  "ASTRA National Museum Complex": "clasate.cimec.ro",
  "GoTellGo Cultural Association": "citytelling.org",
  "Ploiești Museum of History and Archeology": "clasate.cimec.ro",
  "Blekinge Museum": "blm.kulturhotell.se",
  "Museum of Arts and Crafts, Zagreb": "repozitorij.muo.hr",
  "Trakai History Museum": "www.limis.lt",
  "Iron Gates Region Museum": "clasate.cimec.ro",
  "OTE Museum of Telecommunications": "collections.otegroupmuseum.gr",
  "Norrbottens Museum": "samlingar.norrbottensmuseum.se",
  "Swedish Railway Museum": "digitaltmuseum.se",
  "Constanța Folk Art Museum": "clasate.cimec.ro",
  "Vytautas the Great War Museum": "www.limis.lt",
  "Brașov County History Museum": "clasate.cimec.ro",
  "National Maritime Museum": "digitaltmuseum.se",
  "National Museum of Romanian History": "clasate.cimec.ro",
  "Malmö Museum": "carlotta.malmo.se",
  "Hochschule Luzern – Design Film Kunst": "www.silkmemory.ch",
  "Hälsinglands Museum": "digitaltmuseum.se",
  "German Clock Museum": "bawue.museum-digital.de",
  "National Museum of Transylvanian History": "culturalia.ro",
  "Paul Păltănea Galați History Museum": "clasate.cimec.ro",
  "George Enescu National Museum": "clasate.cimec.ro",
  "Brukenthal National Museum": "clasate.cimec.ro",
  "Székely National Museum": "clasate.cimec.ro",
  "Teohari Antonescu Giurgiu County Museum": "clasate.cimec.ro",
  "National Museum of Banat": "clasate.cimec.ro",
  "Kulturparken Småland": "digitaltmuseum.se",
  "Jönköping County Museum": "digitaltmuseum.se",
}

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
  const all = data ? [...data.institutions].sort((a, b) => b.totalObjects - a.totalObjects) : []
  const latest = LATEST.flatMap((name) => all.find((i) => i.name === name) ?? [])
  const viaEuropeana = all.filter((i) => !DIRECT[i.name])
  const direct = all.length - viaEuropeana.length
  // The latest additions have the same table of their own.
  const table = (rows: Inst[]) => (
    <div className="scroll">
      <table className="table stack fd-collections-table">
        <thead>
          <tr><th>{t("institution")}</th><th className="num">{t("artifacts")}</th><th className="num">{t("located")}</th><th>{t("source")}</th><th>{t("licence")}</th></tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const licence = DIRECT[i.name]
            const terms = !licence
              ? t("asCredited")
              : "message" in licence
                ? t(licence.message)
                : licence.images ? t("licenceImages", { terms: licence.terms }) : licence.terms
            return (
              <tr key={i.name}>
                <td><InstLink name={i.name} />{i.place ? <div className="side">{i.place}</div> : null}</td>
                <td className="num" data-label={t("artifacts")}>{fmt(i.totalObjects)}</td>
                <td className="num" data-label={t("located")}>{percent(i.geocodedCount, i.totalObjects, locale)}</td>
                <td data-label={t("source")}>{SOURCE_SITE[i.name] ? <a href={`https://${SOURCE_SITE[i.name]}`} target="_blank" rel="noopener noreferrer">{SOURCE_SITE[i.name]}</a> : null}</td>
                <td data-label={t("licence")}>{terms}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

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
          <p>{t("direct", { count: direct })}</p>
        </section>

        {latest.length > 0 && (
          <section>
            <h2>{t("recentlyAdded")}</h2>
            {table(latest)}
          </section>
        )}

        {all.length > 0 && (
          <section>
            <h2>{t("allCollections")}</h2>
            {table(all)}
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
