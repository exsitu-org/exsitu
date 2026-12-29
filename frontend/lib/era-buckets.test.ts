import { describe, expect, it } from "vitest"
import { ERA_BUCKETS, collapseContiguousBuckets, dateParams, hasDates, strapiDateFilters, usableDateSpans } from "./era-buckets"

describe("usableDateSpans", () => {
  const counts = { "ce-9": 4, "ce-10": 4, "ce-11": 4, "ce-12": 7, "ce-13": 2 }
  const wide = { earliest: 801, latest: 1100, count: 4 }
  const spans = [
    wide,
    { earliest: 1101, latest: 1200, count: 3 },
    { earliest: 1150, latest: 1250, count: 2 },
    { earliest: 1800, latest: 1800, count: 4 },
    { earliest: 1101, latest: 1150, count: 2 },
  ]

  it("keeps a span that fills a bucket and drops the rest", () => {
    expect(usableDateSpans(counts, spans)).toContainEqual(wide)
    expect(usableDateSpans(counts, spans)).not.toContainEqual({ earliest: 1800, latest: 1800, count: 4 })
    expect(usableDateSpans(counts, spans)).not.toContainEqual({ earliest: 1101, latest: 1200, count: 3 })
  })

  it("collapses the buckets exactly as with every span", () => {
    expect(collapseContiguousBuckets(ERA_BUCKETS, counts, usableDateSpans(counts, spans)))
      .toEqual(collapseContiguousBuckets(ERA_BUCKETS, counts, spans))
  })

  it("has nothing to keep without counts", () => {
    expect(usableDateSpans({}, spans)).toEqual([])
  })
})

describe("strapiDateFilters", () => {
  it("adds nothing without a date selection", () => {
    expect(strapiDateFilters({})).toEqual({})
  })

  it("counts an acquisition year only when confirmed", () => {
    expect(strapiDateFilters({ acqDateStart: 2026, acqDateEnd: 2026 })).toEqual({
      "filters[acquisition_date_confidence][$eq]": "confirmed",
      "filters[acquisition_year_earliest][$lte]": "2026",
      "filters[acquisition_year_latest][$gte]": "2026",
    })
  })

  it("treats a missing or inferred acquisition year as unknown", () => {
    expect(Object.keys(strapiDateFilters({ acqUndated: true }))).toHaveLength(2)
  })
})

describe("only with image", () => {
  it("is sent with the dates but is not a date", () => {
    expect(dateParams({ onlyWithImages: true }).toString()).toBe("onlyWithImages=true")
    expect(dateParams({ onlyWithImages: undefined }).toString()).toBe("")
    expect(hasDates({ onlyWithImages: true })).toBe(false)
    expect(hasDates({ onlyWithImages: true, dateStart: 1801 })).toBe(true)
  })
})
