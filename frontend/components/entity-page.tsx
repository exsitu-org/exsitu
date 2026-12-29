import type { ReactNode } from "react"
import { ArrowUpRight } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { getTranslations } from "next-intl/server"
import { Link } from "@/i18n/navigation"
import { MinimalShell } from "@/components/minimal/shell"
import { inkFor, stripFor } from "@/components/minimal/palette"
import { fetchEntityArtifacts } from "@/lib/entity-data"
import { displayImageUrl, LARGE_WIDTH, resolveImageSrc } from "@/lib/image-src"
import { louvreSoughtStatus } from "@/lib/louvre-image-server"
import { isWithdrawn } from "@/lib/withdrawn"

export function EntityPage({ kind, title, mapHref, children }: {
  kind: string
  title: string
  mapHref: string
  children: ReactNode
}) {
  const t = useTranslations("entity")
  const nav = useTranslations("nav")
  // Search, Map and Feed open the feed with this page's place and collection chosen.
  const feed = (extra?: string) => {
    const params = new URLSearchParams(mapHref.split("?")[1])
    params.delete("map")
    if (extra) params.set(extra, "1")
    return params.size ? `/?${params}` : "/"
  }
  return (
    <MinimalShell
      left={<Link href={feed("search")}>{nav("search")}</Link>}
      right={<><Link href={feed("map")}>{nav("map")}</Link><Link href={feed()}>{nav("feed")}</Link></>}
    >
      {/* The artifact page's frame: pictures large on the left, heading, facts and ways on in the
          column on the right. A phone stacks them. */}
      <main className="fd-rec-page fd-ent">
        <div className="fd-ent-sheet fd-rec">
          <div className="fd-info-head">
            <p className="fd-ent-kind"><Link href="/">exsitu</Link> · {kind}</p>
            <h1>{title}</h1>
          </div>
          {children}
          <div className="fd-info-actions">
            <Link href={mapHref}>{t("openOnMap")} <ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" /></Link>
          </div>
        </div>
      </main>
    </MinimalShell>
  )
}

export type EntitySearchParams = Promise<{ page?: string | string[] }>

export async function EntityArtifactGrid({ view, path, searchParams }: {
  view: Parameters<typeof fetchEntityArtifacts>[0]
  path: string
  searchParams: EntitySearchParams
}) {
  const t = await getTranslations("entity")
  const requested = Number((await searchParams).page)
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1
  const result = await fetchEntityArtifacts(view, page)
  const href = (next: number) => next === 1 ? `${path}#artifacts` : `${path}?page=${next}#artifacts`
  const artifacts = await Promise.all((result?.objects ?? []).map(async (object) => {
    const { attributes } = object
    const label = attributes.inventory_number?.trim() || t("artifactNumber", { id: String(object.id) })
    const photo = isWithdrawn(object) ? null : displayImageUrl(attributes.img_url)
    const image = await louvreSoughtStatus(photo) ? null : photo
    return { id: object.id, label, image }
  }))

  return (
    <section className="fd-ent-artifacts" id="artifacts" aria-label={t("artifacts")}>
      {result ? (
        result.objects.length ? (
          <div className="fd-ent-grid">
            {artifacts.filter(({ image }) => image).map(({ id, label, image }) => (
              <Link key={id} href={`/object/${id}`} aria-label={label} prefetch={false}>
                <img src={resolveImageSrc(image!, LARGE_WIDTH)} alt={label} loading="lazy" decoding="async" />
              </Link>
            ))}
            {artifacts.filter(({ image }) => !image).map(({ id, label }) => {
              const background = stripFor(label)
              return (
                <Link key={id} href={`/object/${id}`} aria-label={label} prefetch={false} className="fd-ent-noimg" style={{ background, color: inkFor(background) }}>
                  <span>{label}</span>
                </Link>
              )
            })}
          </div>
        ) : <p className="fd-muted">{t("none")}</p>
      ) : <p className="fd-muted">{t("loadFailed")}</p>}
      {(page > 1 || (result && page < result.pageCount)) && (
        <nav className="fd-ent-pagination" aria-label={t("pages")}>
          {page > 1 && <Link href={href(page - 1)} className="fd-lk" prefetch={false}>{t("previousPage")}</Link>}
          {result && page < result.pageCount && <Link href={href(page + 1)} className="fd-lk" prefetch={false}>{t("nextPage")}</Link>}
        </nav>
      )}
    </section>
  )
}

export function FactList({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <table className="fd-facts">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function LinkList({ heading, items }: {
  heading: string
  items: { href: string; label: string; count: number }[]
}) {
  const locale = useLocale()
  if (items.length === 0) return null
  return (
    <nav className="fd-info-links fd-linklist" aria-label={heading}>
      <h3>{heading}</h3>
      <ul>
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} prefetch={false}><span>{i.label}</span><small>{i.count.toLocaleString(locale)}</small></Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
