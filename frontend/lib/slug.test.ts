import { describe, expect, it } from "vitest"
import { bySlug, canonicalSlugPath, slugify, withOwnSlug } from "./slug"

describe("slugify", () => {
  it("lowercases, drops accents and joins words with hyphens", () => {
    expect(slugify("Egypt")).toBe("egypt")
    expect(slugify("Côte d'Ivoire")).toBe("cote-d-ivoire")
    expect(slugify("Museum für Islamische Kunst")).toBe("museum-fur-islamische-kunst")
    expect(slugify("The Metropolitan Museum of Art")).toBe("the-metropolitan-museum-of-art")
  })
  it("keeps disambiguating tags and reads & as and", () => {
    expect(slugify("Kano (State)")).toBe("kano-state")
    expect(slugify("Trinidad & Tobago")).toBe("trinidad-and-tobago")
  })
  it("gives an empty slug to a name without Latin letters", () => {
    expect(slugify("القاهرة")).toBe("")
  })
})

describe("bySlug", () => {
  const items = [{ name: "Kano (State)" }, { name: "Kano (City)" }, { name: "Egypt" }]
  it("finds the item", () => expect(bySlug(items, "egypt")).toEqual({ name: "Egypt" }))
  it("is undefined for an unknown slug", () => expect(bySlug(items, "peru")).toBeUndefined())
  it("is undefined when two names share the slug", () => {
    expect(bySlug([{ name: "Côte" }, { name: "Cote" }], "cote")).toBeUndefined()
  })
})

describe("withOwnSlug", () => {
  it("drops names that have no slug or share one", () => {
    const names = [{ name: "Çorum" }, { name: "Corum" }, { name: "Swat Valley" }, { name: "?" }]
    expect(withOwnSlug(names).map((i) => i.name)).toEqual(["Swat Valley"])
  })
})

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
  it("leads a country's current name to the page at its stored name", () => {
    expect(canonicalSlugPath("/place/turkiye")).toBe("/place/turkey")
    expect(canonicalSlugPath("/tr/place/T%C3%BCrkiye")).toBe("/tr/place/turkey")
  })
  it("leaves right slugs and other paths alone", () => {
    expect(canonicalSlugPath("/place/ethiopia")).toBeNull()
    expect(canonicalSlugPath("/place/ethiopia/site/axum")).toBeNull()
    expect(canonicalSlugPath("/place/turkey")).toBeNull()
    expect(canonicalSlugPath("/object/12")).toBeNull()
    expect(canonicalSlugPath("/place/%E0%A4%A")).toBeNull()
  })
})
