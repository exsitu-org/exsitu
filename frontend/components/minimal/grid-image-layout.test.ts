import { describe, expect, it } from "vitest"
import { GROUP_TURN_HEIGHT_TO_WIDTH, turnedImageRatio } from "./grid-image-layout"

describe("turned grid images", () => {
  it("keeps the existing Grid cutoff and turns a 2.25:1 portrait in Group", () => {
    const ratio = 1 / 2.25
    expect(turnedImageRatio(ratio)).toBeUndefined()
    expect(turnedImageRatio(ratio, GROUP_TURN_HEIGHT_TO_WIDTH)).toBe(ratio)
  })

  it("leaves ordinary portraits and missing images upright and caps very long photos", () => {
    expect(turnedImageRatio(1 / 2.1, GROUP_TURN_HEIGHT_TO_WIDTH)).toBeUndefined()
    expect(turnedImageRatio(null, GROUP_TURN_HEIGHT_TO_WIDTH)).toBeUndefined()
    expect(turnedImageRatio(0.1, GROUP_TURN_HEIGHT_TO_WIDTH)).toBe(1 / 8)
  })
})
