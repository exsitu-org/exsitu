import names from "./origin-display-names.json"

type Names = readonly string[]
const countries: Record<string, Names | undefined> = names.countries
const cities: Record<string, Record<string, Names | undefined> | undefined> = names.cities

const key = (value: string, locale: string) => value.trim().normalize("NFC").toLocaleLowerCase(locale)
export const loosePlaceKey = (value: string, locale = "en") => key(value, locale)
  .normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i").replace(/ß/g, "ss")
  .replace(/[\p{Pd}\s]+/gu, " ")

function display(name: string, labels: Names | undefined, locale: string): string {
  return (locale === "de" ? labels?.[0] : locale === "tr" ? labels?.[1] : undefined) ?? name
}

export const countryDisplay = (name: string, locale: string) => display(name, countries[name], locale)

export function siteDisplay(name: string, country: string | null | undefined, locale: string): string {
  return country ? display(name, cities[country]?.[name], locale) : name
}

/** Entries for the custom country-label layer. The source properties stay canonical. */
export function localizedCountryLabels(locale: string): [string, string][] {
  return Object.keys(countries).flatMap((name) => {
    const label = countryDisplay(name, locale)
    return name === label ? [] : [[name, label]]
  })
}

type Place = { country: string; site?: string }
const aliases = (name: string, labels?: Names): [string, string][] => labels
  ? [[name, "en"], [labels[0], "de"], [labels[1], "tr"], ...labels.slice(2).map((value): [string, string] => [value, "de"])]
  : [[name, "en"]]
const places = [
  ...Object.entries(countries).map(([country, labels]) => ({ place: { country }, names: aliases(country, labels) })),
  ...Object.entries(cities).flatMap(([country, sites]) => Object.entries(sites ?? {}).map(([site, labels]) => ({
    place: { country, site },
    names: [...aliases(site, labels), ...aliases(site, labels).map(([value, lang]): [string, string] => [`${value}, ${countryDisplay(country, lang)}`, lang])],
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
  if (!origin || key(origin, "en") === key(country, "en")) return label
  const suffix = `, ${country}`
  if (origin.endsWith(suffix)) {
    const site = origin.slice(0, -suffix.length)
    return `${siteDisplay(site, country, locale)}, ${label}`
  }
  return `${siteDisplay(origin, country, locale)}, ${label}`
}
