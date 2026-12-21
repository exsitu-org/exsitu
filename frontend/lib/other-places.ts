/**
 * "Other places" (DE "Weitere Orte", TR "Diğer yerler"): the records with no country but a
 * named place (Casas Grandes; "Iran, Caucasus, or SWANA"). It is sent as the country, and the
 * API answers with those records (backend place-group.js OTHER_PLACES).
 */
export const OTHER_PLACES = "Other places"

const NOT_A_PLACE = /^(n\/?a|unknown|unbekannt|inconnu|onbekend)$/i

/** The site a country-less record is grouped under, as the API groups it; null if it names none. */
export function otherPlaceSite(a: { country_en?: string | null; place_name_normalized?: string | null; city_en?: string | null }): string | null {
  if (a.country_en?.trim()) return null
  const name = a.place_name_normalized?.trim() || a.city_en?.trim() || ""
  return name && !NOT_A_PLACE.test(name) ? name : null
}
