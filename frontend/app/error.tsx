"use client"

import Link from "next/link"
import { MinimalShell } from "@/components/minimal/shell"

export default function Error({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <MinimalShell>
      <main className="fd-doc">
        <p>Something went wrong — try refreshing.</p>
        <p>
          <button type="button" className="fd-lk" onClick={() => reset()}>Refresh</button>
          {" "}
          <Link href="/" className="fd-lk">Home</Link>
        </p>
      </main>
    </MinimalShell>
  )
}
