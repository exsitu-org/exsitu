"use client"

import { Link, usePathname } from "@/i18n/navigation"

// A page link that says when it is the page you are on.
export function NavLink({ href, onClick, children }: { href: string; onClick?: () => void; children: React.ReactNode }) {
  const path = usePathname()
  const here = path === href || path.startsWith(href + "/")
  return <Link href={href} onClick={onClick} aria-current={here ? "page" : undefined} className={here ? "fd-on" : undefined}>{children}</Link>
}
