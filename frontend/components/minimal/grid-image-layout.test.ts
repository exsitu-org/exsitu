import { describe, expect, it } from "vitest"
import { turnedImageRatio } from "./grid-image-layout"

describe("turned grid images", () => {
  it("keeps the existing Grid cutoff and turns a 3.6:1 portrait in Group", () => {
    const ratio = 1 / 3.6
    expect(turnedImageRatio(ratio)).toBeUndefined()
    expect(turnedImageRatio(ratio, 3.5)).toBe(ratio)
  })

  it("leaves ordinary portraits and missing images upright and caps very long photos", () => {
    expect(turnedImageRatio(0.7, 3.5)).toBeUndefined()
    expect(turnedImageRatio(null, 3.5)).toBeUndefined()
    expect(turnedImageRatio(0.1, 3.5)).toBe(1 / 8)
  })
})
