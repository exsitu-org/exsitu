import sharp from "sharp"
import { louvreOriginalPath } from "./louvre-image"

const LOUVRE = "https://collections.louvre.fr"
const MAX_BYTES = 32768
// The card is a flat grey field with "Œuvre recherchée" in white. The catalogue has re-encoded
// it before (the grey moved by a step or two), so it is told by its colour shares, not a hash.
export function isSoughtCardPixels(pixels: Uint8Array): boolean {
  let grey = 0
  let white = 0
  for (let i = 0; i < pixels.length; i += 3) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    if (Math.abs(r - 102) <= 8 && Math.abs(g - 102) <= 8 && Math.abs(b - 105) <= 8) grey++
    else if (r > 230 && g > 230 && b > 230) white++
  }
  const n = pixels.length / 3
  return grey / n > 0.97 && white / n > 0.005 && white / n < 0.02
}
const results = new Map<string, { sought: boolean; expires: number }>()

export async function louvreSoughtStatus(src: string | null | undefined): Promise<boolean | null> {
  const path = louvreOriginalPath(src)
  if (!path) return false
  const cached = results.get(path)
  if (cached && cached.expires > Date.now()) return cached.sought

  try {
    const res = await fetch(LOUVRE + path, {
      headers: { Range: `bytes=0-${MAX_BYTES - 1}` },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(1800),
    })
    if (!res.ok) return null
    const total = Number(res.headers.get("content-range")?.split("/").at(-1) ?? res.headers.get("content-length"))
    if (!Number.isFinite(total) || total < 1 || total > MAX_BYTES) {
      await res.body?.cancel()
      return total > MAX_BYTES ? remember(path, false) : null
    }

    const input = sharp(Buffer.from(await res.arrayBuffer()), { limitInputPixels: 800 * 600 })
    const meta = await input.metadata()
    if (meta.width !== 800 || meta.height !== 600) return remember(path, false)
    const pixels = await input.toColourspace("srgb").removeAlpha().raw().toBuffer()
    return remember(path, isSoughtCardPixels(pixels))
  } catch {
    return null
  }
}

function remember(path: string, sought: boolean): boolean {
  if (results.size >= 5000) {
    const first = results.keys().next().value
    if (first) results.delete(first)
  }
  results.set(path, { sought, expires: Date.now() + 24 * 60 * 60 * 1000 })
  return sought
}
