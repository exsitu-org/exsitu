"use client"

import { useEffect } from "react"

export const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01

const NORMAL = "width=device-width, initial-scale=1"

// Back to the normal size: Safari does it when the page asks for a largest scale of 1.
// The limit goes again at once, so the reader can still zoom.
export function normalSize() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (!meta || !zoomed()) return
  meta.content = `${NORMAL}, maximum-scale=1`
  setTimeout(() => { meta.content = NORMAL }, 300)
}

// Safari keeps a pinch zoom when the next page opens in place, which left the feed off centre
// with its bottom bar off screen. Each page starts at its normal size. While a page is zoomed,
// .fd-zoomed on the root lets it be pinched back (minimal.css).
export function ZoomReset() {
  useEffect(() => {
    normalSize()
    const mark = () => document.documentElement.classList.toggle("fd-zoomed", zoomed())
    mark()
    window.visualViewport?.addEventListener("resize", mark)
    // Where the page does not zoom, Safari takes two fingers on a picture for "open the link in a
    // new tab" (a click with the Command key) and leaves for the museum's site. Not here.
    let two = 0
    const fingers = (e: TouchEvent) => { if (e.touches.length > 1) two = Date.now() }
    const click = (e: MouseEvent) => {
      if (!e.metaKey || Date.now() - two > 1000) return
      e.preventDefault()
      e.stopPropagation()
    }
    const touches = ["touchstart", "touchmove"] as const
    for (const name of touches) document.addEventListener(name, fingers, { passive: true })
    document.addEventListener("click", click, true)
    return () => {
      window.visualViewport?.removeEventListener("resize", mark)
      for (const name of touches) document.removeEventListener(name, fingers)
      document.removeEventListener("click", click, true)
    }
  }, [])
  return null
}
