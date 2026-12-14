import { afterEach, describe, expect, it, vi } from "vitest"
import { applyNoTrack, linkHost, track } from "./analytics"

describe("track", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("does nothing without the Umami script", () => {
    vi.stubGlobal("window", {})
    expect(() => track("map_open", { from: "Egypt" })).not.toThrow()
  })

  it("drops empty values and caps long strings", () => {
    const calls: unknown[][] = []
    vi.stubGlobal("window", { umami: { track: (...args: unknown[]) => calls.push(args) } })
    track("search_pick", { query: "x".repeat(300), type: "site", pick: "", id: undefined, n: 0 })
    expect(calls).toHaveLength(1)
    const [event, data] = calls[0] as [string, Record<string, unknown>]
    expect(event).toBe("search_pick")
    expect(data).toEqual({ query: "x".repeat(100), type: "site", n: 0 })
  })

  it("never throws if the tracker does", () => {
    vi.stubGlobal("window", { umami: { track: () => { throw new Error("blocked") } } })
    expect(() => track("export")).not.toThrow()
  })
})

describe("applyNoTrack", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("sets, keeps and clears the flag Umami reads", () => {
    const store = new Map<string, string>()
    vi.stubGlobal("window", {
      localStorage: {
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    })
    applyNoTrack("")
    expect(store.size).toBe(0)
    applyNoTrack("?notrack")
    expect(store.get("umami.disabled")).toBe("1")
    applyNoTrack("?map=1")
    expect(store.get("umami.disabled")).toBe("1")
    applyNoTrack("?notrack=0")
    expect(store.size).toBe(0)
  })

  it("never throws when storage is blocked", () => {
    vi.stubGlobal("window", {})
    expect(() => applyNoTrack("?notrack")).not.toThrow()
  })
})

describe("linkHost", () => {
  it("keeps only the hostname", () => {
    expect(linkHost("https://id.smb.museum/object/794830?x=1")).toBe("id.smb.museum")
    expect(linkHost("not a url")).toBeUndefined()
    expect(linkHost(null)).toBeUndefined()
  })
})
