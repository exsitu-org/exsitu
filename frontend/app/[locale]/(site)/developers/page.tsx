import type { ReactNode } from "react"
import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { pageMeta } from "@/lib/page-meta"
import { SITE_URL } from "@/lib/site"

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "developersPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/developers", locale })
}

const GITHUB = "https://github.com/exsitu-org/exsitu"
const API = `${SITE_URL}/api`

function Example({ path }: { path: string }) {
  return (
    <pre>
      <a href={`${API}${path}`} rel="noopener noreferrer">{`GET ${API}${path}`}</a>
    </pre>
  )
}

export default async function DevelopersPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("developersPage")
  const b = (chunks: ReactNode) => <b>{chunks}</b>
  const mail = (chunks: ReactNode) => <a href="mailto:contact@exsitu.org">{chunks}</a>
  return (
    <MinimalShell title="API">
      <div className="fd-doc fd-titled">
        <main>

          <section className="hero">
          <h1>API</h1>
          <p>{t("open")}</p>
          <p>{t.rich("base", { b, api: API })}</p>
          <p>{t.rich("params", { ref: (chunks) => <a href={`${GITHUB}/blob/main/docs/API.md`} rel="noopener noreferrer">{chunks}</a> })}</p>

          </section>

          <section id="rest">
            <h2>REST</h2>

            <p>{t.rich("arcs", { b })}</p>
            <Example path="/museum-objects/geospatial?zoom=4&country=Egypt&institution=Antikensammlung" />

            <p>{t.rich("byCountry", { b })}</p>
            <Example path="/museum-objects/by-country?country=Egypt&pageSize=20" />

            <p>{t.rich("search", { b })}</p>
            <Example path="/museum-objects/search?q=Assur&limit=10" />

            <p>{t.rich("totals", { b })}</p>
            <Example path="/museum-objects/resolver-stats" />
          </section>

          <section id="mcp">
            <h2>{t("mcpTitle")}</h2>
            <p>{t("mcpIntro")}</p>
            <pre>{`${API}/proxy/mcp`}</pre>
            <ul className="rows">
              <li><b>get_overview</b><span>{t("tools.overview")}</span></li>
              <li><b>count_objects</b><span>{t("tools.count")}</span></li>
              <li><b>get_origins</b><span>{t("tools.origins")}</span></li>
              <li><b>get_time_distribution</b><span>{t("tools.time")}</span></li>
              <li><b>find_places</b><span>{t("tools.places")}</span></li>
              <li><b>search_objects</b><span>{t("tools.search")}</span></li>
              <li><b>get_object</b><span>{t("tools.object")}</span></li>
            </ul>
            <p style={{ marginTop: 10 }}>{t("mcpReadOnly")}</p>
          </section>

          <section id="linked-data">
            <h2>{t("linkedTitle")}</h2>
            <p>
              {t.rich("linkedIntro", { b, objectUrl: `${SITE_URL}/object/{id}`, collectionUrl: `${SITE_URL}/collection/{slug}`, placeUrl: `${SITE_URL}/place/{country}` })}
            </p>

            <p>{t.rich("linkedArt", { b, method: (chunks) => <Link href="/methodology#linked-art">{chunks}</Link> })}</p>
            <Example path="/linked-data/objects/55828" />

            <p>{t.rich("movement", { b })}</p>
            <Example path="/linked-data/movements/55828" />

            <p id="linked-places">{t.rich("linkedPlace", { b })}</p>
            <Example path="/linked-data/places?country=Iraq&site=Al-Shirqat" />

            <p>{t.rich("linkedCollection", { b })}</p>
            <Example path="/linked-data/collections?institution=Vorderasiatisches%20Museum" />
          </section>

          <section className="end" id="use">
            <h2>{t("useTitle")}</h2>
            <p>
              {t.rich("rate", { mail })}
            </p>
            <p>
              {t.rich("code", { collections: (chunks) => <Link href="/collections">{chunks}</Link> })}
            </p>
          </section>

        </main>
      </div>
    </MinimalShell>
  )
}
