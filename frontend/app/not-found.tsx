import Link from "next/link"
import { MinimalShell } from "@/components/minimal/shell"

export const metadata = { title: "Page not found — exsitu", robots: { index: false } }

export default function NotFound() {
  return (
    <MinimalShell>
      <main className="fd-doc">
        <p>Page not found.</p>
        <p>
          <Link href="/" className="fd-lk">Home</Link>
        </p>
      </main>
    </MinimalShell>
  )
}
