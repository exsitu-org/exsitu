import type { Metadata } from "next"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "legal" })
  return pageMeta({ title: t("privacyTitle"), description: t("privacyDescription"), path: "/privacy", locale })
}

export default async function PrivacyPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("nav")
  return (
    <MinimalShell title={t("privacy")}>
      <main className="fd-doc fd-titled">
        <Markdown source={readContent("privacy.md", locale)} slots={{ imprint: <p><Link href="/imprint">{t("imprint")}</Link></p> }} />
      </main>
    </MinimalShell>
  )
}
