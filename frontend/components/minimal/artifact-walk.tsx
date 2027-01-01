"use client"

import { ArrowLeft } from "lucide-react"
import { useTranslations } from "next-intl"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Link, useRouter } from "@/i18n/navigation"
import { fetchWalkPage, readWalk, saveWalk, stepsFrom, withPage, type ArtifactWalk } from "@/lib/artifact-walk"
import type { CitableArtifact } from "@/lib/cite"
import { CiteButton } from "./cite-button"
import { useShare } from "./record"
import { zoomed } from "./zoom-reset"

/** The pictures of a place or collection page: opening one keeps the list for the artifact's page. */
export function WalkGrid({ walk, children }: { walk: ArtifactWalk; children: ReactNode }) {
  return <div className="fd-ent-grid" onClickCapture={() => saveWalk(walk)}>{children}</div>
}

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect

// The button last pressed keeps the keyboard focus on the page it opens.
let pressed: "previous" | "next" | null = null

/** Back to the list, and its previous and next artifact; on a phone the bottom bar, with Share and
    Cite, as in the panel a picture in the feed opens. Nothing when the page was not opened from a list. */
export function WalkNav({ id, artifact }: { id: string; artifact?: CitableArtifact }) {
  const t = useTranslations("record")
  const router = useRouter()
  const { share, shared } = useShare(id, artifact?.inventory_number ?? t("artifact"))
  const nav = useRef<HTMLElement>(null)
  const [walk, setWalk] = useState<ArtifactWalk | null>(null)
  useBeforePaint(() => setWalk(readWalk()), [id])
  const steps = walk && stepsFrom(walk, id)
  const missing = steps?.missing ?? null

  useEffect(() => {
    if (!walk || missing === null) return
    let gone = false
    fetchWalkPage(walk, missing).then((ids) => {
      if (gone || !ids) return
      const more = withPage(walk, missing, ids)
      if (more.items.length === walk.items.length) return
      saveWalk(more)
      setWalk(more)
    })
    return () => { gone = true }
  }, [walk, missing])

  const shown = !!steps
  useEffect(() => {
    if (!shown || !pressed) return
    nav.current?.querySelector<HTMLElement>(`[data-step="${pressed}"]`)?.focus({ preventScroll: true })
    pressed = null
  }, [shown, id])

  // As in the feed's panel: the arrow keys and a clear sideways swipe step through the list.
  const previous = steps?.previous ?? null
  const next = steps?.next ?? null
  useEffect(() => {
    const go = (to: string | null) => { if (to) router.replace(`/object/${to}`) }
    const elsewhere = (target: EventTarget | null) => target instanceof Element && !!target.closest(".fd-swipe, .fd-rec-map, .fd-cite, .fd-bar, input, textarea, select")
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || elsewhere(e.target)) return
      if (e.key === "ArrowLeft") go(previous)
      if (e.key === "ArrowRight") go(next)
    }
    let from: [number, number] | null = null
    const start = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0]
      // A swipe from the edge is the browser's own way back.
      const edge = x < 28 || x > window.innerWidth - 28
      from = e.touches.length === 1 && !edge && !zoomed() && !elsewhere(e.target) ? [x, y] : null
    }
    const end = (e: TouchEvent) => {
      if (!from) return
      const dx = e.changedTouches[0].clientX - from[0]
      const dy = e.changedTouches[0].clientY - from[1]
      from = null
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? next : previous)
    }
    window.addEventListener("keydown", key)
    document.addEventListener("touchstart", start, { passive: true })
    document.addEventListener("touchend", end, { passive: true })
    return () => {
      window.removeEventListener("keydown", key)
      document.removeEventListener("touchstart", start)
      document.removeEventListener("touchend", end)
    }
  }, [previous, next, router])

  if (!steps) return null
  const step = (name: "previous" | "next", to: string | null) => to
    ? <Link href={`/object/${to}`} replace data-step={name} onNavigate={() => { pressed = name }}>{t(name)}</Link>
    : <span aria-disabled="true">{t(name)}</span>
  return (
    <nav ref={nav} className="fd-rec-walk" aria-label={t("record")}>
      <Link href={steps.back} replace><ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />{t("back")}</Link>
      <span>{step("previous", previous)}{step("next", next)}</span>
      {artifact && <span className="fd-rec-walk-more">
        <button type="button" onClick={share} aria-live="polite">{shared || t("share")}</button>
        <CiteButton artifact={artifact} />
      </span>}
    </nav>
  )
}
