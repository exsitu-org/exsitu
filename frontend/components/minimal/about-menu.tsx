"use client"

import { ChevronDown } from "lucide-react"
import { useTranslations } from "next-intl"
import { Link, usePathname } from "@/i18n/navigation"
import { LanguageSwitch } from "./language-switch"
import { useEffect, useRef, useState } from "react"
import { Accessibility } from "./access"

const GITHUB = "https://github.com/exsitu-org/exsitu"
// Plain links only: no embeds or follow buttons, so nothing is sent before a click.
const FOLLOW = [["Bluesky", "https://bsky.app/profile/exsituorg.bsky.social"], ["Instagram", "https://www.instagram.com/exsituorg/"], ["X", "https://x.com/exsituorg"]]

// Phone: the last tab of the bottom bar. One sheet with every page, grouped by what it is for,
// and the reader's own display settings. Desktop keeps its link column.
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
        <div id="fd-about-sheet" className="fd-about-sheet" role="dialog" aria-label={t("about")}>
          <div className="fd-about-col">
            <p className="fd-about-h">{t("project")}</p>
            <Link href="/about" onClick={close}>{t("about")}</Link>
            <Link href="/methodology" onClick={close}>{t("methodology")}</Link>
            <Link href="/collections" onClick={close}>{t("collections")}</Link>
            <Link href="/updates" onClick={close}>{t("updates")}</Link>
          </div>
          <div className="fd-about-col">
            <p className="fd-about-h">{t("data")}</p>
            <Link href="/developers" onClick={close}>{t("api")}</Link>
            <a href={GITHUB} target="_blank" rel="noopener noreferrer">GitHub</a>
            <p className="fd-about-h">{t("legal")}</p>
            <Link href="/privacy" onClick={close}>{t("privacy")}</Link>
            <Link href="/imprint" onClick={close}>{t("imprint")}</Link>
          </div>
          <div className="fd-about-col">
            <p className="fd-about-h">{t("help")}</p>
            <a href="mailto:contact@exsitu.org">{t("contact")}</a>
            <Link href="/methodology#limits" onClick={close}>{t("limits")}</Link>
            <p className="fd-about-h">{t("language")}</p>
            <LanguageSwitch />
          </div>
          <div className="fd-about-col">
            <p className="fd-about-h">{t("follow")}</p>
            {FOLLOW.map(([name, url]) => <a key={name} href={url} target="_blank" rel="me noopener noreferrer">{name}</a>)}
          </div>
          <div className="fd-about-col fd-about-wide">
            <button type="button" className="fd-about-h fd-about-toggle" aria-expanded={a11y} aria-controls="fd-about-a11y" onClick={() => setA11y((v) => !v)}>{ta("title")}<ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /></button>
            {a11y && <div id="fd-about-a11y"><Accessibility sheet /></div>}
          </div>
        </div>
      )}
    </div>
  )
}
