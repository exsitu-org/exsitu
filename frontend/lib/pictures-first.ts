/** Most pictures first, then most artifacts; a row that does not say how many has them all. */
export const picturesFirst = <T extends { count: number; pictures?: number }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => (b.pictures ?? b.count) - (a.pictures ?? a.count) || b.count - a.count)
