import { afterEach, describe, expect, it, vi } from "vitest"
import { withDeadline } from "./measure-image"

describe("withDeadline", () => {
  afterEach(() => { vi.useRealTimers() })

  it("keeps a result that arrives in time", async () => {
    await expect(withDeadline(Promise.resolve("picture"), 100, "waiting")).resolves.toBe("picture")
  })

  it("does not wait past the deadline for a task that never settles", async () => {
    vi.useFakeTimers()
    const result = withDeadline(new Promise<string>(() => {}), 100, "waiting")
    await vi.advanceTimersByTimeAsync(100)
    await expect(result).resolves.toBe("waiting")
  })
})
