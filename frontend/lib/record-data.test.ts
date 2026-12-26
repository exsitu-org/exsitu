import { describe, expect, it } from "vitest"
import { recordData, scriptJson } from "./record-data"

const record = {
  id: 917404, label: "MAO 936/81 e", inventory: "MAO 936/81 e", origin: "Damascus, Syria", country: "Syria", located: true,
  latitude: 33.51, longitude: 36.29, date: "14th century; 15th century", institution: "Musée du Louvre", institutionCity: "Paris",
  sourceUrl: "https://collections.louvre.fr/ark:/53355/cl010324076",
}

describe("recordData", () => {
  it("names origin, holder and the institution's own page", () => {
    expect(recordData(record)).toMatchObject({
      "@id": "https://exsitu.org/object/917404",
      name: "MAO 936/81 e, Musée du Louvre",
      spatialCoverage: { name: "Damascus, Syria", geo: { latitude: 33.51, longitude: 36.29 } },
      provider: { "@type": "Museum", name: "Musée du Louvre" },
      isBasedOn: record.sourceUrl,
    })
  })

  it("gives no point when only the country is known", () => {
    expect(recordData({ ...record, origin: "Syria", located: false }).spatialCoverage).not.toHaveProperty("geo")
  })

  it("leaves out what the record doesn't say", () => {
    const d = recordData({ ...record, inventory: null, origin: null, date: null, sourceUrl: null })
    for (const key of ["identifier", "spatialCoverage", "temporal", "isBasedOn"]) expect(d).not.toHaveProperty(key)
  })

  it("can't close its script element", () => {
    expect(scriptJson({ a: "</script>" })).not.toContain("</")
  })
})
