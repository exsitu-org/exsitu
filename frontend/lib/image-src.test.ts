import { describe, expect, it } from "vitest"
import { aicAlternateUrl, aicInfoUrl, aicUrlAtWidth, displayImage, displayImageUrl, LARGE_WIDTH, resolveImageSrc } from "./image-src"

describe("displayImageUrl — SMB", () => {
  it("uses the verified SMB rendition for VIII B 150 in the feed and thumbnails", () => {
    const stored = "https://smb.museum-digital.de/data/smb/resources/images/201807/500w_06193809242.jpg"
    const display = displayImageUrl(stored)!
    expect(resolveImageSrc(display, LARGE_WIDTH)).toBe("https://search.smb.museum/media/images/thumbs/extra_large/118/003/3118339.jpg")
    expect(resolveImageSrc(display)).toBe("https://search.smb.museum/media/images/thumbs/large/118/003/3118339.jpg")
  })

  it("hides unmatched SMB museum-digital copies (caption bar) and keeps official images", () => {
    expect(displayImageUrl("https://smb.museum-digital.de/data/smb/resources/images/other.jpg")).toBeNull()
    const official = "https://search.smb.museum/media/images/thumbs/extra_large/273/004/4273901.jpg"
    expect(displayImageUrl(official)).toBe(official)
    const otherMuseum = "https://asset.museum-digital.org/example.jpg"
    expect(displayImageUrl(otherMuseum)).toBe(otherMuseum)
  })

  it("uses the licence from the catalogue for a replacement image", () => {
    const stored = "https://smb.museum-digital.de/data/smb/images/201904/200w_030845385ca472b234aaf.jpg"
    expect(displayImage(stored, "CC BY 4.0")).toEqual({
      url: "https://search.smb.museum/media/images/thumbs/extra_large/495/495478.jpg",
      rights: "http://creativecommons.org/licenses/by-nc-sa/4.0/",
    })
  })
})

describe("resolveImageSrc", () => {
  it("maps dead recherche.smb.museum URLs to search.smb.museum", () => {
    expect(resolveImageSrc("https://recherche.smb.museum/images/41/4109986_1000x1000.jpg", LARGE_WIDTH)).toBe(
      "https://search.smb.museum/media/images/thumbs/extra_large/109/004/4109986.jpg",
    )
    expect(resolveImageSrc("https://recherche.smb.museum/images/12/123456_1000x1000.jpg")).toBe(
      "https://search.smb.museum/media/images/thumbs/large/123/123456.jpg",
    )
  })

  it("uses the 600px rendition for thumbnails and keeps the 1200px one for large views", () => {
    const u = "https://search.smb.museum/media/images/thumbs/extra_large/273/004/4273901.jpg"
    expect(resolveImageSrc(u)).toBe("https://search.smb.museum/media/images/thumbs/large/273/004/4273901.jpg")
    expect(resolveImageSrc(u, LARGE_WIDTH)).toBe(u)
  })
})

describe("resolveImageSrc — V&A (framemark IIIF)", () => {
  const stored = "https://framemark.vam.ac.uk/collections/2006AC8460/full/!800,800/0/default.jpg"

  it("fits thumbnails in a 600px box", () => {
    expect(resolveImageSrc(stored)).toBe("https://framemark.vam.ac.uk/collections/2006AC8460/full/!600,600/0/default.jpg")
  })
  it("keeps the stored box for large views", () => {
    expect(resolveImageSrc(stored, LARGE_WIDTH)).toBe(stored)
  })
})

describe("resolveImageSrc — Rijksmuseum (micr.io IIIF 3)", () => {
  const stored = "https://iiif.micr.io/hlNHQ/full/1000,/0/default.jpg"
  it("fits thumbnails in a box instead of a fixed width that cannot upscale", () => {
    expect(resolveImageSrc(stored)).toBe("https://iiif.micr.io/hlNHQ/full/!600,600/0/default.jpg")
  })
  it("uses a larger box for large views", () => {
    expect(resolveImageSrc(stored, LARGE_WIDTH)).toBe("https://iiif.micr.io/hlNHQ/full/!1000,1000/0/default.jpg")
  })
})

