"use client"

import { useTranslations } from "next-intl"
import { useEffect, useRef, useState } from "react"
import { track } from "@/lib/analytics"

// Accessibility: the reader's own size, line height, letter spacing and typeface, kept in
// this browser. Plain text controls in the same minimal look; nothing leaves the device.
type Prefs = { size: number; lh: number; ls: number; font: "sans" | "serif"; theme: "system" | "light" | "dark" }
const DEFAULTS: Prefs = { size: 1, lh: 0, ls: 0, font: "sans", theme: "system" }
// "System" follows the device; Light and Dark are the reader's own choice.
const isDark = (t: Prefs["theme"]) => t === "dark" || (t === "system" && typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches)
const KEY = "exsitu-access"
const SIZES = [0.9, 1, 1.15, 1.3, 1.5]
const LINES = [0, 1.9, 2.2, 2.5] // 0 = the page's own
const SPACES = [0, 0.04, 0.08, 0.12] // em; 0 = the page's own

function apply(p: Prefs) {
  const el = document.querySelector<HTMLElement>(".fd")
  if (!el) return
  ;(el.style as CSSStyleDeclaration & { zoom: string }).zoom = p.size === 1 ? "" : String(p.size)
  el.style.setProperty("--fd-a-size", String(p.size)) // the phone tab bar shrinks its type back to fit
  const set = (attr: string, v: string | null) => (v === null ? el.removeAttribute(attr) : el.setAttribute(attr, v))
  set("data-a-big", p.size > 1 ? "1" : null)
  set("data-a-lh", p.lh ? "1" : null)
  set("data-a-ls", p.ls ? "1" : null)
  set("data-a-font", p.font === "serif" ? "serif" : null)
  set("data-a-theme", isDark(p.theme) ? "dark" : null)
  document.documentElement.style.background = isDark(p.theme) ? "#0b0b0b" : ""
  // The reader's own choice on <html>, read again before paint by the script in app/layout.tsx.
  if (p.theme === "system") document.documentElement.removeAttribute("data-fd-theme")
  else document.documentElement.setAttribute("data-fd-theme", p.theme)
  el.style.setProperty("--a-lh", p.lh ? String(p.lh) : "")
  el.style.setProperty("--a-ls", p.ls ? `${p.ls}em` : "")
}

export function Accessibility({ sheet = false }: { sheet?: boolean } = {}) {
  const t = useTranslations("access")
  const [open, setOpen] = useState(false)
  const [p, setP] = useState<Prefs>(DEFAULTS)
  const ref = useRef<HTMLDivElement>(null)
  // The phone's bottom bar wraps when the type is enlarged; the map panel sits above it.
  useEffect(() => {
    const bar = ref.current?.closest<HTMLElement>(".fd-bar")
    const fd = document.querySelector<HTMLElement>(".fd")
    if (!bar || !fd || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => fd.style.setProperty("--fd-bar-h", `${bar.offsetHeight}px`))
    ro.observe(bar)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Prefs | null
      const start = { ...DEFAULTS, ...(saved ?? {}) }
      setP(start)
      apply(start)
    } catch {}
  }, [])
  // On "System" the page follows the device when it switches between light and dark.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const on = () => { if (p.theme === "system") apply(p) }
    mq.addEventListener("change", on)
    return () => mq.removeEventListener("change", on)
  }, [p])
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    window.addEventListener("keydown", key)
    window.addEventListener("mousedown", away)
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("mousedown", away) }
  }, [open])

  const change = (next: Prefs) => {
    for (const k of Object.keys(next) as (keyof Prefs)[]) if (next[k] !== p[k]) track("access_change", { setting: k, value: String(next[k]) })
    setP(next)
    apply(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch {}
  }
  const step = (list: number[], cur: number, dir: 1 | -1) => list[Math.min(list.length - 1, Math.max(0, list.indexOf(cur) + dir))]
  const row = (label: string, list: number[], key: "size" | "lh" | "ls") => (
    <div className="fd-a-row">
      <span>{label}</span>
      <span>
        <button type="button" className="fd-sign" aria-label={t("less", { label })} disabled={list.indexOf(p[key]) <= 0} onClick={() => change({ ...p, [key]: step(list, p[key], -1) })}>−</button>
        <button type="button" className="fd-sign" aria-label={t("more", { label })} disabled={list.indexOf(p[key]) >= list.length - 1} onClick={() => change({ ...p, [key]: step(list, p[key], 1) })}>+</button>
      </span>
    </div>
  )

  const controls = (
    <>
          {row(t("size"), SIZES, "size")}
          {row(t("lineHeight"), LINES, "lh")}
          {row(t("letterSpacing"), SPACES, "ls")}
          <div className="fd-a-row">
            <span>{t("mode")}</span>
            <span>
              <button type="button" className={p.theme === "system" ? "on" : undefined} aria-pressed={p.theme === "system"} onClick={() => change({ ...p, theme: "system" })}>{t("system")}</button>
              <button type="button" className={p.theme === "light" ? "on" : undefined} aria-pressed={p.theme === "light"} onClick={() => change({ ...p, theme: "light" })}>{t("light")}</button>
              <button type="button" className={p.theme === "dark" ? "on" : undefined} aria-pressed={p.theme === "dark"} onClick={() => change({ ...p, theme: "dark" })}>{t("dark")}</button>
            </span>
          </div>
          <div className="fd-a-row">
            <span>{t("typeface")}</span>
            <span>
              <button type="button" className={p.font === "sans" ? "on" : undefined} aria-pressed={p.font === "sans"} onClick={() => change({ ...p, font: "sans" })}>{t("sans")}</button>
              <button type="button" className={p.font === "serif" ? "on" : undefined} aria-pressed={p.font === "serif"} onClick={() => change({ ...p, font: "serif" })}>{t("serif")}</button>
            </span>
          </div>
          <div className="fd-a-row"><span /><button type="button" onClick={() => change(DEFAULTS)}>{t("reset")}</button></div>
    </>
  )

  if (sheet) return <div className="fd-a-inline">{controls}</div>

  return (
    <div ref={ref} className="fd-access">
      <button type="button" className={open ? "fd-link fd-on" : "fd-link"} aria-expanded={open} aria-label={t("title")} onClick={() => setOpen((o) => !o)}>
        <span className="fd-long">{t("title")}</span><span className="fd-short">Aa</span>
      </button>
      {open && (
        <div className="fd-a-panel" role="dialog" aria-label={t("title")}>
          {controls}
        </div>
      )}
    </div>
  )
}
