import { describe, expect, it } from "vitest"
import { byMonth, UPDATES } from "./updates"
import { slugify } from "./slug"

describe("updates", () => {
  it("are listed newest first, under their month", () => {
    const dates = UPDATES.map((u) => u.date)
    expect(dates).toEqual([...dates].sort().reverse())
    expect(byMonth(UPDATES).flatMap(([, list]) => list)).toEqual(UPDATES)
  })
  it("lead to the collection's own page", () => {
    for (const u of UPDATES) if ("collection" in u) expect(u.slug).toBe(slugify(u.collection))
  })
})
