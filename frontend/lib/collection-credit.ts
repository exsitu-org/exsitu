import { rightsLabel } from "./image-rights"

/** What a museum's records state for their images, in one line: the licences ("CC BY 4.0, CC0"), and the credit
 *  as stated when it is the only one. Several credits (one per photographer) are "©": each record has its own.
 *  Null when the records state nothing. */
export function collectionCredit(credits: readonly string[] | undefined): string | null {
  const stated = new Map<string, { text: string; licence: boolean }>()
  for (const raw of credits ?? []) {
    const licence = rightsLabel(raw)
    const text = licence ?? raw.replace(/\s+/g, " ").trim()
    // "Lysiane Gauthier" and "© Lysiane Gauthier" are one credit; a lone "©" is none.
    const key = text.replace(/©|\(c\)/gi, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase()
    if (key && !stated.has(key)) stated.set(key, { text, licence: licence !== null })
  }
  const licences = [...stated.values()].filter((c) => c.licence).map((c) => c.text)
  const others = [...stated.values()].filter((c) => !c.licence).map((c) => c.text)
  return [...licences, ...(others.length > 1 ? ["©"] : others)].join(", ") || null
}
