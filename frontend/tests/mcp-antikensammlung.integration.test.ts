import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"

// Acceptance cases for the MCP server, run through a real MCP client against a
// running server (local dev by default; MCP_URL=https://exsitu.org/api/proxy/mcp
// to check production). Skipped when the server isn't reachable. Counts are
// pinned to the 2026-10-04 Antikensammlung data.
const MCP_URL = process.env.MCP_URL ?? "http://localhost:3000/api/proxy/mcp"

describe(`MCP get_origins / count_objects for Antikensammlung (${MCP_URL})`, () => {
  const client = new Client({ name: "ex-situ-tests", version: "1.0.0" })
  let reachable = false
  const call = async (name: string, args: Record<string, unknown>) => {
    const res: any = await client.callTool({ name, arguments: args })
    expect(res.isError, res.content?.[0]?.text).toBeFalsy()
    return JSON.parse(res.content[0].text)
  }

  beforeAll(async () => {
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL)))
      reachable = true
    } catch {
      console.warn(`MCP server not reachable at ${MCP_URL}; skipping integration tests`)
    }
  }, 30_000)
  afterAll(async () => {
    if (reachable) await client.close()
  })
  beforeEach((ctx) => {
    if (!reachable) ctx.skip()
  })

  it("detail=country reports coverage and how much of it the country flows cover", async () => {
    const r = await call("get_origins", { institution: "Antikensammlung", detail: "country" })
    expect(r.coverage.total).toBe(5612)
    expect(r.coverage.located + r.coverage.unlocated).toBe(r.coverage.total)
    // Country flows exclude located objects that have no country.
    // 2405 since 2026-10-08: 13 "Agora" records that a fuzzy match had geocoded to
    // Warsaw lost their (wrong) coordinates and country and wait for review.
    // 2472 since 2026-10-13: 67 located objects (Samos, Kerch, Myrina, ...) got the
    // country of the GeoNames town their place name and point both match.
    // 2673 since 2026-10-16: 201 records without coordinates got the findspot of
    // their museum-digital record (etl/sources/backfill_smb_event_attribution.py).
    // 2659 since 2026-10-17: 14 "Theben" records placed at Devín, Slovakia (German
    // "Theben") lost the point and country; Greece or Egypt is not stated, so they wait for review.
    // 2650 since 2026-10-17 (Italy review): 9 records geocoded to a same-name Italian place
    // (Weiden, Ligurio, Naxos, ...) whose real place the record doesn't settle wait for review.
    // 2654 since 2026-10-19: 4 "Altarterrasse" records (Pergamon) had no point and no
    // labels; they now take the altar terrace's place and country (etl/fix_pergamon_sites.py).
    // 2644 since 2026-10-21 (point review): the 10 "Agios Sostis" records lose their point
    // and wait for review; the geocoder had placed them on an islet and a village elsewhere
    // in Greece, and the record names Agios Sostis in Arkadien.
    // 2770 since 2026-12-14 (place-name audit): more records have a point after German
    // place names got English labels, homonyms were fixed and regions got their point.
    expect(r.flows_objects).toBe(2770)
    expect(r.flows_objects).toBeLessThanOrEqual(r.coverage.located)
    expect(r.note).toMatch(/^\d+ of 5612 objects \(\d+%\) have a located origin/)
    expect(r.note).not.toMatch(/slightly higher/)
  })

  it("detail=site merges Olympia into one row with variants", async () => {
    const r = await call("get_origins", { institution: "Antikensammlung", detail: "site", limit: 5 })
    const olympia = r.flows.filter((f: any) => f.origin === "Olympia")
    expect(olympia).toHaveLength(1)
    expect(olympia[0].objects).toBe(381) // 372 + 4 "Olympia?" (site key) + 5 Gymnasion, House of Nero, Pelopion (precise places, 2026-10-16)
    expect(olympia[0].variants).toEqual(expect.arrayContaining(["Olympia, Greece", "Olympia"]))
  })

  it("detail=site leaves out country-level records and counts them separately", async () => {
    const r = await call("get_origins", { institution: "Antikensammlung", detail: "site", limit: 50, offset: 0 })
    const all: any[] = [...r.flows]
    for (let offset = 50; offset < r.flows_total; offset += 50) {
      all.push(...(await call("get_origins", { institution: "Antikensammlung", detail: "site", limit: 50, offset })).flows)
    }
    expect(all).toHaveLength(r.flows_total)
    const origins = all.map((f) => f.origin)
    expect(origins).not.toContain("Turkey")
    expect(origins).not.toContain("Egypt")
    expect(all.every((f) => f.precision !== "country")).toBe(true)
    expect(r.country_level_only.flows).toBeGreaterThan(0)

    const withCountry = await call("get_origins", {
      institution: "Antikensammlung", detail: "site", include_country_level: true, limit: 50,
    })
    expect(withCountry.flows_total).toBe(r.flows_total + r.country_level_only.flows)
    expect(withCountry).not.toHaveProperty("country_level_only")
  }, 60_000)

  it("signals truncation and pages without overlap", async () => {
    const page1 = await call("get_origins", { institution: "Antikensammlung", detail: "site", limit: 20 })
    expect(page1.truncated).toBe(true)
    expect(page1.returned).toBe(20)
    expect(page1.flows_total).toBeGreaterThan(20)
    const page2 = await call("get_origins", { institution: "Antikensammlung", detail: "site", limit: 20, offset: 20 })
    expect(page2.offset).toBe(20)
    const firstKeys = new Set(page1.flows.map((f: any) => `${f.origin}|${f.country}`))
    expect(page2.flows.some((f: any) => firstKeys.has(`${f.origin}|${f.country}`))).toBe(false)
  })

  // Since 2026-10-15 the data names Northern Cyprus origins Cyprus, as the map's
  // country labels do (etl/normalize/normalize_country_names.py, METHODOLOGY "Country labels").
  it("lists Northern Cyprus origins under Cyprus, without a disputed-territory flag", async () => {
    for (const detail of ["site", "country"]) {
      const r = await call("get_origins", { institution: "Antikensammlung", detail })
      expect(r.flows.some((f: any) => (f.country ?? f.origin) === "Cyprus"), detail).toBe(true)
      expect((r.flags ?? []).some((f: string) => f.includes("Northern Cyprus")), detail).toBe(false)
    }
  })

  it("count_objects returns total / located / unlocated", async () => {
    const r = await call("count_objects", { institution: "Antikensammlung" })
    expect(r.total).toBe(5612)
    expect(r.located + r.unlocated).toBe(r.total)
    expect(r).not.toHaveProperty("count")
  })
})

