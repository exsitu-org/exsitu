import { describe, expect, it } from "vitest"
import robots from "../app/robots"

describe("robots.txt", () => {
  const rules = [robots().rules].flat()
  const closed = rules.filter((r) => r.disallow === "/").flatMap((r) => r.userAgent ?? [])

  it("closes the site to training crawlers", () => {
    expect(closed).toEqual(["GPTBot", "ClaudeBot", "meta-externalagent", "ElevenlabsCrawler", "Reflectionbot"])
  })

  it("keeps search, answer and link-preview crawlers under the open rule", () => {
    for (const bot of ["*", "Googlebot", "bingbot", "OAI-SearchBot", "ChatGPT-User", "Claude-User", "Claude-SearchBot", "PerplexityBot", "facebookexternalhit"])
      expect(closed).not.toContain(bot)
    expect(rules.find((r) => r.userAgent === "*")).toMatchObject({ allow: ["/", "/api/linked-data/objects/"], disallow: ["/api/"] })
  })
})
