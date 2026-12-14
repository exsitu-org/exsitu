import { describe, expect, it } from "vitest"
import { isSoughtCardPixels } from "./louvre-image-server"

// 800×600 raw RGB: a flat field, with a share of white pixels standing for the lettering.
function card(grey: [number, number, number], white: number) {
  const pixels = new Uint8Array(800 * 600 * 3)
  const lettering = Math.round(800 * 600 * white)
  for (let i = 0; i < 800 * 600; i++) pixels.set(i < lettering ? [255, 255, 255] : grey, i * 3)
  return pixels
}

describe("isSoughtCardPixels", () => {
  it("knows the card through small changes of its grey", () => {
    expect(isSoughtCardPixels(card([102, 102, 104], 0.01))).toBe(true)
    expect(isSoughtCardPixels(card([101, 102, 106], 0.01))).toBe(true)
  })
  it("leaves photographs and blank fields alone", () => {
    expect(isSoughtCardPixels(card([180, 170, 160], 0.01))).toBe(false)
    expect(isSoughtCardPixels(card([102, 102, 104], 0))).toBe(false)
    expect(isSoughtCardPixels(card([102, 102, 104], 0.2))).toBe(false)
  })
})
