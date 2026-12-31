"use client"
import { useMemo, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Link } from "@/i18n/navigation"
import { fetchPlaceList, type PlaceLevel } from "@/lib/api"

export type SortRow = { key: string; name: string; count: number; row: ReactNode }
type Order = "most" | "name"
// Rows per step: a page of thousands is heavy on a phone.
const STEP = 500

/** A table with two orders, most artifacts (as given) and A–Z. `total` above the rows given means `loadAll` brings the rest. */
export function SortTable({ className, head, rows, total = rows.length, loadAll }: { className: string; head: ReactNode; rows: SortRow[]; total?: number; loadAll?: () => Promise<SortRow[]> }) {
  const locale = useLocale()
  const t = useTranslations("sortTable")
  const [order, setOrder] = useState<Order>("most")
  const [all, setAll] = useState(rows.length >= total ? rows : null)
  const [shown, setShown] = useState(STEP)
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
    if (order === "most") return list
    const collator = new Intl.Collator(locale, { numeric: true, ignorePunctuation: true })
    // "´s-Gravenhage" stands under S.
    const plain = (name: string) => name.replace(/^[^\p{L}\p{N}]+/u, "")
    return [...list].sort((a, b) => collator.compare(plain(a.name), plain(b.name)))
  }, [all, rows, order, locale])
  const count = all?.length ?? total

  return (
    <>
      <div className="btns fd-choice" role="group" aria-label={t("order")}>
        {(["most", "name"] as const).map((o) => (
          <button key={o} type="button" aria-pressed={o === order} disabled={busy} onClick={() => whenLoaded(() => { setOrder(o); setShown(STEP) })}>{t(o)}</button>
        ))}
      </div>
      <div className="scroll">
        <table className={`table stack ${className}`}>
          <thead>{head}</thead>
          <tbody>{sorted.slice(0, shown).map((r) => r.row)}</tbody>
        </table>
      </div>
      {failed && <p role="status">{t("failed")}</p>}
      {shown < count && (
        <div className="btns fd-choice fd-more">
          <button type="button" disabled={busy} onClick={() => whenLoaded(() => setShown((n) => n + STEP))}>{t("more")}</button>
        </div>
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
