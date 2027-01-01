import { describe, expect, it } from "vitest"
import type { MuseumObject } from "@/types"
import { buildCsv, buildGeoJson, buildJson } from "./object-export"

const artifact = (source_read_at: string | null) =>
  ({ id: 7, attributes: { inventory_number: "A 1", longitude: 10, latitude: 20, source_link: "https://museum.example/1", source_read_at } }) as unknown as MuseumObject

describe("the day a record was read at the museum", () => {
  it("is the last column of the CSV, and empty when no day was kept", () => {
    const [head, known, unknown] = buildCsv([artifact("2026-10-22"), artifact(null)]).split("\n")
    expect(head.split(",").at(-1)).toBe("source_read_at")
    expect(known.split(",").at(-1)).toBe('"2026-10-22"')
    expect(unknown.split(",").at(-1)).toBe('""')
    expect(known.split(",")).toHaveLength(head.split(",").length)
  })
  it("is in the JSON and GeoJSON, null when unknown", () => {
    expect(JSON.parse(buildJson([artifact("2026-10-22")]))[0].source_read_at).toBe("2026-10-22")
    expect(JSON.parse(buildGeoJson([artifact(null)])).features[0].properties.source_read_at).toBeNull()
  })
})
