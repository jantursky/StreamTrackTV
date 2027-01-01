import type { MetadataRoute } from 'next'

/**
 * The demo's filters are links with query parameters (month, day, compare spans), which is an endless URL
 * space: a crawler that follows them renders pages on demand forever. The plain demo pages stay crawlable.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: ['/demo*?', '/app', '/api/'] } }
}
