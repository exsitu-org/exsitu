"use client"

import { Link, usePathname } from "@/i18n/navigation"

// A page link that says when it is the page you are on.
export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname()
  const here = path === href || path.startsWith(href + "/")
  return <Link href={href} aria-current={here ? "page" : undefined} className={here ? "fd-on" : undefined}>{children}</Link>
}
