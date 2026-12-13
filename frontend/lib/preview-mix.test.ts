import { describe, expect, it } from "vitest"
import { mixForPreview } from "./preview-mix"

const o = (institution_name: string, inventory_number: string, place_name_normalized = "Neyshabur") =>
  ({ institution_name, inventory_number, place_name_normalized })

describe("mixForPreview", () => {
  it("lets museums and number series take turns", () => {
    const mixed = mixForPreview([o("Met", "48.101.1"), o("Met", "48.101.2"), o("Met", "40.170.1"), o("Walters", "47.1"), o("Walters", "47.2")])
    expect(mixed.map((m) => m.inventory_number)).toEqual(["48.101.1", "47.1", "40.170.1", "47.2", "48.101.2"])
  })
  it("keeps every object", () => {
    const list = [o("Met", "1"), o("Met", "2", "Shush"), o("Walters", "3")]
    expect(mixForPreview(list)).toHaveLength(3)
  })
})
