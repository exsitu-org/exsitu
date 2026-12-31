import { describe, expect, it } from "vitest"
import { ADDED, LATEST } from "./new-collections"

describe("new collections", () => {
  it("are listed newest first", () => {
    const dates = ADDED.map((a) => a.date)
    expect(dates).toEqual([...dates].sort().reverse())
  })
  it("shows the last five", () => {
    expect(LATEST).toEqual(ADDED.slice(0, 5).map((a) => a.collection))
  })
})
