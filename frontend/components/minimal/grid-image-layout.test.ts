import { describe, expect, it } from "vitest"
import { turnedImageRatio } from "./grid-image-layout"

describe("turned grid images", () => {
  it("turns a 2.25:1 portrait at the shared threshold", () => {
    const ratio = 1 / 2.25
    expect(turnedImageRatio(ratio)).toBe(ratio)
  })

  it("leaves ordinary portraits and missing images upright and caps very long photos", () => {
    expect(turnedImageRatio(1 / 2.1)).toBeUndefined()
    expect(turnedImageRatio(null)).toBeUndefined()
    expect(turnedImageRatio(0.1)).toBe(1 / 8)
  })
})
