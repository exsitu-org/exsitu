import { describe, expect, it } from "vitest"
import { listedPlaceRow } from "./listed-place-row"

describe("listedPlaceRow", () => {
  it("links a site and a spot to their view", () => {
    expect(listedPlaceRow({ name: "Shush", country: "Iran", count: 3 }, { Iran: "İran" }, "tr")).toMatchObject({ href: "/?place=Iran&site=Shush", more: "İran" })
    expect(listedPlaceRow({ name: "Serapeum", country: "Egypt", site: "Saqqara", count: 2 }, {}, "en")).toMatchObject({ href: "/?place=Egypt&site=Saqqara&precise=Serapeum", more: "Saqqara, Egypt" })
  })
})
