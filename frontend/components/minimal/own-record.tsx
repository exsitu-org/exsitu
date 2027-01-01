"use client"

import { useEffect, useState, type ComponentProps } from "react"
import type { MuseumObject } from "@/types"
import { RecordBody } from "./record"
import { SwipePanel } from "./swipe-panel"

// The record on the artifact's own page. On a phone a tap on its picture opens it on the whole
// screen, as in the feed's panel; there is no list here, so it is the only picture. Back closes it.
export function OwnRecord({ object, photo, ...record }: ComponentProps<typeof RecordBody> & { object: MuseumObject; photo: string | null }) {
  const [phone, setPhone] = useState(false)
  const [full, setFull] = useState<"before" | "open" | "closed">("before")
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 899px)")
    const on = () => setPhone(mq.matches)
    on()
    mq.addEventListener("change", on)
    return () => mq.removeEventListener("change", on)
  }, [])
  useEffect(() => {
    if (full !== "open") return
    const back = () => setFull("closed")
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [full])
  const open = () => {
    window.history.pushState(window.history.state, "", window.location.href)
    setFull("open")
  }
  return (
    <>
      <RecordBody {...record} onPicture={phone && photo ? open : undefined} />
      {phone && full === "open" && <SwipePanel items={[{ object, photo }]} id={object.id} mapOpen={false} onShow={() => {}} onNearEnd={() => {}} onClose={() => window.history.back()} onNavigate={() => {}} />}
      {/* Gives Safari's bars the page's colour back after the black of the whole screen. */}
      {phone && full === "closed" && <i className="fd-edge" aria-hidden="true" />}
    </>
  )
}
