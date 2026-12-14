import type { Metadata } from "next"
import Link from "next/link"
import { MinimalShell } from "@/components/minimal/shell"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

const TITLE = "About exsitu | Origin places and holding institutions"
const DESCRIPTION =
  "exsitu is a spatial index of cultural artifacts. It links each artifact's origin place to the institution that holds it, and back to the institution's own record."

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: "/about" })

function Buttons() {
  return (
    <div className="btns">
      <Link href="/?map=1">Open the map</Link>
      <Link href="/developers">Read the API docs</Link>
    </div>
  )
}

export const revalidate = 3600

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

// The count sentence in about.md ("**N artifacts** from **M institutions** (date)") is filled
// from the live index, so it never goes stale. If the API is down the written numbers stay.
async function withLiveCounts(source: string): Promise<string> {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/resolver-stats`, { next: { revalidate: 3600 } })
    if (!res.ok) return source
    const t = (await res.json()).totals as { totalObjects?: number; totalInstitutions?: number }
    if (!t?.totalObjects || !t?.totalInstitutions) return source
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    return source.replace(
      /\*\*[\d,]+ artifacts\*\* from \*\*\d+ institutions\*\* \([^)]*\)/,
      `**${t.totalObjects.toLocaleString("en-US")} artifacts** from **${t.totalInstitutions} institutions** (${date})`,
    )
  } catch {
    return source
  }
}

export default async function AboutPage() {
  const source = await withLiveCounts(readContent("about.md"))
  return (
    <MinimalShell title="About">
      <main className="fd-doc">
        <Markdown source={source} slots={{ buttons: <Buttons /> }} />
      </main>
    </MinimalShell>
  )
}
