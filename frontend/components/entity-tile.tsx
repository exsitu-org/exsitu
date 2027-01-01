"use client"

import { useEffect, useRef, useState } from "react"
import { Link } from "@/i18n/navigation"
import { inkFor, stripFor } from "@/components/minimal/palette"

// One artifact on a place or collection page. Its colour with the inventory number stands there
// until the picture has arrived, and stays when there is none or it does not load.
export function EntityTile({ id, label, src }: { id: string | number; label: string; src: string | null }) {
  const img = useRef<HTMLImageElement>(null)
  const [state, setState] = useState<"waiting" | "loaded" | "failed">(src ? "waiting" : "failed")
  useEffect(() => {
    const el = img.current
    // Loaded or failed before the page was live.
    if (el?.complete) setState(el.naturalWidth > 0 ? "loaded" : "failed")
  }, [])
  const background = stripFor(label)
  const loaded = state === "loaded"
  return (
    <Link id={`artifact-${id}`} href={`/object/${id}`} aria-label={label} prefetch={false} className={loaded ? undefined : "fd-ent-noimg"} style={loaded ? undefined : { background, color: inkFor(background) }}>
      {!loaded && <span>{label}</span>}
      {src && state !== "failed" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} src={src} alt={label} loading="lazy" decoding="async" style={loaded ? undefined : { opacity: 0 }} onLoad={() => setState("loaded")} onError={() => setState("failed")} />
      )}
    </Link>
  )
}
