import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const smb = (n: number) => `https://search.smb.museum/media/images/thumbs/extra_large/001/001/${n}.jpg`
const large = (n: number) => smb(n).replace("extra_large", "large")
class FakeImage {
  static open: FakeImage[] = []
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 1200
  naturalHeight = 800
  url = ""
  set src(url: string) { this.url = url; if (url) FakeImage.open.push(this) }
}
const take = (url: string) => {
  const i = FakeImage.open.findIndex((img) => img.url === url)
  return FakeImage.open.splice(i, 1)[0]
}
const urls = () => FakeImage.open.map((img) => img.url)
const settle = () => vi.advanceTimersByTimeAsync(0)

describe("image queue", () => {
  let queue: typeof import("./image-queue")
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    vi.stubGlobal("Image", FakeImage)
    FakeImage.open = []
    queue = await import("./image-queue")
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it("asks Berlin for a few pictures at a time and other hosts at once", async () => {
    for (let n = 1; n <= 10; n++) void queue.loadPicture(smb(n))
    expect(urls()).toEqual([1, 2, 3, 4].map(smb))
    void queue.loadPicture("https://images.metmuseum.org/a.jpg")
    expect(urls()).toHaveLength(queue.AT_ONCE + 1)
    take(smb(1)).onload!()
    await settle()
    expect(urls()).toContain(smb(5))
  })

  it("tries a failed picture again in the smaller size", async () => {
    const result = queue.loadPicture(smb(1))
    await vi.advanceTimersByTimeAsync(1000)
    take(smb(1)).onerror!()
    await vi.advanceTimersByTimeAsync(1500)
    take(large(1)).onload!()
    await expect(result).resolves.toEqual({ src: large(1), ratio: 1.5, width: 1200 })
  })

  it("gives up after four tries", async () => {
    const result = queue.loadPicture(smb(1))
    for (let n = 0; n < 4; n++) {
      await vi.advanceTimersByTimeAsync(1000)
      take(n % 2 ? large(1) : smb(1)).onerror!()
      await vi.advanceTimersByTimeAsync(12000)
    }
    await expect(result).resolves.toBeNull()
    expect(urls()).toEqual([])
  })

  it("pauses the line after a quick refusal", async () => {
    for (let n = 1; n <= 6; n++) void queue.loadPicture(smb(n))
    take(smb(1)).onerror!()
    await vi.advanceTimersByTimeAsync(1900)
    expect(urls()).not.toContain(smb(5))
    await vi.advanceTimersByTimeAsync(200)
    expect(urls()).toContain(smb(5))
  })

  it("loads a tile in view first and drops pictures of a place left behind", async () => {
    let wanted = true
    for (let n = 1; n <= 5; n++) void queue.loadPicture(smb(n))
    const dropped = queue.loadPicture(smb(6), () => wanted)
    void queue.loadPicture(smb(7))
    queue.bringForward(smb(7))
    take(smb(1)).onload!()
    await settle()
    expect(urls()).toContain(smb(7))
    wanted = false
    take(smb(2)).onload!()
    take(smb(3)).onload!()
    await settle()
    await expect(dropped).resolves.toBeNull()
    expect(urls()).not.toContain(smb(6))
  })
})
