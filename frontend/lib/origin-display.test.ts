import { describe, expect, it } from "vitest"
import { countryDisplay, countryOriginDisplay, findPlaces, localizedCountryLabels, storedCountryName, loosePlaceKey, siteDisplay } from "./origin-display"
import { findMappedSites } from "./mapped-site-search"
import { originFromLabel } from "./place-label"
import { displayObjectDate } from "./object-date"
import { mapPreviewImage, mapTitle } from "./map-title"

describe("localized places", () => {
  it.each(["Mısır", "MISIR", "MİSİR", "misir", "MiSıR", "Ägypten", "ÄGYPTEN", "Agypten", "Egypt"])(
    "resolves %s to the canonical country", (query) => {
      expect(findPlaces(query)[0]?.place).toEqual({ country: "Egypt" })
    },
  )
  it.each(["Turkey", "turkey", "Türkiye", "turkiye", "TÜRKİYE", "Türkei"])("finds Türkiye by %s", (query) => {
    expect(findPlaces(query)[0]).toMatchObject({ place: { country: "Turkey" }, rank: expect.toSatisfy((r: number) => r <= 1) })
  })
  it("shows Türkiye in English and keeps the stored name", () => {
    expect(countryDisplay("Turkey", "en")).toBe("Türkiye")
    expect(countryDisplay("Turkey", "de")).toBe("Türkiye")
    expect(countryDisplay("Turkmenistan", "en")).toBe("Turkmenistan")
    expect(localizedCountryLabels("en")).toEqual([["Turkey", "Türkiye"]])
    expect(siteDisplay("Turkey or Syria", null, "en")).toBe("Türkiye or Syria")
    expect(siteDisplay("Turkey", "Turkey", "en")).toBe("Türkiye")
    for (const origin of ["Turkey", "Türkiye"]) expect(countryOriginDisplay(origin, "Turkey", "de")).toBe("Türkiye")
    expect(countryOriginDisplay("Istanbul, Turkey", "Turkey", "tr")).toBe("İstanbul, Türkiye")
    expect(storedCountryName("turkiye")).toBe("Turkey")
    expect(storedCountryName("Egypt")).toBe("Egypt")
  })
  it("uses country-qualified city identities and leaves historic names in place", () => {
    expect(findPlaces("KAHIRE")[0]?.place).toEqual({ country: "Egypt", site: "Cairo" })
    expect(siteDisplay("Cairo", "United States", "tr")).toBe("Cairo")
    expect(siteDisplay("Alexandria", "Egypt", "tr")).toBe("İskenderiye")
    expect(siteDisplay("Cairo", "Egypt", "fr")).toBe("Le Caire")
    expect(countryDisplay("Cameroon", "fr")).toBe("Cameroun")
    expect(findPlaces("Cameroun")[0]?.place).toEqual({ country: "Cameroon" })
    expect(findPlaces("Turquie")[0]?.place).toEqual({ country: "Turkey" })
    expect(originFromLabel({ place_name: "Cairo", historical_name: "Fustat" }, (name) => siteDisplay(name, "Egypt", "tr"))).toBe("Kahire (Fustat)")
    expect(countryDisplay("Southwest Asia and North Africa (SWANA)", "tr")).toBe("Southwest Asia and North Africa (SWANA)")
  })
  it("keeps qualified choices for homonyms and normalizes arbitrary mapped names", () => {
    expect(findMappedSites("ROME").filter(({ site }) => site === "Rome").map(({ country }) => country))
      .toEqual(expect.arrayContaining(["Italy", "United States"]))
    expect(loosePlaceKey("Sa\u0303o   Paulo")).toBe(loosePlaceKey("SÃO PAULO"))
    expect(loosePlaceKey("Aix‑en‑Provence")).toBe(loosePlaceKey("aix en provence"))
  })
  it("localizes preview text and structured dates while keeping canonical preview parameters", () => {
    expect(mapTitle({ place: "Egypt" }, "de")).toBe("Ägypten")
    const preview = mapPreviewImage({ place: "Egypt" }, "tr")
    const params = new URL(preview.url, "http://localhost").searchParams
    expect(params.get("place")).toBe("Egypt")
    expect(params.get("locale")).toBe("tr")
    expect(preview.alt).toBe("Mısır")
    expect(displayObjectDate("10th century", "tr")).toBe("10. yüzyıl")
    expect(displayObjectDate("5th century BCE", "de")).toBe("5. Jahrhundert v. Chr.")
    expect(displayObjectDate("late New Kingdom", "tr")).toBe("late New Kingdom")
  })
})
