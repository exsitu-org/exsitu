// Display-only English rendering of a record's object_date. Berlin (SMB) records
// carry German datings ("1-600 n. Chr.", "Anfang 5. Jh. v. Chr."); the raw value
// stays as-is in the data and in exports. Words it doesn't know pass through
// untouched, so an unusual dating is never rewritten into something it didn't say.

const ORDINAL_SUFFIX = (n: number) => {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return "th"
  return ["th", "st", "nd", "rd"][n % 10] ?? "th"
}
const ordinal = (n: number) => `${n}${ORDINAL_SUFFIX(n)}`

const PART_WORDS: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth" }

const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  // "2. Jh.v.Chr." (no space before the era) → "2. Jh. v.Chr."
  [/\b(Jh\.?|Jhs\.?)(?=[vn]\.\s?Chr)/g, "$1 "],
  [/\bn\.\s?Chr\.?/g, "CE"],
  [/\bv\.\s?Chr\.?/g, "BCE"],
  // "1. Hälfte 6. Jh." → "first half of the 6. Jh." (century handled below)
  [/\b([1-4])\.\s?(Hälfte|Viertel|Drittel)\b/g, (_, n, part) =>
    `${PART_WORDS[n]} ${part === "Hälfte" ? "half" : part === "Viertel" ? "quarter" : "third"} of the`],
  [/\b(\d{2,3}0)er(?:\s+Jahre)?\b/g, (_, y) => `${y}s`],
  [/\b(\d{1,2})\.\s?(?:Jh\.?|Jhs\.?|Jahrhunderts?)/g, (_, n) => `${ordinal(Number(n))} century`],
  [/\b(?:Anfang|frühes|frühe|früh)\s+/g, "early "],
  [/\bMitte\s+/g, "mid-"],
  [/\b(?:Ende|spätes|späte|spät)\s+/g, "late "],
  [/\b(?:um|ca\.)\s+/g, "c. "],
  [/\bzwischen\b/g, "between"],
  [/\bbis\b/g, "to"],
  [/\bnach\b/g, "after"],
  [/\bvor\b/g, "before"],
  [/\bund\b/g, "and"],
  [/\boder\b/g, "or"],
  // Year ranges read with an en dash: "1-600" → "1–600"
  [/(\d)\s?-\s?(\d)/g, "$1–$2"],
]

function englishObjectDate(raw: string | null | undefined): string {
  let s = (raw ?? "").trim()
  if (!s) return ""
  // Some Berlin records carry the museum's own English dating after the German one
  // ("19. Jh.; Datierung engl.: 19th century"): show that, not both.
  const engl = s.match(/;?\s*Datierung engl\.:\s*(.+)$/)
  if (engl) s = engl[1].trim()
  // museum-digital appends its dating-range bookkeeping in brackets after "-]"
  // ("2. Viertel 2. Jh. v. Chr. (1. Hälfte 2. Jh. v. Chr. -] 2. Jh. v. Chr. -] Datierung nach
  // Jahrhunderten)"): the dating itself is what stands before the bracket.
  const book = s.match(/^(.*?)\s*\(([^()]*-\][^()]*)\)\s*$/)
  if (book && book[1]) s = book[1]
  for (const [re, to] of RULES) s = s.replace(re, to as any)
  return s.replace(/\s{2,}/g, " ").trim()
}


// Translate recognized date patterns and let free-text datings pass through with their source wording.
export function displayObjectDate(raw: string | null | undefined, locale = "en"): string {
  const english = englishObjectDate(raw)
  if (locale !== "de" && locale !== "tr") return english
  if (/^\d{1,4}(?:[–-]\d{1,4})?$/.test(english)) return english
  const century = /^(\d{1,2})(?:st|nd|rd|th) century(?: (BCE|CE))?$/.exec(english)
  if (century) {
    const [, n, era] = century
    return locale === "de" ? `${n}. Jahrhundert${era === "BCE" ? " v. Chr." : ""}` : `${era === "BCE" ? "MÖ " : ""}${n}. yüzyıl`
  }
  const years = /^(c\. )?(\d{1,4}(?:[–-]\d{1,4})?) (BCE|CE)$/.exec(english)
  if (years) {
    const [, approx, value, era] = years
    if (locale === "de") return `${approx ? "ca. " : ""}${value} ${era === "BCE" ? "v. Chr." : "n. Chr."}`
    return `${approx ? "yaklaşık " : ""}${era === "BCE" ? "MÖ" : "MS"} ${value}`
  }
  return (raw ?? "").trim()
}
