import type { Metadata } from "next"
import Link from "next/link"
import { MinimalShell } from "@/components/minimal/shell"
import { pageMeta } from "@/lib/page-meta"
import { SITE_URL } from "@/lib/site"

const TITLE = "API | exsitu"
const DESCRIPTION =
  "Read-only REST endpoints, an MCP server, Linked Art JSON-LD for artifacts and Linked Places GeoJSON for places and collections."

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: "/developers" })

const GITHUB = "https://github.com/exsitu-org/exsitu"
const API = `${SITE_URL}/api`

function Example({ path }: { path: string }) {
  return (
    <pre>
      <a href={`${API}${path}`} rel="noopener noreferrer">{`GET ${API}${path}`}</a>
    </pre>
  )
}

export default function DevelopersPage() {
  return (
    <MinimalShell title="API">
      <div className="fd-doc fd-titled">
        <main>

          <section className="hero">
          <h1>API</h1>
          <p>
            The index is open to read. Everything below is read-only and needs no key. The REST endpoints are plain GET requests that return JSON.
          </p>
          <p>
            The base URL is <b>{API}</b>. The older address exsitu.app answers in the same way. Filter values are exact strings as stored, for example <b>country=Egypt</b>. Dates are whole years, negative for BCE.
          </p>
          <p>
            Full parameter lists are in the <a href={`${GITHUB}/blob/main/docs/API.md`} rel="noopener noreferrer">API reference</a> on GitHub.
          </p>

          </section>

          <section id="rest">
            <h2>REST</h2>

            <p><b>Arcs on the map.</b> Origin places and the institutions that hold their artifacts. Parameters: zoom, a bounding box, country, institution, city and date filters.</p>
            <Example path="/museum-objects/geospatial?zoom=4&country=Egypt&institution=Antikensammlung" />

            <p><b>Artifacts by country or institution.</b> A paged list. One of country or institution is required.</p>
            <Example path="/museum-objects/by-country?country=Egypt&pageSize=20" />

            <p><b>Search.</b> By inventory number, or by words in the place and institution fields. Titles are not searched. Artifacts without a located origin are included.</p>
            <Example path="/museum-objects/search?q=Assur&limit=10" />

            <p><b>Totals and quality.</b> Counts for the whole index and for each institution, with the share of artifacts that have a located origin.</p>
            <Example path="/museum-objects/resolver-stats" />
          </section>

          <section id="mcp">
            <h2>MCP server</h2>
            <p>
              A read-only Model Context Protocol server, for AI clients such as Claude. It answers questions about the index and links each answer to its page on exsitu.
            </p>
            <pre>{`${API}/proxy/mcp`}</pre>
            <ul className="rows">
              <li><b>get_overview</b><span>Totals and the list of institutions.</span></li>
              <li><b>count_objects</b><span>Counts artifacts for a place, an institution and a date range.</span></li>
              <li><b>get_origins</b><span>Origin places and the institutions that hold their artifacts.</span></li>
              <li><b>get_time_distribution</b><span>How the artifacts of a place or an institution spread over time.</span></li>
              <li><b>find_places</b><span>Finds places by name.</span></li>
              <li><b>search_objects</b><span>Finds artifacts by inventory number or place words.</span></li>
              <li><b>get_object</b><span>One artifact, with its source link.</span></li>
            </ul>
            <p style={{ marginTop: 10 }}>The tools only read. They check their input and never accept URLs.</p>
          </section>

          <section id="linked-data">
            <h2>Linked data</h2>
            <p>
              Each response has one representation per address. There is no content negotiation and no .json suffix. Answers are cached for five minutes. Identifiers are built from one base address: artifacts at <b>{SITE_URL}/object/&#123;id&#125;</b>, collections at <b>{SITE_URL}/collection/&#123;slug&#125;</b> and places at <b>{SITE_URL}/place/&#123;country&#125;</b>. The artifact number is exsitu&rsquo;s own and changes when the database is rebuilt, so cite the inventory number and the institution as well.
            </p>

            <p><b>Linked Art, one record per artifact.</b> JSON-LD with the inventory number, the holding institution, its place and a link to the institution&rsquo;s own page. It holds nothing else: no artifact type, makers, donors, dates or Wikidata identifiers. Mapping to CIDOC-CRM is on the <Link href="/methodology#linked-art">methodology page</Link>.</p>
            <Example path="/linked-data/objects/55828" />

            <p><b>Movement.</b> The link from the origin place to the holding institution, as a Linked Art Provenance Activity with one Move per named origin. It names those two places only, with no date, route or reason. The artifact record points to it in a Link header. The origin place and the institution&rsquo;s place are served as Linked Art Place records at <b>/linked-data/place-records</b> and <b>/linked-data/institution-places</b>.</p>
            <Example path="/linked-data/movements/55828" />

            <p id="linked-places"><b>Linked Places GeoJSON, one place.</b> A feature collection in the Linked Places format: the place first, then the institutions that hold artifacts from it, largest first. Parameters: country, site, page and pageSize.</p>
            <Example path="/linked-data/places?country=Iraq&site=Al-Shirqat" />

            <p><b>Linked Places GeoJSON, one institution.</b> The institution first, then its origin places, largest first.</p>
            <Example path="/linked-data/collections?institution=Vorderasiatisches%20Museum" />
          </section>

          <section className="end" id="use">
            <h2>Use and licence</h2>
            <p>
              The MCP endpoint allows 300 requests per minute from one address and 1,200 per minute in total. For the REST endpoints we have not set a published limit. Please cache what you fetch, and do not walk the whole index one artifact at a time. If you need all of it, <a href="mailto:contact@exsitu.org">write to us</a>.
            </p>
            <p>
              The code is released under the GNU Affero General Public License v3.0. Records and images keep the licences of the institutions that publish them, listed on the <Link href="/collections">Collections</Link> page. We have not yet chosen a licence for the places, points and precision labels that exsitu adds. Until then, credit exsitu and the holding institution wherever you show a record.
            </p>
          </section>

        </main>
      </div>
    </MinimalShell>
  )
}
