import type { Metadata } from "next"
import { MinimalShell } from "@/components/minimal/shell"
import { Markdown, readContent } from "@/lib/markdown"
import { pageMeta } from "@/lib/page-meta"

const TITLE = "Methodology | exsitu"
const DESCRIPTION =
  "How exsitu reads origin places, finds them on the map, states precision and uncertainty, what it leaves out, and how to report a correction."

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: "/methodology" })

const ORIGINS: [string, string][] = [
  ["Staatliche Museen zu Berlin", "The place of the record's “found” event. If there is none, the place of its “made” or “painted” event. Collected, recorded and owned events are never used."],
  ["The Metropolitan Museum of Art", "The city, state, county, country, region and subregion fields."],
  ["Art Institute of Chicago", "The place of origin field."],
  ["Victoria and Albert Museum", "The primary place. Where that is a country and the record names exactly one place inside it with the same association, that place."],
  ["Rijksmuseum", "The place of production. Places the artifact depicts are not used."],
  ["Weltmuseum Wien", "“Geography” on the artifact page, the place of production. The last level is used where it names exactly one town, island, site or first- or second-level region in that country. Otherwise the country."],
  ["Swedish National Museums of World Culture", "The findspot on the record page, else the place of making, origin or use."],
  ["Musée du Louvre", "The place of discovery. If there is none, the place of creation, else the record's indexed places."],
  ["Other institutions, through Europeana", "The provider's own spatial and coverage fields. Europeana's place enrichment is used only where the provider gives none, and those records are marked."],
]

const PRECISION: [string, string][] = [
  ["country", "The centre point of a country, or of a region the source files as one. Not a site."],
  ["named_place", "A town, a city or another named place."],
  ["precise_place", "A specific site inside a place."],
  ["cultural_area", "A cultural area the source names."],
  ["archaeological_micro_location", "A named location inside an archaeological site."],
  ["none", "No usable point. The artifact stays in the index as unlocated."],
]

const MAPPING: [string, string, string][] = [
  ["Artifact", "E22 Human-Made Object", "HumanMadeObject, with the inventory number as its identifier"],
  ["Origin place", "E53 Place", "Place record, with a point and a note on its precision"],
  ["Holding institution", "E74 Group", "Group, as current owner, with a link to the institution's own page"],
  ["Movement", "E9 Move", "A Move from the origin place to the institution's place, inside a Provenance Activity"],
]

export default function MethodologyPage() {
  const slots = {
    origins: (
      <div className="scroll">
        <table className="table stack">
          <thead><tr><th>Source</th><th>Field read as origin</th></tr></thead>
          <tbody>
            {ORIGINS.map(([s, f]) => (
              <tr key={s}><td><b>{s}</b></td><td>{f}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    precision: (
      <ul className="rows">
        {PRECISION.map(([k, v]) => (
          <li key={k}><b>{k}</b><span>{v}</span></li>
        ))}
      </ul>
    ),
    "linked-art": (
      <div className="scroll">
        <table className="table stack">
          <thead><tr><th>Concept</th><th>CIDOC-CRM class</th><th>In the API</th></tr></thead>
          <tbody>
            {MAPPING.map(([a, b, c]) => (
              <tr key={a}><td><b>{a}</b></td><td data-label="CIDOC-CRM class">{b}</td><td data-label="In the API">{c}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  }
  return (
    <MinimalShell title="Methodology">
      <main className="fd-doc fd-titled">
        <Markdown source={readContent("methodology.md")} slots={slots} />
      </main>
    </MinimalShell>
  )
}
