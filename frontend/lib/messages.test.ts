import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import de from "../messages/de.json"
import en from "../messages/en.json"
import fr from "../messages/fr.json"
import tr from "../messages/tr.json"

type Messages = { [key: string]: string | Messages }
const flat = (node: Messages, prefix = ""): [string, string][] =>
  Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? [[prefix + key, value] as [string, string]] : flat(value, `${prefix}${key}.`)))
// The names a text expects to be filled in: {n}, {place}, {count, plural, …}.
const names = (text: string) => [...new Set([...text.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]))].sort().join(" ")

describe("translations", () => {
  const source = new Map(flat(en as Messages))
  for (const [locale, messages] of Object.entries({ de, fr, tr })) {
    const translated = new Map(flat(messages as Messages))
    it(`${locale} has the same texts as English`, () => {
      expect([...translated.keys()].sort()).toEqual([...source.keys()].sort())
    })
    it(`${locale} keeps every placeholder`, () => {
      for (const [key, value] of translated) expect(`${key}: ${names(value)}`).toBe(`${key}: ${names(source.get(key) ?? "")}`)
    })
  }
})

describe("localised editorial content", () => {
  const files = ["about", "methodology", "privacy", "imprint"]
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8")
  const tokens = (body: string) => body.match(/\{\{[^}]+\}\}|\{#[^}]+\}|\]\([^)]*\)/g) ?? []
  for (const page of files) {
    for (const locale of ["de", "fr", "tr"]) {
      it(`${page}.${locale} preserves slots, anchors and links`, () => {
        expect(tokens(read(`../content/${page}.${locale}.md`))).toEqual(tokens(read(`../content/${page}.md`)))
      })
    }
  }
  it("tracks the reviewed English source", () => {
    const source = ["../messages/en.json", ...files.map((page) => `../content/${page}.md`)]
    const digest = Object.fromEntries(source.map((file) => [
      file, createHash("sha256").update(read(file).replace(/\r\n/g, "\n")).digest("hex"),
    ]))
    expect(digest).toMatchSnapshot()
  })
})
