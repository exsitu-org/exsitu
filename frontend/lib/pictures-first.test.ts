import { expect, it } from "vitest"
import { picturesFirst } from "./pictures-first"

it("puts places without pictures last, largest first", () => {
  const rows = [{ name: "Ponsonby", count: 1513, pictures: 0 }, { name: "Karnak", count: 635, pictures: 555 }, { name: "Wayrapongo", count: 780, pictures: 0 }, { name: "Serapeum", count: 2086, pictures: 2070 }]
  expect(picturesFirst(rows).map((r) => r.name)).toEqual(["Serapeum", "Karnak", "Ponsonby", "Wayrapongo"])
})
