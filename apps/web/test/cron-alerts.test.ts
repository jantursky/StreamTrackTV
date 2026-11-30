import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GET } from '../src/app/api/cron/alerts/route'

const SECRET = ['cron', 'fixture', '0123456789abcdef0123456789'].join('-')

describe('GET /api/cron/alerts', () => {
  const savedCron = process.env.CRON_SECRET
  const savedSupabase = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeEach(() => {
    process.env.CRON_SECRET = SECRET
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })

  afterEach(() => {
    if (savedCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = savedCron
    if (savedSupabase === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = savedSupabase
  })

  it('refuses a call without the cron secret', async () => {
    const response = await GET(new Request('https://x/api/cron/alerts'))
    expect(response.status).toBe(401)
    expect(((await response.json()) as { error: string }).error).toBe('unauthorized')
  })

  it('refuses a wrong bearer value', async () => {
    const response = await GET(
      new Request('https://x/api/cron/alerts', { headers: { authorization: 'Bearer not-the-secret' } }),
    )
    expect(response.status).toBe(401)
  })

  it('skips cleanly with the right secret when Supabase is not configured', async () => {
    const response = await GET(
      new Request('https://x/api/cron/alerts', { headers: { authorization: `Bearer ${SECRET}` } }),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ skipped: 'Supabase is not configured' })
  })
})
