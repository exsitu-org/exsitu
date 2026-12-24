// Short label for an image licence URI (edm:rights, as stored in image_rights).
// Only the licences exsitu indexes images under; anything else returns null so
// the credit falls back to "© <institution>" without claiming a licence.
//
//   http://creativecommons.org/licenses/by-sa/4.0/   → "CC BY-SA 4.0"
//   http://creativecommons.org/publicdomain/zero/1.0/ → "CC0"
//   http://creativecommons.org/publicdomain/mark/1.0/ → "Public Domain"
//
// SMB's own labels, as search.smb.museum states them per image, are read too
// ("CC BY-NC-SA 4.0", "Public Domain Mark 1.0"): the 2026-10 import stored them as text.

export function rightsLabel(uri: string | null | undefined): string | null {
  if (!uri) return null
  const text = uri.trim()
  const cc = text.match(/^CC (BY(?:-[A-Z]{2})*) (\d+(?:\.\d+)?)$/i)
  if (cc) return `CC ${cc[1].toUpperCase()} ${cc[2]}`
  if (/^CC0\b/i.test(text)) return "CC0"
  if (/^Public Domain Mark\b/i.test(text)) return "Public Domain"
  const m = text.match(/creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)\/(\d+(?:\.\d+)?)/i)
  if (!m) return null
  const [, kind, code, version] = m
  if (kind.toLowerCase() === "publicdomain") {
    if (code.toLowerCase() === "zero") return "CC0"
    if (code.toLowerCase() === "mark") return "Public Domain"
    return null
  }
  return `CC ${code.toUpperCase()} ${version}`
}

// Public-domain images carry no "©".
export function isPublicDomain(uri: string | null | undefined): boolean {
  const label = rightsLabel(uri)
  return label === "CC0" || label === "Public Domain"
}

// The six Staatliche Museen zu Berlin collections: museum-digital states CC BY-NC-SA
// for their images (audited 2026-10-07). An image taken from SMB's own record carries
// SMB's licence for it in image_rights (CC BY-SA for the Museum für Islamische Kunst,
// Public Domain Mark for papyri), which then applies instead.
export const SMB_COLLECTIONS = new Set([
  "Ethnologisches Museum",
  "Antikensammlung",
  "Museum für Islamische Kunst",
  "Vorderasiatisches Museum",
  "Ägyptisches Museum und Papyrussammlung",
  "Museum für Asiatische Kunst",
])

export function smbImageLicence(rights: string | null | undefined): string {
  return rightsLabel(rights) ?? "CC BY-NC-SA"
}

const CC0_INSTITUTIONS = new Set(["The Metropolitan Museum of Art", "The Walters Art Museum"])

// Credit for an image exsitu may show outside the museum's own credit line (the
// link-preview grid): public domain or an open CC licence that allows adaptation.
// Returns null for everything else: V&A (©), AIC (licence not stored per object),
// Weltmuseum (the KHM terms want "©KHM-Museumsverband" at each image), CC BY-ND.
const NOT_OPEN = new Set(["Victoria and Albert Museum", "Art Institute of Chicago", "Weltmuseum Wien"])

export const mayBeOpen = (institution: string) => !NOT_OPEN.has(institution)

export function openImageCredit(institution: string, rights: string | null | undefined): { name: string; licence: string } | null {
  if (!mayBeOpen(institution)) return null
  if (CC0_INSTITUTIONS.has(institution)) return { name: institution, licence: "CC0" }
  if (SMB_COLLECTIONS.has(institution)) {
    const licence = smbImageLicence(rights)
    return licence.includes("ND") ? null : { name: "Staatliche Museen zu Berlin", licence }
  }
  const label = rightsLabel(rights)
  if (!label || label.includes("ND")) return null
  return { name: institution, licence: label }
}

// The credit line shown with an image on exsitu itself. Where no licence is stored or
// audited it names the institution without claiming one.
export function imageCreditLine(institution: string, rights: string | null | undefined): string {
  if (institution === "Weltmuseum Wien") return "©KHM-Museumsverband, Weltmuseum Wien · CC BY-NC-SA 4.0"
  if (institution === "Victoria and Albert Museum") return "© Victoria and Albert Museum, London"
  if (institution === "Art Institute of Chicago") return institution
  if (institution === "Penn Museum") return "Courtesy of the Penn Museum"
  const open = openImageCredit(institution, rights)
  if (open) return `${open.licence} · ${open.name}`
  const label = rightsLabel(rights)
  // The French museums of the Joconde database: POP's credit names the photographer or the museum.
  if (!label && rights && !/^https?:/.test(rights) && institution !== "Musée du Louvre") return rights
  if (SMB_COLLECTIONS.has(institution)) return `${smbImageLicence(rights)} · Staatliche Museen zu Berlin`
  return label ? `${label} · ${institution}` : `© ${institution}`
}
