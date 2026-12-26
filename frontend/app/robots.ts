import type { MetadataRoute } from 'next'
import { SITE_URL } from '../lib/site'

// Crawlers that collect pages to train models. The ones that search, or that fetch a page
// when someone asks about it and can link back (OAI-SearchBot, ChatGPT-User,
// Claude-SearchBot, Claude-User, PerplexityBot, Googlebot), stay welcome, as do link
// previews (facebookexternalhit).
const TRAINING_CRAWLERS = ['GPTBot', 'ClaudeBot', 'meta-externalagent', 'ElevenlabsCrawler', 'Reflectionbot']

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/'],
      },
      { userAgent: TRAINING_CRAWLERS, disallow: '/' },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
