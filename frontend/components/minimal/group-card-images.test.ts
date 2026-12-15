import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MuseumObject } from "../../types"
import { fetchObjectsByCountry } from "../../lib/api"
import { loadCardImages } from "./group-card-images"

vi.mock("../../lib/api", () => ({ fetchObjectsByCountry: vi.fn() }))

const fetchObjects = vi.mocked(fetchObjectsByCountry)
const dates = { dateStart: -2500, acqDateEnd: 1910 }
const institution = "Ägyptisches Museum"
const officialPhoto = "https://search.smb.museum/media/images/thumbs/extra_large/821/005/5821921.jpg"
const unmatchedPhoto = "https://smb.museum-digital.de/data/smb/resources/images/unmatched.jpg"

function artifact(id: number, inventory: string, image: string | null): MuseumObject {
  return { id: String(id), attributes: { inventory_number: inventory, img_url: image } } as MuseumObject
}

function respond(...objects: MuseumObject[]) {
  fetchObjects.mockResolvedValueOnce({ objects, pagination: { page: 1, pageSize: 40, pageCount: 1, total: objects.length } })
}

beforeEach(() => {
  fetchObjects.mockReset()
})

describe("Group card images", () => {
  it.each([
    { level: "country", name: "Egypt", parent: null, parentSite: undefined, site: undefined, precise: undefined },
    { level: "site", name: "Abusir", parent: "Egypt", parentSite: undefined, site: "Abusir", precise: undefined },
    { level: "precise", name: "Totentempel des Sahure", parent: "Egypt", parentSite: "Abusir", site: "Abusir", precise: "Totentempel des Sahure" },
  ])("scopes the $level mosaic and keeps only displayable images", async ({ name, parent, parentSite, site, precise }) => {
    const first = artifact(1, "ÄM 19900", officialPhoto)
    respond(first, artifact(2, "ÄM 19887", unmatchedPhoto))

    await expect(loadCardImages({ name, count: 2 }, dates, institution, parent, parentSite)).resolves.toEqual({ urls: [officialPhoto], first })
    expect(fetchObjects).toHaveBeenCalledExactlyOnceWith("Egypt", 1, 40, site, institution, false, dates, precise)
  })

  it.each([null, unmatchedPhoto])("keeps the singleton and its inventory number when its display image is unavailable (%s)", async (photo) => {
    const first = artifact(1, "ÄM 16600", photo)
    respond(first)

    await expect(loadCardImages({ name: "mR2 und mR 3", count: 1 }, dates, institution, "Egypt", "Abusir")).resolves.toEqual({ urls: [], first })
    expect(fetchObjects).toHaveBeenCalledExactlyOnceWith("Egypt", 1, 1, "Abusir", institution, false, dates, "mR2 und mR 3")
  })

  it("uses the precise singleton's own photo", async () => {
    const first = artifact(1, "ÄM 19900", officialPhoto)
    respond(first)

    await expect(loadCardImages({ name: "Aufweg zum Totentempel des Sahure", count: 1 }, dates, institution, "Egypt", "Abusir")).resolves.toEqual({ urls: [officialPhoto], first })
  })
})
