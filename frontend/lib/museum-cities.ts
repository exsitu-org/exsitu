// Cities of museums that are also places artifacts came from, by country: there the city in a record
// leads to its place view. A city not listed (Stockholm) has no such artifacts and stays plain text,
// and so does Durham: one museum is in England, the artifacts came from the one in the United States.
// From /museum-objects/place-list?level=sites and the museums' institution_city_en, 2027-01-01.
const CITIES: Record<string, string[]> = {
  "Austria": ["Vienna"],
  "France": ["Aix-en-Provence", "Amiens", "Angers", "Auch", "Autun", "Auxerre", "Beaune", "Beauvais", "Belfort", "Blois", "Bordeaux", "Boulogne-sur-Mer", "Bourg-en-Bresse", "Bourges", "Caen", "Chalon-sur-Saône", "Chantilly", "Clermont-Ferrand", "Colmar", "Compiègne", "Cosne-Cours-sur-Loire", "Creil", "Dieppe", "Dijon", "Dreux", "Fontainebleau", "Fécamp", "Grasse", "Grenoble", "Guéret", "Langres", "Laon", "Lille", "Lyon", "Mantes-la-Jolie", "Marseille", "Mâcon", "Nancy", "Nantes", "Narbonne", "Nevers", "Nîmes", "Orléans", "Paris", "Pau", "Perpignan", "Poligny", "Reims", "Rennes", "Rouen", "Saint-Germain-en-Laye", "Saint-Omer", "Sarreguemines", "Saumur", "Senlis", "Sens", "Sèvres", "Toulouse", "Tours", "Troyes", "Versailles"],
  "Germany": ["Berlin", "Cologne", "Dresden", "Frankfurt am Main", "Munich"],
  "Greece": ["Athens"],
  "Guadeloupe": ["Pointe-à-Pitre"],
  "Ireland": ["Dublin"],
  "Italy": ["Naples", "Rome"],
  "Netherlands": ["Amsterdam", "Leiden"],
  "Portugal": ["Lisbon"],
  "Romania": ["Bucharest", "Constanța", "Timișoara"],
  "Spain": ["Toledo"],
  "United Kingdom": ["London"],
  "United States": ["Baltimore", "Chicago", "Cleveland", "New Haven", "New York", "Philadelphia", "Saint Paul", "Washington, D.C."],
}

const COUNTRY = new Map(Object.entries(CITIES).flatMap(([country, cities]) => cities.map((city) => [city, country] as const)))

/** The place view of a museum's city, or null when nothing recorded came from there. */
export function museumCityParams(city: string): { place: string; site: string } | null {
  const country = COUNTRY.get(city)
  return country ? { place: country, site: city } : null
}
