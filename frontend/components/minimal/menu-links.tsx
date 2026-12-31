"use client"

import { useTranslations } from "next-intl"
import { useState } from "react"
import { usePathname } from "@/i18n/navigation"
import { MENU, type MenuLink } from "@/lib/menu"
import { Accessibility } from "./access"
import { NavLink } from "./nav-link"

export function MenuItem({ link, onClick }: { link: MenuLink; onClick?: () => void }) {
  const t = useTranslations("nav")
  const text = link.label ?? t(link.name!)
  if (link.href.startsWith("/")) return <NavLink href={link.href} onClick={onClick}>{text}</NavLink>
  if (link.href.startsWith("mailto:")) return <a href={link.href}>{text}</a>
  return <a href={link.href} target="_blank" rel={link.me ? "me noopener noreferrer" : "noopener noreferrer"}>{text}</a>
}

// Desktop: the groups of the menu and the reader's settings, one open at a time. The group of the page you are on starts open.
export function MenuGroups() {
  const t = useTranslations("nav")
  const path = usePathname()
  const [open, setOpen] = useState(() => MENU.find((g) => g.links.some((l) => path === l.href || path.startsWith(`${l.href}/`)))?.name ?? null)
  const toggle = (name: string) => setOpen((o) => (o === name ? null : name))
  return (
    <>
    <div className="fd-menu-groups">
      {MENU.map((g) => (
        <div key={g.name}>
          <button type="button" className={open === g.name ? "fd-on" : undefined} aria-expanded={open === g.name} aria-controls={`fd-menu-${g.name}`} onClick={() => toggle(g.name)}>{t(g.name)}</button>
          <div id={`fd-menu-${g.name}`} className="fd-menu-list" hidden={open !== g.name}>
            {g.links.map((l) => <MenuItem key={l.href} link={l} />)}
          </div>
        </div>
      ))}
    </div>
    <Accessibility open={open === "access"} onToggle={() => toggle("access")} />
    </>
  )
}
