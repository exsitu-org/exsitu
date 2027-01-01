import { describe, expect, it } from "vitest"
import { listOrder, stepsFrom, withPage, type ArtifactWalk } from "./artifact-walk"
import type { MuseumObject } from "@/types"

const walk: ArtifactWalk = {
  path: "/collection/x/y", view: { institution: "X" }, pageCount: 3,
  items: [{ id: "4", page: 2 }, { id: "5", page: 2 }, { id: "6", page: 2 }],
}

describe("stepsFrom", () => {
  it("gives the neighbours and the way back to the artifact in its list", () => {
    expect(stepsFrom(walk, "5")).toEqual({ back: "/collection/x/y?page=2#artifact-5", previous: "4", next: "6", missing: null })
  })
  it("asks for the page before and after at the ends", () => {
    expect(stepsFrom(walk, "4")?.missing).toBe(1)
    expect(stepsFrom(walk, "6")?.missing).toBe(3)
  })
  it("ends at the ends of the whole list", () => {
    const all = withPage(withPage(walk, 1, ["3"]), 3, ["6", "7"])
    expect(all.items.map((i) => i.id)).toEqual(["3", "4", "5", "6", "7"])
    expect(stepsFrom(all, "3")).toEqual({ back: "/collection/x/y#artifact-3", previous: null, next: "4", missing: null })
    expect(stepsFrom(all, "7")).toMatchObject({ previous: "6", next: null, missing: null })
  })
  it("knows nothing of an artifact outside the list", () => {
    expect(stepsFrom(walk, "99")).toBeNull()
  })
})

it("lists the artifacts with a picture first", () => {
  const o = (id: number, img_url: string | null) => ({ id, attributes: { img_url } }) as unknown as MuseumObject
  expect(listOrder([o(1, null), o(2, "https://example.org/a.jpg"), o(3, null)])).toEqual(["2", "1", "3"])
})
