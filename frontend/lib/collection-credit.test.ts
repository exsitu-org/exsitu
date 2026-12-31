import { describe, expect, it } from "vitest"
import { collectionCredit } from "./collection-credit"

describe("collectionCredit", () => {
  it("lists every licence", () => {
    expect(collectionCredit(["http://creativecommons.org/licenses/by/4.0/", "http://creativecommons.org/publicdomain/zero/1.0/"])).toBe("CC BY 4.0, CC0")
  })
  it("gives a single credit as stated, several as ©", () => {
    expect(collectionCredit(["© Lysiane Gauthier", "Lysiane  Gauthier"])).toBe("© Lysiane Gauthier")
    expect(collectionCredit(["© musée Bargoin", "© Laure Cadot"])).toBe("©")
  })
  it("does not claim one licence for all", () => {
    expect(collectionCredit(["CC0 Paris Musées / Musée Cernuschi", "Paris Musées / Musée Cernuschi", "Paris Musées"])).toBe("CC0, ©")
  })
  it("is empty when nothing is stated", () => {
    expect(collectionCredit([])).toBeNull()
    expect(collectionCredit(["©"])).toBeNull()
  })
})
