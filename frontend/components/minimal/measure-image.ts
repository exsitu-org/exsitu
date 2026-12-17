const PRELOAD_TIMEOUT_MS = 8000

// Get the image's proportions before its tile takes up space in the grid.
export function measureImage(src: string, referrerPolicy?: ReferrerPolicy): Promise<{ ratio: number; width: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const finish = (size: { ratio: number; width: number } | null) => {
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(size)
    }
    const timer = setTimeout(() => finish(null), PRELOAD_TIMEOUT_MS)
    if (referrerPolicy) img.referrerPolicy = referrerPolicy
    img.onload = () => finish(img.naturalWidth && img.naturalHeight ? { ratio: img.naturalWidth / img.naturalHeight, width: img.naturalWidth } : null)
    img.onerror = () => finish(null)
    img.src = src
  })
}

// The task's result, or `fallback` if it takes longer than `ms`.
export function withDeadline<T>(task: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    task.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