describe("resolveImageSrc — Art Institute of Chicago (IIIF allowlist)", () => {
  const stored = "https://www.artic.edu/iiif/2/c0631c11-a16c-f2b6-9142-fedac8364b8f/full/843,/0/default.jpg"
  const proxied = (url: string, w: number) => `/api/proxy/img?url=${encodeURIComponent(url)}&w=${w}`
  it("asks for allowed widths through the proxy", () => {
    expect(resolveImageSrc(stored)).toBe(proxied(stored.replace("843,", "400,"), 300))
    expect(resolveImageSrc(stored, LARGE_WIDTH)).toBe(proxied(stored, LARGE_WIDTH))
  })
  it("retries a narrower source at its own width, never above 843", () => {
    expect(aicUrlAtWidth(stored, 398)).toBe(stored.replace("843,", "398,"))
    expect(aicUrlAtWidth(stored, 8688)).toBe(stored)
  })
  it("replaces the blocked fit-in box from older links", () => {
    expect(aicUrlAtWidth(stored.replace("843,", "!843,843"), 557)).toBe(stored.replace("843,", "557,"))
  })
  it("has another allowed size for a stalled request", () => {
    expect(aicAlternateUrl(stored)).toBe(stored.replace("843,", "800,"))
    expect(aicAlternateUrl(stored.replace("843,", "400,"))).toBe(stored.replace("843,", "600,"))
  })
  it("finds info.json next to the image", () => {
    expect(aicInfoUrl(stored)).toBe(
      "https://www.artic.edu/iiif/2/c0631c11-a16c-f2b6-9142-fedac8364b8f/info.json",
    )
  })
})

describe("resolveImageSrc — Smithsonian (IDS)", () => {
  const stored = "https://ids.si.edu/ids/deliveryService?id=FS-8004_11"
  it("asks for a web-sized image for thumbnails", () => {
    expect(resolveImageSrc(stored)).toBe("https://ids.si.edu/ids/deliveryService?id=FS-8004_11&max=600")
  })
  it("uses a larger size for large views", () => {
    expect(resolveImageSrc(stored, LARGE_WIDTH)).toBe("https://ids.si.edu/ids/deliveryService?id=FS-8004_11&max=1000")
  })
})

describe("resolveImageSrc — Met renditions", () => {
  const original = "https://images.metmuseum.org/CRDImages/is/original/DT8104.jpg"
  it("uses the small rendition for grid thumbnails", () => {
    expect(resolveImageSrc(original)).toBe("https://images.metmuseum.org/CRDImages/is/mobile-large/DT8104.jpg")
  })
  it("uses the display rendition for large views", () => {
    expect(resolveImageSrc(original, LARGE_WIDTH)).toBe("https://images.metmuseum.org/CRDImages/is/web-large/DT8104.jpg")
  })
})

describe("resolveImageSrc — Weltmuseum Wien", () => {
  const pic = "https://www.weltmuseumwien.at/pics/1001874/VO_190359_201412_1.jpg"
  it("resizes the full-size scan through the image proxy", () => {
    expect(resolveImageSrc(pic)).toBe(`/api/proxy/img?url=${encodeURIComponent(pic)}&w=300`)
  })
})

describe("resolveImageSrc — libraries of the vHMML manuscripts (IIIF)", () => {
  it("fits tiles in a 600px box and keeps the stored one for large views", () => {
    for (const base of ["https://api.onb.ac.at/iiif/image/v3/10001611/uk4nGb4kQHkbJhjU", "https://api.digitale-sammlungen.de/iiif/image/v2/bsb00036424_00005"]) {
      const stored = `${base}/full/!1000,1000/0/default.jpg`
      expect(resolveImageSrc(stored)).toBe(`${base}/full/!600,600/0/default.jpg`)
      expect(resolveImageSrc(stored, LARGE_WIDTH)).toBe(stored)
    }
  })
})
