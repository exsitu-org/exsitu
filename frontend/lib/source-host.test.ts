import { expect, test } from "vitest"
import { sourceHost } from "./source-host"

test("a source link shows the site it opens", () => {
  expect(sourceHost("https://w3id.org/vhmml/readingRoom/view/1")).toBe("www.vhmml.org")
  expect(sourceHost("https://w3id.org/other/1")).toBe("w3id.org")
  expect(sourceHost("http://data.onb.ac.at/rec/AL1")).toBe("data.onb.ac.at")
})
