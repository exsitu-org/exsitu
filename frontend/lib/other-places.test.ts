import { describe, expect, it } from "vitest"
import { otherPlaceSite } from "./other-places"

describe("otherPlaceSite", () => {
  it("groups a country-less record under its place", () => {
    expect(otherPlaceSite({ country_en: null, place_name_normalized: null, city_en: "Casas Grandes" })).toBe("Casas Grandes")
    expect(otherPlaceSite({ country_en: "", place_name_normalized: "Phoenicia", city_en: null })).toBe("Phoenicia")
  })
  it("gives none with a country or without a real place", () => {
    expect(otherPlaceSite({ country_en: "Mexico", city_en: "Casas Grandes" })).toBeNull()
    expect(otherPlaceSite({ country_en: null, place_name_normalized: "N/A" })).toBeNull()
    expect(otherPlaceSite({ country_en: null })).toBeNull()
  })
})
