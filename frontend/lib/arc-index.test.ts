import { describe, expect, it } from "vitest"
import { groupByInstitution, groupByPlace } from "./arc-index"

// Five records from Egypt, three from Syria; one of them reads "Egypt or Syria".
const arcs = [
  { place_name: "Egypt", institution_name: "Museum", object_count: 5, primary_count: 5 },
  { place_name: "Syria", institution_name: "Museum", object_count: 3, primary_count: 2 },
]

describe("arc groups", () => {
  it("count a record naming two places once in the museum's total", () => {
    const [museum] = groupByInstitution(arcs)
    expect(museum.count).toBe(7)
    expect(museum.related.map((r) => r.count)).toEqual([5, 3])
  })
  it("count it at each of its places", () => {
    expect(groupByPlace(arcs).map((g) => g.count)).toEqual([5, 3])
  })
})
