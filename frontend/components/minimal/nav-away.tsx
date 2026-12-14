"use client"

import { useEffect } from "react"

// Scrolling down, the breadcrumb (and on a phone the bottom menu) steps away; scrolling up brings
// it back. The same on every page.
export function NavAway() {
  useEffect(() => {
    let last = window.scrollY
    const root = () => document.querySelector(".fd")
    const onScroll = () => {
      const y = window.scrollY
      const el = root()
      if (!el) return
      if (y < 60) el.classList.remove("fd-nav-away")
      else if (y > last + 6) el.classList.add("fd-nav-away")
      else if (y < last - 6) el.classList.remove("fd-nav-away")
      last = y
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => { window.removeEventListener("scroll", onScroll); root()?.classList.remove("fd-nav-away") }
  }, [])
  return null
}
