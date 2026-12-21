"use client"

import { useTranslations } from "next-intl"
import { useState } from "react"
import { createPortal } from "react-dom"
import { accessedOn, citationBibtex, citationCslJson, citationText, placeCitationBibtex, placeCitationText, type CitablePlace, type CitableArtifact } from "@/lib/cite"
import { SITE_URL } from "@/lib/site"

// "Cite": the artifact's permanent address and ready citations, each copied with one press.
export function CiteButton({ artifact }: { artifact: CitableArtifact }) {
  const t = useTranslations("cite")
  const [host, setHost] = useState<Element | null>(null)
  const [copied, setCopied] = useState("")
  const close = () => { setHost(null); setCopied("") }
  const copy = async (name: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(name) } catch { /* no clipboard: the text can be selected */ }
  }
  // Outside the bar or the row the button sits in, so their button styles don't reach the box.
  const open = (e: React.MouseEvent) => setHost(e.currentTarget.closest(".fd"))

  let box = null
  if (host) {
    const accessed = accessedOn()
    const json = JSON.stringify([citationCslJson(artifact, accessed)], null, 2)
    const entries: [string, string][] = [
      [t("permalink"), `${SITE_URL}/object/${artifact.id}`],
      [t("text"), citationText(artifact, accessed)],
      ["BibTeX", citationBibtex(artifact, accessed)],
    ]
    box = createPortal(
      <dialog className="fd-cite" aria-label={t("title")} tabIndex={-1} ref={(d) => { if (d && !d.open) { d.showModal(); d.focus() } }} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
        <div>
          <p><span>{t("title")}</span><button type="button" onClick={close}>{t("close")}</button></p>
          {entries.map(([name, text]) => (
            <section key={name}>
              <h3>{name}<button type="button" onClick={() => copy(name, text)} aria-live="polite">{copied === name ? t("copied") : t("copy")}</button></h3>
              <pre>{text}</pre>
            </section>
          ))}
          <section>
            <h3>CSL JSON<a href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`} download={`exsitu-${artifact.id}.json`}>{t("download")}</a></h3>
          </section>
        </div>
      </dialog>,
      host,
    )
  }
  return (
    <>
      <button type="button" className="fd-info-share" onClick={open}>{t("title")}</button>
      {box}
    </>
  )
}

// "Cite" in Share: the place (or museum) on screen as one citation, its address and counts;
// each artifact's own record is in the CSV or Markdown export next to it.
export function PlaceCiteButton({ place }: { place: CitablePlace }) {
  const t = useTranslations("cite")
  const [host, setHost] = useState<Element | null>(null)
  const [copied, setCopied] = useState("")
  const close = () => { setHost(null); setCopied("") }
  const copy = async (name: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(name) } catch { /* no clipboard: the text can be selected */ }
  }
  let box = null
  if (host) {
    const accessed = accessedOn()
    const entries: [string, string][] = [
      [t("permalink"), place.url],
      [t("text"), placeCitationText(place, accessed)],
      ["BibTeX", placeCitationBibtex(place, accessed)],
    ]
    box = createPortal(
      <dialog className="fd-cite" aria-label={t("title")} tabIndex={-1} ref={(d) => { if (d && !d.open) { d.showModal(); d.focus() } }} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
        <div>
          <p><span>{t("title")}</span><button type="button" onClick={close}>{t("close")}</button></p>
          {entries.map(([name, text]) => (
            <section key={name}>
              <h3>{name}<button type="button" onClick={() => copy(name, text)} aria-live="polite">{copied === name ? t("copied") : t("copy")}</button></h3>
              <pre>{text}</pre>
            </section>
          ))}
        </div>
      </dialog>,
      host,
    )
  }
  return (
    <>
      <button type="button" className="fd-share-cite" onClick={(e) => setHost(e.currentTarget.closest(".fd"))}>{t("title")}</button>
      {box}
    </>
  )
}