// One layer down: the backend view itself must already group Olympia, so the
// MCP merge is only a fallback. API_URL=https://exsitu.org/api to check production.
const API_URL = process.env.API_URL ?? "http://127.0.0.1:1337/api"

describe(`geospatial place grouping for Antikensammlung (${API_URL})`, () => {
  let rows: any[] | null = null
  beforeAll(async () => {
    try {
      const res = await fetch(`${API_URL}/museum-objects/geospatial?zoom=5&institution=Antikensammlung`)
      if (res.ok) rows = (await res.json()).data
    } catch {
      console.warn(`Backend not reachable at ${API_URL}; skipping`)
    }
  }, 30_000)
  beforeEach((ctx) => {
    if (!rows) ctx.skip()
  })

  it("returns Olympia as one row with its raw spellings", () => {
    const olympia = rows!.filter((r) => r.place_name.toLowerCase().startsWith("olympia") && !r.place_name.endsWith("?"))
    expect(olympia).toHaveLength(1)
    expect(olympia[0].object_count).toBe(381) // 372 + 4 "Olympia?" (site key) + 5 Gymnasion, House of Nero, Pelopion (precise places, 2026-10-16)
    expect(olympia[0].place_variants).toEqual(expect.arrayContaining(["Olympia", "Olympia, Greece"]))
  })

  it("puts the tomb under Tarquinia as a precise place, not a site of its own", async () => {
    const names = rows!.map((r) => r.place_name)
    expect(names).toContain("Tarquinia")
    expect(names).not.toContain("Tomba del Guerriero (Tarquinia)")
    const res = await fetch(`${API_URL}/museum-objects/precise-places?country=Italy&site=Tarquinia&institution=Antikensammlung`)
    const precise = (await res.json()).data.map((p: { name: string }) => p.name)
    expect(precise).toContain("Tomba del Guerriero")
  })

  it("has no two rows that differ only by case or a country suffix", () => {
    const keys = rows!.map((r) => `${r.institution_name}|${r.country}|${r.place_name.replace(new RegExp(`,\\s*${r.country}$`, "i"), "").trim().toLowerCase()}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})
