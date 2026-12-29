import { rightsLabel, SMB_COLLECTIONS } from "./image-rights"

/**
 * The Image filter: what a record's picture may be used for. The backend sorts the records
 * the same way (services/has-image.js).
 */
export const IMAGE_USES = ["open", "nc", "museum", "none"] as const
export type ImageUse = (typeof IMAGE_USES)[number]

/** The uses in the address (?images=open,nc); undefined when nothing is left out. */
export function parseImageUses(value: string | null | undefined): ImageUse[] | undefined {
  const uses = IMAGE_USES.filter((use) => (value ?? "").split(",").includes(use))
  return uses.length === 0 || uses.length === IMAGE_USES.length ? undefined : uses
}

const OPEN_MUSEUMS = new Set(["The Metropolitan Museum of Art", "The Walters Art Museum"])

export function imageUse(institution: string | null | undefined, rights: string | null | undefined, url: string | null | undefined): ImageUse {
  if (!url?.trim()) return "none"
  const label = rightsLabel(rights)
  if (label?.startsWith("CC BY-NC")) return "nc"
  if (label && /^(CC0|Public Domain|CC BY(-SA)? )/.test(label)) return "open"
  if (institution && SMB_COLLECTIONS.has(institution)) return "nc"
  return institution && OPEN_MUSEUMS.has(institution) ? "open" : "museum"
}
