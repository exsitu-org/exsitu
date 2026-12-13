import type { Metadata } from "next"
import Link from "next/link"
import { MinimalShell } from "@/components/minimal/shell"
import { pageMeta } from "@/lib/page-meta"

export const revalidate = 3600

const TITLE = "Collections | Ex Situ"
const DESCRIPTION =
  "The institutions indexed by Ex Situ, how each data set was obtained, and the licence terms that apply. Counts come from the live index."

export const metadata: Metadata = pageMeta({ title: TITLE, description: DESCRIPTION, path: "/collections" })

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:1337/api").replace("localhost", "127.0.0.1")

type Inst = { name: string; place: string | null; totalObjects: number; geocodedCount: number }

async function loadInstitutions(): Promise<{ totals: { total: number; located: number }; institutions: Inst[] } | null> {
  try {
    const res = await fetch(`${API_BASE}/museum-objects/resolver-stats`, { next: { revalidate: 3600 } })
    if (!res.ok) return null
    const d = await res.json()
    return {
      totals: { total: d.totals.totalObjects, located: d.totals.totalGeocoded },
      institutions: d.institutions as Inst[],
    }
  } catch {
    return null
  }
}

// What we know about the collections read directly from the institution (not through an aggregator).
// Licence: what the institution states for what it publishes. Check the source link of a record.
const DIRECT: Record<string, { licence: string }> = {
  "Ethnologisches Museum": { licence: "Images CC BY-NC-SA" },
  "Rijksmuseum": { licence: "Open data" },
  "Weltmuseum Wien": { licence: "Images CC BY-NC-SA 4.0, © KHM" },
  "Art Institute of Chicago": { licence: "CC0 where marked public domain" },
  "The Metropolitan Museum of Art": { licence: "CC0" },
  "Victoria and Albert Museum": { licence: "Images © V&A" },
  "Museum für Islamische Kunst": { licence: "Images CC BY-NC-SA" },
  "The Walters Art Museum": { licence: "CC0" },
  "Ägyptisches Museum und Papyrussammlung": { licence: "Images CC BY-NC-SA" },
  "Antikensammlung": { licence: "Images CC BY-NC-SA" },
  "Museum für Asiatische Kunst": { licence: "Images CC BY-NC-SA" },
  "Vorderasiatisches Museum": { licence: "Images CC BY-NC-SA" },
  "Musée du Louvre": { licence: "Images © Musée du Louvre" },
}

// Where the records link to: the institution's own site, as seen in the source links of its records.
// Identifier resolvers (id.smb.museum, purl.…) are shown by the public site they lead to; the Berlin museums share search.smb.museum.
const SOURCE_SITE: Record<string, string> = {
  "Musée du Louvre": "collections.louvre.fr",
  "Ethnologisches Museum": "search.smb.museum",
  "Rijksmuseum": "www.rijksmuseum.nl",
  "Weltmuseum Wien": "www.weltmuseumwien.at",
  "Art Institute of Chicago": "www.artic.edu",
  "Museum of Ethnography": "collections.smvk.se",
  "The Metropolitan Museum of Art": "www.metmuseum.org",
  "Victoria and Albert Museum": "collections.vam.ac.uk",
  "Museum of Far Eastern Antiquities": "collections.smvk.se",
  "Museum für Islamische Kunst": "search.smb.museum",
  "The Museum of Mediterranean and Near Eastern Antiquities": "collections.smvk.se",
  "The Walters Art Museum": "art.thewalters.org",
  "Museum of World Culture": "collections.smvk.se",
  "Dresden State Art Collections. Porcelain collection": "skd-online-collection.skd.museum",
  "Ägyptisches Museum und Papyrussammlung": "search.smb.museum",
  "Antikensammlung": "search.smb.museum",
  "Museum für Asiatische Kunst": "search.smb.museum",
  "Vorderasiatisches Museum": "search.smb.museum",
  "Chester Beatty": "viewer.cbl.ie",
  "Museum of Gothenburg": "samlingar.goteborgsstadsmuseum.se",
  "East Asian Collections in Slovenia": "vazcollections.si",
  "Vänersborgs museum": "digitaltmuseum.se",
  "Sörmland Museum": "sokisamlingar.sormlandsmuseum.se",
  "Army Museum": "digitaltmuseum.se",
  "Manos & Anastasia Faltaits Folk Art & Ethnographic Museum": "faltaits.gr",
  "Skansen": "digitaltmuseum.se",
  "National Museum of Art of Romania": "clasate.cimec.ro",
  "Peleș National Museum": "clasate.cimec.ro",
  "Lusto - The Finnish Forest Museum": "kantapuu.finna.fi",
  "Museum for Sepulchral Culture": "hessen.museum-digital.de",
  "Asia and Pacific Museum": "fbc.pionier.net.pl",
  "Naval Museum": "digitaltmuseum.se",
  "Riksidrottsmuseum": "rim.kulturhotell.se",
  "Skelleftea museum": "samlingar.skellefteamuseum.se",
  "National Museum of Lithuania": "www.limis.lt",
  "ASTRA National Museum Complex": "clasate.cimec.ro",
  "GoTellGo Cultural Association": "citytelling.org",
  "Ploiești Museum of History and Archeology": "clasate.cimec.ro",
  "Blekinge Museum": "blm.kulturhotell.se",
  "Museum of Arts and Crafts, Zagreb": "repozitorij.muo.hr",
  "Trakai History Museum": "www.limis.lt",
  "Iron Gates Region Museum": "clasate.cimec.ro",
  "OTE Museum of Telecommunications": "collections.otegroupmuseum.gr",
  "Norrbottens Museum": "samlingar.norrbottensmuseum.se",
  "Swedish Railway Museum": "digitaltmuseum.se",
  "Constanța Folk Art Museum": "clasate.cimec.ro",
  "Vytautas the Great War Museum": "www.limis.lt",
  "Brașov County History Museum": "clasate.cimec.ro",
  "National Maritime Museum": "digitaltmuseum.se",
  "National Museum of Romanian History": "clasate.cimec.ro",
  "Malmö Museum": "carlotta.malmo.se",
  "Hochschule Luzern – Design Film Kunst": "www.silkmemory.ch",
  "Hälsinglands Museum": "digitaltmuseum.se",
  "German Clock Museum": "bawue.museum-digital.de",
  "National Museum of Transylvanian History": "culturalia.ro",
  "Paul Păltănea Galați History Museum": "clasate.cimec.ro",
  "George Enescu National Museum": "clasate.cimec.ro",
  "Brukenthal National Museum": "clasate.cimec.ro",
  "Székely National Museum": "clasate.cimec.ro",
  "Teohari Antonescu Giurgiu County Museum": "clasate.cimec.ro",
  "National Museum of Banat": "clasate.cimec.ro",
  "Kulturparken Småland": "digitaltmuseum.se",
  "Jönköping County Museum": "digitaltmuseum.se",
}

