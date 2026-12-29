import { describe, expect, it } from "vitest"
import { makerHref, makerNames } from "./maker-names"

describe("makerNames", () => {
  it("takes the name out of the museum's words and loses none of them", () => {
    const cases: [string, string[]][] = [
      ["Edgar Littée (French, 1866 - 1931)", ["Edgar Littée"]],
      ["Feldman, Mike", ["Feldman, Mike"]],
      ["Kwanggi, Kalaba", ["Kwanggi, Kalaba"]],
      ["Fan Ho (Chinese, 1937–2016)", ["Fan Ho"]],
      ["Katsushika Hokusai 葛飾北斎 (1760-1849)", ["Katsushika Hokusai"]],
      ["Attributed to Heidelberg Painter (Greek, active 575 - 555 BC)", ["Heidelberg Painter"]],
      ["Arnold Chang (American, b. 1954); Michael Cherney (American, b. 1969)", ["Arnold Chang", "Michael Cherney"]],
      ["Painting attributed to Aqa Mirak (Iranian, active ca. 1525–1576 Qazvin); Mir 'Ali Haravi (died ca. 1550)", ["Aqa Mirak", "Mir 'Ali Haravi"]],
      ["Workshop or Circle of Wäldä Maryam (Ethiopia)", ["Wäldä Maryam"]],
      ["Possibly Olowe of Ise", ["Olowe of Ise"]],
      ["Adelaida Matamoros", ["Adelaida Matamoros"]],
    ]
    for (const [text, names] of cases) {
      const found = makerNames(text)
      expect(found.map((m) => m.name)).toEqual(names)
      expect(found.map((m) => m.before + m.name + m.after).join("; ")).toBe(text)
    }
  })
  it("searches the name as one phrase", () => {
    expect(makerHref("Fan Ho", "tr")).toBe("/tr?q=%22Fan+Ho%22")
  })
})
