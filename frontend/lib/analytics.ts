// Cookie-free analytics (self-hosted Umami, see docs/ANALYTICS.md).
// track() is a no-op when the Umami script isn't configured or is blocked,
// so call sites never need to check for it.

export type AnalyticsEvent =
  // The home feed (components/minimal): what is shown, and what visitors do there.
  | "feed_view"
  | "search_pick"
  | "map_open"
  | "export"
  | "outbound_source_click"
  | "access_change"
  | "language_change"

type EventData = Record<string, string | number | boolean | null | undefined>

declare global {
  interface Window {
    umami?: { track: (event: string, data?: Record<string, string | number | boolean>) => void }
  }
}

// Umami caps string values at 500 characters; keep payloads small and never send free-form user input whole.
const MAX_VALUE = 100

export function track(event: AnalyticsEvent, data?: EventData): void {
  if (typeof window === "undefined" || !window.umami?.track) return
  const clean: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v === null || v === undefined || v === "") continue
    clean[k] = typeof v === "string" ? v.slice(0, MAX_VALUE) : v
  }
  try {
    window.umami.track(event, clean)
  } catch {
    // Analytics must never break the page.
  }
}

/**
 * `?notrack` stops counting this browser (`?notrack=0` counts it again), so the
 * site's own maintainers stay out of the numbers. The flag is the one Umami's
 * tracker reads before every send; it is kept per origin in localStorage.
 */
export function applyNoTrack(search: string): void {
  const value = new URLSearchParams(search).get("notrack")
  if (value === null) return
  try {
    if (value === "0") window.localStorage.removeItem("umami.disabled")
    else window.localStorage.setItem("umami.disabled", "1")
  } catch {
    // Storage can be blocked; the page works without the flag.
  }
}

/** Hostname of an outbound link (the institution's site), without the path. */
export function linkHost(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}
