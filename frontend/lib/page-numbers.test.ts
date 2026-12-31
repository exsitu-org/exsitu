import { describe, expect, it } from "vitest"
import { pageNumbers } from "./page-numbers"

describe("pageNumbers", () => {
  it("keeps the first, the last and the neighbours", () => {
    expect(pageNumbers(1, 1)).toEqual([1])
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3])
    expect(pageNumbers(1, 4)).toEqual([1, 2, 3, 4])
    expect(pageNumbers(1, 141)).toEqual([1, 2, 3, null, 141])
    expect(pageNumbers(4, 141)).toEqual([1, 2, 3, 4, 5, null, 141])
    expect(pageNumbers(70, 141)).toEqual([1, null, 69, 70, 71, null, 141])
    expect(pageNumbers(141, 141)).toEqual([1, null, 139, 140, 141])
  })
})
