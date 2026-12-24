import { describe, expect, it } from "vitest"

// Group shows every artifact of a museum: the ones with a Place, Site or Spot on its cards,
// the rest below them ("unplaced"). One rule for every museum, checked for every museum.
// A record that names two places is on both cards, so cards + rest may exceed the total, never miss it.
// Runs against a live site only: SITE_URL=https://exsitu.org pnpm test
const SITE = process.env.SITE_URL

describe.skipIf(!SITE)(`Group totals per museum (${SITE})`, () => {
  it("cards and the artifacts below them hold every artifact, at Sites and at Spots", async () => {
    const get = async (path: string) => {
      const res = await fetch(`${SITE}/api/proxy/${path}`)
      expect(res.ok, path).toBe(true)
      return res.json()
    }
    const count = async (institution: string, unplaced?: string) =>
      (await get(`by-country?${new URLSearchParams({ institution, page: "1", pageSize: "1", ...(unplaced && { unplaced }) })}`)).meta.pagination.total as number
    const { institutions } = await get("resolver-stats")
    expect(institutions.length).toBeGreaterThan(0)
    const missing: string[] = []
    for (const { name } of institutions as { name: string }[]) {
      const total = await count(name)
      for (const level of ["sites", "spots"]) {
        const { data } = await get(`place-list?${new URLSearchParams({ level, institution: name })}`)
        const cards = (data as { count: number }[]).reduce((sum, g) => sum + Number(g.count), 0)
        const rest = await count(name, level)
        if (cards + rest < total) missing.push(`${name}, ${level}: ${cards} on cards + ${rest} below < ${total}`)
      }
    }
    expect(missing).toEqual([])
  }, 900_000)
})
