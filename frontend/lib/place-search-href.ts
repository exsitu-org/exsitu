/** A place with no country has no place view: its name opens the search panel with that name instead. */
export function placeSearchHref(name: string, locale: string): string {
  const q = name.replace(/\?+$/, "").trim()
  return `${locale === "en" ? "/" : `/${locale}`}?${new URLSearchParams({ search: "1", q })}`
}
