// The Louvre gives its grey card a different asset URL for each record.
// The original rendition contains the card at its native 800 × 600 size.
export function louvreOriginalPath(src: string | null | undefined): string | null {
  const match = src?.trim().match(/^https:\/\/collections\.louvre\.fr(\/media\/cache\/original\/\d+\/\d+\/\d+_OG\.jpe?g)(?:[?#].*)?$/i)
  return match?.[1] ?? null
}

export async function isLouvreSoughtCard(src: string | null | undefined): Promise<boolean> {
  const path = louvreOriginalPath(src)
  if (!path) return false
  try {
    // v changes when the card is told differently: browsers keep an answer for an hour.
    const response = await fetch(`/api/proxy/louvre-image-status?${new URLSearchParams({ path, v: "2" })}`, {
      signal: AbortSignal.timeout(2500),
    })
    return response.ok && (await response.json()).sought === true
  } catch {
    return false
  }
}
