"use client"

import { ChevronDown } from "lucide-react"
import { useTranslations } from "next-intl"
import { usePathname } from "@/i18n/navigation"
import { LanguageSwitch } from "./language-switch"
import { useEffect, useRef, useState } from "react"
import { MENU } from "@/lib/menu"
import { MenuItem } from "./menu-links"
import { Accessibility } from "./access"

// Phone: the last tab of the bottom bar. One sheet with every page, grouped by what it is for,
// and the reader's own display settings. Desktop has the same groups in its link column.
export function AboutMenu() {
  const t = useTranslations("nav")
  const ta = useTranslations("access")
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
      <button type="button" className={open ? "fd-on" : undefined} aria-expanded={open} aria-controls="fd-about-sheet" onClick={() => setOpen((o) => !o)}>{t("about")}</button>
      {open && (
        <div id="fd-about-sheet" className={a11y ? "fd-about-sheet fd-about-a11y" : "fd-about-sheet"} role="dialog" aria-label={t("about")}>
          {MENU.map((g) => (
            <div key={g.name} className="fd-about-col">
              <p className="fd-about-h">{t(g.name)}</p>
              {g.links.map((l) => <MenuItem key={l.href} link={l} onClick={close} />)}
              {g.name === "explore" && <><p className="fd-about-h">{t("language")}</p><LanguageSwitch /></>}
            </div>
          ))}
          <div className="fd-about-col fd-about-wide">
            <button type="button" className="fd-about-h fd-about-toggle" aria-expanded={a11y} aria-controls="fd-about-a11y" onClick={() => setA11y((v) => !v)}>{ta("title")}<ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /></button>
            {a11y && <div id="fd-about-a11y"><Accessibility sheet /></div>}
          </div>
        </div>
      )}
    </div>
  )
}
