import { useLocale, useTranslations } from "next-intl"
import { getPathname, Link } from "@/i18n/navigation"
import { LanguageSwitch } from "./language-switch"
import type { ReactNode } from "react"
import { LogoLower } from "./logo"
import { STRIP } from "./palette"
import { MenuGroups } from "./menu-links"
import { AboutMenu } from "./about-menu"
import { TrackOutbound } from "./track-outbound"
import { NavAway } from "./nav-away"
import { ZoomReset } from "./zoom-reset"
import "./minimal.css"


// The colour bar along the left edge (taken from the reference strip).
const COLOURS = STRIP

// The one frame of every minimal page: the logo centred, small grey links in the
// margins, a fixed link column bottom left. Classes are fd- prefixed on purpose.
export function MinimalShell({ left, right, children, split, full, count, dock, bar, title }: { title?: string; bar?: number[]; dock?: ReactNode; left?: ReactNode; right?: ReactNode; children: ReactNode; split?: boolean; full?: boolean; count?: string }) {
  const t = useTranslations("nav")
  const home = getPathname({ href: "/", locale: useLocale() })
  return (
    <div className={`fd${split ? " fd-split" : ""}${full ? " fd-full" : ""}`}>
      {/* Keyboard: the feed scrolls on without end, so the menu is one key away. */}
      <a href="#fd-menu" className="fd-skip">{t("skip")}</a>
      <TrackOutbound />
      <NavAway />
      <ZoomReset />
      <div className="fd-top">
        <header>
          {/* The logo shows everything: a mix of all countries. */}
          <a href={home} className="fd-logo" aria-label="exsitu"><LogoLower /></a>
          {dock && <div className="fd-dock">{dock}</div>}
          {/* Text pages: the page name sits under the logo, where the feed has its breadcrumb. */}
          {title && <div className="fd-dock"><div className="fd-scope"><span aria-current="page">{title}</span></div></div>}
        </header>
      </div>
      <div className="fd-colours" aria-hidden="true">{/* A fixed strip: equal slices of the colour scale, the same on every page. */COLOURS.map((c) => <i key={c} style={{ background: c, flexGrow: 1 }} />)}</div>
      {children}
      <div className="fd-bar" id="fd-menu" tabIndex={-1}>
      {count && <p className="fd-foot"><span>{count}</span></p>}
      <nav className="fd-side" aria-label={t("search")}>
        {left ?? <Link href="/?search=1">{t("search")}</Link>}
      </nav>
      <div className="fd-view">{right ?? <><Link href="/?map=1">{t("map")}</Link><Link href="/">{t("feed")}</Link></>}</div>
      <nav className="fd-links" aria-label={t("pages")}>
        <LanguageSwitch />
        <MenuGroups />
      </nav>
      <AboutMenu />
      </div>
    </div>
  )
}