const fmt = (n: number) => n.toLocaleString("en-US")
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "")

function InstLink({ name }: { name: string }) {
  return <Link href={`/?institution=${encodeURIComponent(name)}`}>{name}</Link>
}

export default async function CollectionsPage() {
  const data = await loadInstitutions()
  const all = data ? [...data.institutions].sort((a, b) => b.totalObjects - a.totalObjects) : []
  const viaEuropeana = all.filter((i) => !DIRECT[i.name])
  const direct = all.length - viaEuropeana.length

  return (
    <MinimalShell>
      <div className="fd-doc">

        <section className="hero">
          <h1>Collections</h1>
          {data ? (
            <p>
              Ex Situ indexes <span className="live">{fmt(data.totals.total)} artifacts</span> from <span className="live">{data.institutions.length} institutions</span>. <span className="live">{fmt(data.totals.located)}</span> have a located origin. <span className="live">{fmt(data.totals.total - data.totals.located)}</span> do not.
            </p>
          ) : (
            <p>The counts are not available right now. Please try again in a moment.</p>
          )}
          <p>
            {direct ? `${direct} collections` : "Some collections"} are read directly from the institution. The others come through Europeana. Each record links to the institution&rsquo;s own page.
          </p>
        </section>

        {all.length > 0 && (
          <section>
            <div className="scroll">
              <table className="table stack">
                <thead>
                  <tr><th>Institution</th><th className="num">Artifacts</th><th className="num">Located</th><th>Source</th><th>Licence</th></tr>
                </thead>
                <tbody>
                  {all.map((i) => (
                    <tr key={i.name}>
                      <td><InstLink name={i.name} />{i.place ? <div className="side">{i.place}</div> : null}</td>
                      <td className="num" data-label="Artifacts">{fmt(i.totalObjects)}</td>
                      <td className="num" data-label="Located">{pct(i.geocodedCount, i.totalObjects)}</td>
                      <td data-label="Source">{SOURCE_SITE[i.name] ? <a href={`https://${SOURCE_SITE[i.name]}`} target="_blank" rel="noopener noreferrer">{SOURCE_SITE[i.name]}</a> : null}</td>
                      <td data-label="Licence">{DIRECT[i.name] ? DIRECT[i.name].licence : "As credited on each record"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="side" style={{ marginTop: 14 }}>
              Counts show what Ex Situ has indexed, not an institution&rsquo;s full holdings. Some records come through Europeana or museum-digital; if you reuse them, credit the holding institution and the route. Check each source link for its terms.
              {viaEuropeana.length > 0 && (
                <> From Europeana we index only artifacts with an origin outside Europe, a mappable origin and institution, and an image that loads; natural history is left out.</>
              )}
            </p>
          </section>
        )}

        <section className="end">
          <h2>Not indexed, or held back</h2>
          <div className="lines">
            <p><b>British Museum.</b> It offers no bulk data route, and its copyright page states that text and data mining needs permission. We have not harvested it.</p>
            <p><b>Smithsonian Institution.</b> Not indexed. The open data we tested carried no image links.</p>
            <p><b>National Museum of Antiquities, Leiden.</b> Held back for a technical reason, not a restriction. Its origin places come only from Europeana&rsquo;s automatic place tagging and still need a check against the institution&rsquo;s own records.</p>
            <p><b>National Museum of World Cultures.</b> Held back for a technical reason. Its image server moved and could not be checked yet.</p>
          </div>
          <p className="side" style={{ marginTop: 14 }}>
            If your institution publishes open data that is not listed here, or if we state your terms wrongly, please <a href="mailto:contact@exsitu.org">tell us</a>.
          </p>
        </section>
      </div>
    </MinimalShell>
  )
}
