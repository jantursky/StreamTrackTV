import { describe, expect, it } from 'vitest'
import robots from '@/app/robots'

describe('robots.txt', () => {
  it('keeps crawlers out of the filtered demo URLs but not the demo pages', () => {
    const { rules } = robots()
    const disallow = [rules].flat().flatMap((rule) => rule.disallow ?? [])
    expect(disallow).toContain('/demo*?')
    expect(disallow).not.toContain('/demo')
  })
})
