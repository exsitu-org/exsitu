"use client"
import { useMemo, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Link } from "@/i18n/navigation"
import { pageNumbers } from "@/lib/page-numbers"
import { fetchPlaceList, type PlaceLevel } from "@/lib/api"

export type SortRow = { key: string; name: string; count: number; row: ReactNode; country?: string }
type Order = "newest" | "most" | "name" | "place"
// Thousands of rows in one page are heavy on a phone.
const PAGE = 100

/** A table with its orders above it: most artifacts first, A–Z, newest first when the rows are given that way (`newest`), and by place when they name one. `total` above the rows given means `loadAll` brings the rest. */
export function SortTable({ className, head, rows, newest = false, total = rows.length, loadAll }: { className: string; head: ReactNode; rows: SortRow[]; newest?: boolean; total?: number; loadAll?: () => Promise<SortRow[]> }) {
  const locale = useLocale()
  const t = useTranslations("sortTable")
  const [order, setOrder] = useState<Order>("most")
  const [all, setAll] = useState(rows.length >= total ? rows : null)
  const [page, setPage] = useState(1)
  const top = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const whenLoaded = async (then: () => void) => {
    if (!all && loadAll) {
      setBusy(true); setFailed(false)
      try { setAll(await loadAll()) } catch { setFailed(true); return } finally { setBusy(false) }
    }
    then()
  }
  const sorted = useMemo(() => {
    const list = all ?? rows
    if (order === "newest" || (order === "most" && !newest)) return list
    if (order === "most" || order === "place") return [...list].sort((a, b) => b.count - a.count)
    const collator = new Intl.Collator(locale, { numeric: true, ignorePunctuation: true })
    // "´s-Gravenhage" stands under S.
    const plain = (name: string) => name.replace(/^[^\p{L}\p{N}]+/u, "")
    return [...list].sort((a, b) => collator.compare(plain(a.name), plain(b.name)))
  }, [all, rows, order, newest, locale])
  // By place: the places with the most rows first; the table shows those of the one chosen.
  const [place, setPlace] = useState<string | null>(null)
  const places = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of all ?? rows) if (r.country) counts.set(r.country, (counts.get(r.country) ?? 0) + 1)
    return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, locale))
  }, [all, rows, locale])
  const chosen = order === "place" ? place ?? places[0]?.[0] : null
  const shown = chosen ? sorted.filter((r) => r.country === chosen) : sorted
  const pages = Math.ceil((chosen ? shown.length : all?.length ?? total) / PAGE)
  const goTo = (n: number) => whenLoaded(() => { setPage(n); top.current?.scrollIntoView() })

  return (
    <>
      <div ref={top} className="btns fd-choice fd-order" role="group" aria-label={t("order")}>
        {(["most", ...(newest ? ["newest"] : []), "name", ...(places.length > 1 ? ["place"] : [])] as Order[]).map((o) => (
          <button key={o} type="button" aria-pressed={o === order} disabled={busy} onClick={() => whenLoaded(() => { setOrder(o); setPage(1) })}>{t(o)}</button>
        ))}
      </div>
      {chosen && <div className="btns fd-choice fd-pages" role="group" aria-label={t("place")}>
        {places.map(([name, count]) => <button key={name} type="button" aria-pressed={name === chosen} onClick={() => { setPlace(name); setPage(1) }}>{name} {count.toLocaleString(locale)}</button>)}
      </div>}
      <div className="scroll">
        <table className={`table stack ${className}`}>
          <thead>{head}</thead>
          <tbody>{shown.slice((page - 1) * PAGE, page * PAGE).map((r) => r.row)}</tbody>
        </table>
      </div>
      {failed && <p role="status">{t("failed")}</p>}
      {pages > 1 && (
        <nav className="btns fd-choice fd-pages" aria-label={t("pages")}>
          {page > 1 && <button type="button" disabled={busy} onClick={() => goTo(page - 1)}>{t("previous")}</button>}
          {pageNumbers(page, pages).map((n, i) => n === null
            ? <span key={`gap${i}`}>…</span>
            : <button key={n} type="button" disabled={busy} aria-label={t("page", { page: n })} aria-current={n === page ? "page" : undefined} onClick={() => goTo(n)}>{n.toLocaleString(locale)}</button>)}
          {page < pages && <button type="button" disabled={busy} onClick={() => goTo(page + 1)}>{t("next")}</button>}
        </nav>
      )}
    </>
  )
}

export type PlaceRow = { key: string; href: string; name: string; count: number; more: string }

/** The rows of /places. Sites and spots come with the first ones; the rest are read when asked for. */
export function PlacesTable({ level, rows, total, placeNames }: { level: "places" | PlaceLevel; rows: PlaceRow[]; total: number; placeNames: Record<string, string> }) {
  const locale = useLocale()
  const t = useTranslations("placesPage")
  const last = level === "places" ? t("heldBy") : t("in")
  const toRow = (r: PlaceRow): SortRow => ({
    key: r.key, name: r.name, count: r.count,
    row: (
      <tr key={r.key}>
        <td><Link href={r.href} prefetch={false}>{r.name}</Link></td>
        <td className="num" data-label={t("artifacts")}>{r.count.toLocaleString(locale)}</td>
        <td data-label={last}>{r.more}</td>
      </tr>
    ),
  })
  const loadAll = async () => {
    // The names in other languages are a large file: only when the whole list is.
    const [list, { listedPlaceRow }] = await Promise.all([fetchPlaceList(level as PlaceLevel), import("@/lib/listed-place-row")])
    if (list.length === 0) throw new Error("No places")
    return list.sort((a, b) => b.count - a.count).map((r) => toRow(listedPlaceRow(r, placeNames, locale)))
  }
  return (
    <SortTable
      className="fd-places-table"
      head={<tr><th>{t("name")}</th><th className="num">{t("artifacts")}</th><th>{last}</th></tr>}
      rows={rows.map(toRow)}
      total={total}
      loadAll={level === "places" ? undefined : loadAll}
    />
  )
}
