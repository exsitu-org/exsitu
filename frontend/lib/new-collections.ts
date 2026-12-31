// When a collection was added to the index, newest first, each once it is live. The names
// of the last five stand under "Recently added" on /collections; add a line after an import. One museum per
// line: a set of many small ones is left out.
export const ADDED: { date: string; collection: string }[] = [
  { date: "2026-12-29", collection: "Musée du quai Branly – Jacques Chirac" },
  { date: "2026-12-25", collection: "National Museum of Asian Art" },
  { date: "2026-12-25", collection: "Cooper Hewitt, Smithsonian Design Museum" },
  { date: "2026-12-25", collection: "National Museum of African American History and Culture" },
  { date: "2026-12-24", collection: "Penn Museum" },
  { date: "2026-12-23", collection: "The Cleveland Museum of Art" },
]

/** The five added last: always five, so the list neither empties nor grows old. */
export const LATEST = ADDED.slice(0, 5).map((a) => a.collection)
