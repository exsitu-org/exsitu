import { describe, expect, it } from "vitest"
import { byMonth, UPDATES } from "./updates"

describe("updates", () => {
  it("are listed newest first, under their month", () => {
    const dates = UPDATES.map((u) => u.date)
    expect(dates).toEqual([...dates].sort().reverse())
    expect(byMonth(UPDATES).flatMap(([, list]) => list)).toEqual(UPDATES)
  })
})
