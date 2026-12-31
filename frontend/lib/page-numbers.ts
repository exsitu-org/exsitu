/** The pages to offer: the first, the last and those around the current one; null is a gap. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const from = Math.max(1, Math.min(page - 1, pages - 2))
  const near = [from, from + 1, from + 2].filter((n) => n <= pages)
  const out: (number | null)[] = []
  for (const n of [...new Set([1, ...near, pages])]) {
    const last = out[out.length - 1]
    if (last != null && n - last === 2) out.push(n - 1)
    else if (last != null && n - last > 2) out.push(null)
    out.push(n)
  }
  return out
}
