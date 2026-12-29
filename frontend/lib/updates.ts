// What is new, for /updates, newest first: collections once they are live, and now and then a
// large change to the site. No fixes, no small features, no plans.
// `count` is the number of artifacts the collection had in the index when it was added.

export type Update =
  | { date: string; collection: string; count: number }
  /** Several museums at once: the name is a message of "updatesPage". */
  | { date: string; group: "frenchMuseums"; count: number }
  | { date: string; change: "mapSearch" | "searchLanguages" | "languages" | "design" }

export const UPDATES: Update[] = [
  { date: "2026-12-29", collection: "Musée du quai Branly – Jacques Chirac", count: 291959 },
  { date: "2026-12-29", change: "mapSearch" },
  { date: "2026-12-25", collection: "National Museum of Asian Art", count: 3937 },
  { date: "2026-12-25", collection: "Cooper Hewitt, Smithsonian Design Museum", count: 3415 },
  { date: "2026-12-25", collection: "National Museum of African American History and Culture", count: 88 },
  { date: "2026-12-24", collection: "Penn Museum", count: 204787 },
  { date: "2026-12-24", group: "frenchMuseums", count: 33039 },
  { date: "2026-12-24", change: "searchLanguages" },
  { date: "2026-12-23", collection: "The Cleveland Museum of Art", count: 16830 },
  { date: "2026-12-16", change: "languages" },
  { date: "2026-12-11", change: "design" },
]

/** The updates by month, in the order they are listed. */
export function byMonth(updates: Update[]): [string, Update[]][] {
  const months = new Map<string, Update[]>()
  for (const update of updates) {
    const month = update.date.slice(0, 7)
    months.set(month, [...(months.get(month) ?? []), update])
  }
  return [...months]
}
