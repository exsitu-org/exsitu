import type { Metadata } from "next"
import { useTranslations } from "next-intl"
import { getTranslations, setRequestLocale } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: "aboutPage" })
  return pageMeta({ title: t("title"), description: t("description"), path: "/about", locale })
}

function Buttons() {
  const t = useTranslations("aboutPage")
  return (
    <div className="btns">
      <Link href="/?map=1">{t("openMap")}</Link>
      <Link href="/developers">{t("readApi")}</Link>
    </div>
  )
}

export const revalidate = 3600

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

// The count sentence in about.md (and about.de.md, about.fr.md, about.tr.md) is filled from the live index,
// so it never goes stale. If the API is down, or a sentence is reworded, the written numbers stay.
const COUNTS: Record<string, { match: RegExp; dates: string; write: (artifacts: string, institutions: number, date: string) => string }> = {
  en: { match: /\*\*[\d,]+ artifacts\*\* from \*\*\d+ institutions\*\* \([^)]*\)/, dates: "en-GB", write: (a, i, d) => `**${a} artifacts** from **${i} institutions** (${d})` },
  de: { match: /\*\*[\d.]+ Objekte\*\* aus \*\*\d+ Institutionen\*\* \([^)]*\)/, dates: "de-DE", write: (a, i, d) => `**${a} Objekte** aus **${i} Institutionen** (${d})` },
  fr: { match: /\*\*[\d\s]+ artefacts\*\* de \*\*\d+ institutions\*\* \([^)]*\)/, dates: "fr-FR", write: (a, i, d) => `**${a} artefacts** de **${i} institutions** (${d.replace(/^1 /, "1er ")})` },
  tr: { match: /\*\*\d+ kurumdan\*\* \*\*[\d.]+ eser\*\* var \([^)]*\)/, dates: "tr-TR", write: (a, i, d) => `**${i} kurumdan** **${a} eser** var (${d})` },
}

async function withLiveCounts(source: string, locale: string): Promise<string> {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/resolver-stats`, { next: { revalidate: 3600 } })
    if (!res.ok) return source
    const t = (await res.json()).totals as { totalObjects?: number; totalInstitutions?: number }
    if (!t?.totalObjects || !t?.totalInstitutions) return source
    const counts = COUNTS[locale] ?? COUNTS.en
    const date = new Date().toLocaleDateString(counts.dates, { day: "numeric", month: "long", year: "numeric" })
    return source.replace(counts.match, counts.write(t.totalObjects.toLocaleString(locale), t.totalInstitutions, date))
  } catch {
    return source
  }
}

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  setRequestLocale(locale)
  const t = await getTranslations("aboutPage")
  const source = await withLiveCounts(readContent("about.md", locale), locale)
  return (
    <MinimalShell title={t("heading")}>
      <main className="fd-doc fd-titled">
        <Markdown source={source} slots={{ buttons: <Buttons /> }} />
      </main>
    </MinimalShell>
  )
}
