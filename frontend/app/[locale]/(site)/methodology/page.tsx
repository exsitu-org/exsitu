import { getTranslations, setRequestLocale } from "next-intl/server"
import type { Metadata } from "next"
import { MinimalShell } from "@/components/minimal/shell"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "methodologyPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/methodology", locale })
}

const ORIGINS = ["smb", "met", "aic", "vam", "rijks", "wmw", "cma", "penn", "mqb", "smvk", "europeana"] as const
const PRECISION = ["country", "named_place", "precise_place", "cultural_area", "archaeological_micro_location", "none"] as const
const MAPPING = [["artifact", "E22 Human-Made Object"], ["origin", "E53 Place"], ["holder", "E74 Group"], ["movement", "E9 Move"]] as const

export default async function MethodologyPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const nav = await getTranslations("nav")
  const t = await getTranslations("methodologyPage")
  const slots = {
    origins: (
      <div className="scroll">
        <table className="table stack">
          <thead><tr><th>{t("source")}</th><th>{t("field")}</th></tr></thead>
          <tbody>
            {ORIGINS.map((k) => (
              <tr key={k}><td><b>{t(`origins.${k}.source`)}</b></td><td>{t(`origins.${k}.field`)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    precision: (
      <ul className="rows">
        {PRECISION.map((k) => (
          <li key={k}><b>{k}</b><span>{t(`precision.${k}`)}</span></li>
        ))}
      </ul>
    ),
    "linked-art": (
      <div className="scroll">
        <table className="table stack">
          <thead><tr><th>{t("concept")}</th><th>{t("class")}</th><th>{t("inApi")}</th></tr></thead>
          <tbody>
            {MAPPING.map(([k, c]) => (
              <tr key={k}><td><b>{t(`mapping.${k}.concept`)}</b></td><td data-label={t("class")}>{c}</td><td data-label={t("inApi")}>{t(`mapping.${k}.api`)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  }
  return (
    <MinimalShell title={nav("methodology")}>
      <main className="fd-doc fd-titled">
        <Markdown source={readContent("methodology.md", locale)} slots={slots} />
      </main>
    </MinimalShell>
  )
}
