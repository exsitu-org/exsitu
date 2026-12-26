import { afterEach, describe, expect, it, vi } from "vitest"
import { applyNoTrack, countPeopleOnly, linkHost, track } from "./analytics"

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

describe("countPeopleOnly", () => {
  const page = (webdriver = false) => {
    const handlers = new Map<string, (e: Event) => void>()
    const w = {
      navigator: { webdriver },
      addEventListener: (n: string, f: (e: Event) => void) => handlers.set(n, f),
      removeEventListener: (n: string) => handlers.delete(n),
    } as unknown as Window
    return { w, handlers, fire: (n: string, isTrusted = true) => handlers.get(n)?.({ isTrusted } as Event) }
  }
  const settled = async (p: Promise<unknown>) => Promise.race([p, new Promise((r) => setTimeout(() => r("held"), 5))])

  it("holds everything until the first real input, then sends it unchanged", async () => {
    const { w, fire, handlers } = page()
    const send = countPeopleOnly(w)
    const view = send("event", { url: "/object/1" })
    expect(await settled(view)).toBe("held")
    fire("pointerdown", false) // made by a script
    expect(await settled(view)).toBe("held")
    fire("touchstart")
    expect(await view).toEqual({ url: "/object/1" })
    expect(await send("event", { name: "map_open" })).toEqual({ name: "map_open" })
    expect(handlers.size).toBe(0)
  })

  it("never counts a browser that says it is automated", async () => {
    const { w, fire } = page(true)
    const view = countPeopleOnly(w)("event", {})
    fire("touchstart")
    expect(await settled(view)).toBe("held")
  })
})
