import { describe, expect, it } from "vitest"
import { placeCitationBibtex, placeCitationText } from "./cite"

const place = { label: "Bethlehem, Palestine", url: "https://exsitu.org/?place=Palestine&site=Bethlehem", count: 51, collections: ["Musée du Louvre", "The Metropolitan Museum of Art"] }

describe("place citation", () => {
  it("names the place, its counts, collections and address", () => {
    expect(placeCitationText(place, "2026-12-21")).toBe("exsitu. Bethlehem, Palestine: 51 artifacts in 2 collections (Musée du Louvre; The Metropolitan Museum of Art). https://exsitu.org/?place=Palestine&site=Bethlehem (accessed 2026-12-21).")
  })
  it("leaves out the collection names past five", () => {
    expect(placeCitationText({ ...place, collections: ["a", "b", "c", "d", "e", "f"] }, "2026-12-21")).toContain("in 6 collections. https")
  })
  it("keeps the address unescaped in BibTeX", () => {
    const bib = placeCitationBibtex(place, "2026-12-21")
    expect(bib).toContain("howpublished = {\\url{https://exsitu.org/?place=Palestine&site=Bethlehem}}")
    expect(bib).toContain("note = {51 artifacts in 2 collections. Musée du Louvre; The Metropolitan Museum of Art}")
  })
})
