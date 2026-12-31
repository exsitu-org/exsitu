import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchObjectsByCountry } from "./api"

const page = { data: [], meta: { pagination: { page: 1, pageSize: 40, pageCount: 0, total: 0 } } }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("window", {})
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("a dropped connection", () => {
  it("is tried again", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError("Load failed")).mockResolvedValue(new Response(JSON.stringify(page)))
    vi.stubGlobal("fetch", fetch)
    const result = fetchObjectsByCountry("Ecuador", 1, 40)
    await vi.runAllTimersAsync()
    await expect(result).resolves.toMatchObject({ objects: [] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it("gives up after three more tries", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Load failed"))
    vi.stubGlobal("fetch", fetch)
    const result = expect(fetchObjectsByCountry("Jordan", 1, 40)).rejects.toThrow("Load failed")
    await vi.runAllTimersAsync()
    await result
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
