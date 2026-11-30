import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { fetchAllRows, type QueryResult } from '../src/lib/supabase/query'

const row = z.object({ n: z.number() })

/** A table of `count` rows served through PostgREST-style range requests, recording each request. */
function table(count: number, delayMs = 0) {
  const requests: { from: number; to: number }[] = []
  let inFlight = 0
  let maxInFlight = 0
  const page = async (from: number, to: number): Promise<QueryResult> => {
    requests.push({ from, to })
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    inFlight--
    const data = Array.from({ length: Math.max(0, Math.min(to, count - 1) - from + 1) }, (_, i) => ({ n: from + i }))
    return { data, error: null }
  }
  return { page, requests, maxInFlight: () => maxInFlight }
}

describe('fetchAllRows', () => {
  it('reads 2500 rows as three pages, in key order, with the remaining pages requested together', async () => {
    const t = table(2500, 5)
    const rows = await fetchAllRows(row, t.page)
    expect(rows.map((r) => r.n)).toEqual(Array.from({ length: 2500 }, (_, i) => i))
    // Page 0 first, then the group of six that holds pages 1 to 6; page 2 is short, so reading stops there.
    expect(t.requests[0]).toEqual({ from: 0, to: 999 })
    expect(t.requests.slice(1).map((r) => r.from)).toEqual([1000, 2000, 3000, 4000, 5000, 6000])
    expect(t.maxInFlight()).toBeGreaterThan(1)
  })

  it('makes one request when the first page is short', async () => {
    const t = table(40)
    expect((await fetchAllRows(row, t.page)).length).toBe(40)
    expect(t.requests).toHaveLength(1)
  })

  it('stops after a full page when the next page is empty', async () => {
    const t = table(1000)
    expect((await fetchAllRows(row, t.page)).length).toBe(1000)
    expect(t.requests[1]).toEqual({ from: 1000, to: 1999 })
  })
})
