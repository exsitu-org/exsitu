import fs from "node:fs"
import path from "node:path"
import { Link } from "@/i18n/navigation"
import type { ReactNode } from "react"

// A small Markdown renderer for the plain pages (/about, /methodology), so their text lives in
// frontend/content/*.md and can be edited without touching code.
//   # Title                 the page title (first section)
//   ## Heading {#id}        a new section, with an optional anchor
//   paragraph               text; **bold** and [label](url) work inside it
//   - item                  a list; each line starts with "- "
//   > note                  a smaller side note
//   {{name}}                a block the page supplies (a table, the buttons)
// Use real typographic characters (’ “ ”), not HTML entities.

// A translation sits beside the English text as name.<locale>.md; without one the English shows.
export function readContent(name: string, locale = "en"): string {
  const dir = path.join(process.cwd(), "content")
  const translated = path.join(dir, name.replace(/\.md$/, `.${locale}.md`))
  return fs.readFileSync(locale !== "en" && fs.existsSync(translated) ? translated : path.join(dir, name), "utf8")
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)/g
  let last = 0
  let n = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}-${n++}`
    if (m[1] !== undefined) out.push(<b key={k}>{m[1]}</b>)
    else if (m[3].startsWith("/") || m[3].startsWith("#")) out.push(<Link key={k} href={m[3]}>{m[2]}</Link>)
    else out.push(<a key={k} href={m[3]} rel="noopener noreferrer">{m[2]}</a>)
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Block =
  | { kind: "h1"; text: string }
  | { kind: "p"; text: string }
  | { kind: "note"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "slot"; name: string }
type Section = { id?: string; heading?: string; blocks: Block[] }

function parse(source: string): Section[] {
  const sections: Section[] = [{ blocks: [] }]
  for (const raw of source.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const chunk = raw.trim()
    if (!chunk) continue
    const cur = sections[sections.length - 1]
    if (chunk.startsWith("## ")) {
      const m = /^## (.*?)(?:\s*\{#([\w-]+)\})?$/.exec(chunk.split("\n")[0])!
      sections.push({ heading: m[1], id: m[2], blocks: [] })
    } else if (chunk.startsWith("# ")) cur.blocks.push({ kind: "h1", text: chunk.slice(2) })
    else if (/^\{\{[\w-]+\}\}$/.test(chunk)) cur.blocks.push({ kind: "slot", name: chunk.slice(2, -2) })
    else if (chunk.split("\n").every((l) => l.startsWith("- "))) cur.blocks.push({ kind: "list", items: chunk.split("\n").map((l) => l.slice(2)) })
    else if (chunk.startsWith("> ")) cur.blocks.push({ kind: "note", text: chunk.replace(/^> ?/gm, "").replace(/\n/g, " ") })
    else cur.blocks.push({ kind: "p", text: chunk.replace(/\n/g, " ") })
  }
  return sections
}

export function Markdown({ source, slots = {} }: { source: string; slots?: Record<string, ReactNode> }) {
  const sections = parse(source)
  return (
    <>
      {sections.map((s, si) => {
        const cls = [si === 0 ? "hero" : "", si === sections.length - 1 && si > 0 ? "end" : ""].filter(Boolean).join(" ") || undefined
        return (
          <section key={si} className={cls}>
            {s.heading && <h2 id={s.id}>{s.heading}</h2>}
            {s.blocks.map((b, bi) => {
              const key = `${si}-${bi}`
              if (b.kind === "h1") return <h1 key={key}>{b.text}</h1>
              if (b.kind === "p") return <p key={key}>{inline(b.text, key)}</p>
              if (b.kind === "note") return <p key={key} className="side">{inline(b.text, key)}</p>
              if (b.kind === "slot") return <div key={key}>{slots[b.name] ?? null}</div>
              return (
                <ul key={key} className="rows plain">
                  {b.items.map((it, ii) => (
                    <li key={ii}><span>{inline(it, `${key}-${ii}`)}</span></li>
                  ))}
                </ul>
              )
            })}
          </section>
        )
      })}
    </>
  )
}
