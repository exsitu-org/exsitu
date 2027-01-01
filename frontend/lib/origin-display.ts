import names from "./origin-display-names.json"

type Names = readonly string[]
const countries: Record<string, Names | undefined> = names.countries
const cities: Record<string, Record<string, Names | undefined> | undefined> = names.cities

// One French name each; German and Turkish stand side by side in the lists above.
const frenchCountries: Record<string, string | undefined> = names.french.countries
const frenchCities: Record<string, Record<string, string | undefined> | undefined> = names.french.cities

const key = (value: string, locale: string) => value.trim().normalize("NFC").toLocaleLowerCase(locale)
export const loosePlaceKey = (value: string, locale = "en") => key(value, locale)
  .normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i").replace(/ß/g, "ss")
  .replace(/[\p{Pd}\s]+/gu, " ")

function display(name: string, labels: Names | undefined, locale: string, french?: string): string {
  return (locale === "de" ? labels?.[0] : locale === "tr" ? labels?.[1] : locale === "fr" ? french : undefined) ?? name
}

// Countries whose English name on the site differs from the stored one (UN usage). Filters, slugs,
// exports and the API keep the stored name.
const english: Record<string, string | undefined> = names.english
const ENGLISH_NAMES = new RegExp(`\\b(${Object.keys(names.english).join("|")})\\b`, "g")

/** "Türkiye", "turkiye" → "Turkey", the name the data uses; anything else unchanged. */
export const storedCountryName = (name: string) =>
  Object.keys(english).find((stored) => loosePlaceKey(english[stored]!) === loosePlaceKey(name)) ?? name

/** "Turkey or Syria" → "Türkiye or Syria". */
const currentNames = (text: string) => text.replace(ENGLISH_NAMES, (name) => english[name] ?? name)

export const countryDisplay = (name: string, locale: string) => display(english[name] ?? name, countries[name], locale, frenchCountries[name])

export function siteDisplay(name: string, country: string | null | undefined, locale: string): string {
  if (country && name === country) return countryDisplay(country, locale)
  return display(currentNames(name), country ? cities[country]?.[name] : undefined, locale, country ? frenchCities[country]?.[name] : undefined)
}

/** Entries for the custom country-label layer. The source properties stay canonical. */
export function localizedCountryLabels(locale: string): [string, string][] {
  return Object.keys(countries).flatMap((name) => {
    const label = countryDisplay(name, locale)
    return name === label ? [] : [[name, label]]
  })
}

type Place = { country: string; site?: string }
const aliases = (name: string, labels?: Names, french?: string): [string, string][] => labels
  ? [[name, "en"], [labels[0], "de"], [labels[1], "tr"], ...(french ? [[french, "fr"] as [string, string]] : []), ...labels.slice(2).map((value): [string, string] => [value, "de"])]
  : [[name, "en"]]
const places = [
  ...Object.entries(countries).map(([country, labels]) => ({ place: { country }, names: [...aliases(country, labels, frenchCountries[country]), ...(country === "Turkey" ? [["Turquie", "fr"] as [string, string]] : [])] })),
  ...Object.entries(cities).flatMap(([country, sites]) => Object.entries(sites ?? {}).map(([site, labels]) => ({
    place: { country, site },
    names: [...aliases(site, labels, frenchCities[country]?.[site]), ...aliases(site, labels, frenchCities[country]?.[site]).map(([value, lang]): [string, string] => [`${value}, ${countryDisplay(country, lang)}`, lang])],
  }))),
]

function rank(query: string, name: string, locale: string): number {
  const clean = key(query, locale)
  const exact = key(name, locale)
  if (clean === exact) return 0
  const loose = loosePlaceKey(query, locale)
  const candidate = loosePlaceKey(name, locale)
  if (loose === candidate) return 1
  if (candidate.startsWith(loose)) return 2
  return candidate.includes(loose) ? 3 : Infinity
}

/** Search every catalogued language. Keep ties so the caller can offer qualified choices. */
export function findPlaces(query: string): { place: Place; rank: number }[] {
  if (loosePlaceKey(query).length < 2) return []
  return places.map(({ place, names }) => ({ place, rank: Math.min(...names.map(([name, locale]) => rank(query, name, locale))) }))
    .filter((match) => Number.isFinite(match.rank))
    .sort((a, b) => a.rank - b.rank)
}

export function countryOriginDisplay(origin: string | null, country: string | null, locale: string): string | null {
  if (!country) return origin
  const label = countryDisplay(country, locale)
  if (!origin || [country, label].some((name) => key(origin, "en") === key(name, "en"))) return label
  const suffix = [country, english[country]].map((name) => `, ${name}`).find((end) => origin.endsWith(end))
  if (suffix) {
    const site = origin.slice(0, -suffix.length)
    return `${siteDisplay(site, country, locale)}, ${label}`
  }
  return `${siteDisplay(origin, country, locale)}, ${label}`
}
