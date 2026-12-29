import { describe, expect, it } from "vitest"
import { imageUse, parseImageUses } from "./image-uses"

describe("image uses", () => {
  it("reads the address; all or none named leaves nothing out", () => {
    expect(parseImageUses("none,open")).toEqual(["open", "none"])
    expect(parseImageUses("all")).toBeUndefined()
    expect(parseImageUses("open,nc,museum,none")).toBeUndefined()
    expect(parseImageUses(undefined)).toBeUndefined()
  })
  it("sorts pictures as their credit reads", () => {
    const url = "https://example.org/a.jpg"
    expect(imageUse("Rijksmuseum", "http://creativecommons.org/publicdomain/zero/1.0/", url)).toBe("open")
    expect(imageUse("Army Museum", "http://creativecommons.org/licenses/by-sa/4.0/", url)).toBe("open")
    expect(imageUse("The Metropolitan Museum of Art", null, url)).toBe("open")
    expect(imageUse("Weltmuseum Wien", "https://creativecommons.org/licenses/by-nc-sa/4.0/", url)).toBe("nc")
    expect(imageUse("Ethnologisches Museum", null, url)).toBe("nc")
    expect(imageUse("Ethnologisches Museum", "CC BY-SA 4.0", url)).toBe("open")
    expect(imageUse("Victoria and Albert Museum", null, url)).toBe("museum")
    expect(imageUse("Musée du quai Branly – Jacques Chirac", null, " ")).toBe("none")
  })
})
