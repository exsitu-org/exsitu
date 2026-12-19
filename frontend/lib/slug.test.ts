import { describe, expect, it } from "vitest"
import { canonicalSlugPath } from "./slug"

describe("canonicalSlugPath", () => {
  it("lowercases and slugs place and collection names", () => {
    expect(canonicalSlugPath("/place/Ethiopia")).toBe("/place/ethiopia")
    expect(canonicalSlugPath("/place/United%20States")).toBe("/place/united-states")
    expect(canonicalSlugPath("/collection/Weltmuseum%20Wien")).toBe("/collection/weltmuseum-wien")
  })
  it("keeps the locale prefix", () => {
    expect(canonicalSlugPath("/de/place/Ethiopia")).toBe("/de/place/ethiopia")
    expect(canonicalSlugPath("/tr/collection/Weltmuseum%20Wien")).toBe("/tr/collection/weltmuseum-wien")
  })
  it("leaves right slugs and other paths alone", () => {
    expect(canonicalSlugPath("/place/ethiopia")).toBeNull()
    expect(canonicalSlugPath("/place/ethiopia/site/axum")).toBeNull()
    expect(canonicalSlugPath("/object/12")).toBeNull()
    expect(canonicalSlugPath("/place/%E0%A4%A")).toBeNull()
  })
})
