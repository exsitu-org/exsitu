"use client"

import { ChevronDown } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Accessibility } from "./access"

const GITHUB = "https://github.com/exsitu-org/exsitu"

// Phone: the last tab of the bottom bar. One sheet with every page, grouped by what it is for,
// and the reader's own display settings. Desktop keeps its link column.
export function AboutMenu() {
  const [open, setOpen] = useState(false)
  const [a11y, setA11y] = useState(false)
  const path = usePathname()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => setOpen(false), [path])
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    const away = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    window.addEventListener("keydown", key)
    window.addEventListener("pointerdown", away)
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", away) }
  }, [open])

  useEffect(() => { if (!open) setA11y(false) }, [open])
  const close = () => setOpen(false)

  return (
    <div ref={ref} className="fd-about">
      <button type="button" className={open ? "fd-on" : undefined} aria-expanded={open} aria-controls="fd-about-sheet" onClick={() => setOpen((o) => !o)}>About</button>
      {open && (
        <div id="fd-about-sheet" className="fd-about-sheet" role="dialog" aria-label="About">
          <div className="fd-about-col">
            <p className="fd-about-h">Project</p>
            <Link href="/about" onClick={close}>About</Link>
            <Link href="/methodology" onClick={close}>Methodology</Link>
            <Link href="/collections" onClick={close}>Collections</Link>
          </div>
          <div className="fd-about-col">
            <p className="fd-about-h">Data</p>
            <Link href="/developers" onClick={close}>API</Link>
            <a href={GITHUB} target="_blank" rel="noopener noreferrer">GitHub</a>
          </div>
          <div className="fd-about-col">
            <p className="fd-about-h">Help</p>
            <a href="mailto:contact@exsitu.org">Contact</a>
            <Link href="/methodology#limits" onClick={close}>Limits of the data</Link>
          </div>
          <div className="fd-about-col fd-about-wide">
            <button type="button" className="fd-about-h fd-about-toggle" aria-expanded={a11y} aria-controls="fd-about-a11y" onClick={() => setA11y((v) => !v)}>Accessibility<ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /></button>
            {a11y && <div id="fd-about-a11y"><Accessibility sheet /></div>}
          </div>
        </div>
      )}
    </div>
  )
}
