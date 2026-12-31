import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { MinimalShell } from "@/components/minimal/shell"
import { IMPRINT_ADDRESS } from "@/lib/imprint"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

type Props = { params: Promise<{ locale: string }> }

// The page names a person: people find it from every page, search engines do not list it.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "legal" })
  return { ...pageMeta({ title: t("imprintTitle"), description: t("imprintDescription"), path: "/imprint", locale }), robots: { index: false, follow: true } }
}

export default async function ImprintPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("nav")
  const address = IMPRINT_ADDRESS.length > 0 ? <p>{IMPRINT_ADDRESS.map((line) => <span key={line} style={{ display: "block" }}>{line}</span>)}</p> : null
  return (
    <MinimalShell title={t("imprint")}>
      <main className="fd-doc fd-titled">
        <Markdown source={readContent("imprint.md", locale)} slots={{ address }} />
      </main>
    </MinimalShell>
  )
}
