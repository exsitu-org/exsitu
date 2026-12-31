// The site's links, in the same groups and order on every screen: the phone's About sheet shows
// them all, the desktop column opens one group at a time. Names are nav.* messages; `label` is a
// proper name. The accounts are plain links, no embeds, so nothing is sent before a click.
export type MenuLink = { href: string; name?: string; label?: string; me?: boolean }

export const MENU: { name: string; links: MenuLink[] }[] = [
  { name: "explore", links: [
    { href: "/places", name: "places" },
    { href: "/collections", name: "collections" },
  ] },
  { name: "about", links: [
    { href: "/about", name: "aboutExsitu" },
    { href: "/methodology", name: "methodology" },
    { href: "/privacy", name: "privacy" },
    { href: "/imprint", name: "imprint" },
  ] },
  { name: "developers", links: [
    { href: "/developers", name: "apiDocs" },
    { href: "https://github.com/exsitu-org/exsitu", name: "openSource" },
  ] },
  { name: "getInTouch", links: [
    { href: "mailto:contact@exsitu.org", name: "emailUs" },
    { href: "https://bsky.app/profile/exsituorg.bsky.social", label: "Bluesky", me: true },
    { href: "https://www.instagram.com/exsituorg/", label: "Instagram", me: true },
    { href: "https://x.com/exsituorg", label: "X", me: true },
  ] },
]
