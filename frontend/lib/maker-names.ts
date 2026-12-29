/** A maker as the museum writes it: words before the name, the name itself, the rest. */
export type Maker = { before: string; name: string; after: string }

// "Traditionally attributed to", "Painting by", "Workshop of the", "Possibly"; not the "of" in "Olowe of Ise".
const HEDGE = /^(?:(?:[a-z][a-z, ]*?\s)?(?:attributed(?: in part| here)? to|by)|(?:workshop|school|circle|follower|pupil|studio|family)(?: or \w+)? of|possibly|probably)(?: the)?\s+/i

/** "Attributed to Qiu Ying 仇英 (ca. 1494-1552); …": each name on its own, so that it can be a link. */
export function makerNames(maker: string): Maker[] {
  return maker.split("; ").filter(Boolean).map((text) => {
    const before = text.match(HEDGE)?.[0] ?? ""
    const rest = text.slice(before.length)
    // The details stand in brackets. A comma stays: some museums write "Feldman, Mike".
    const end = rest.search(/\s*(?:\(|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af])/)
    const name = end > 0 ? rest.slice(0, end) : rest
    return { before, name, after: rest.slice(name.length) }
  })
}

/** The feed with everything that names this maker. */
export function makerHref(name: string, locale: string): string {
  return `${locale === "en" ? "/" : `/${locale}`}?${new URLSearchParams({ q: `"${name}"` })}`
}
