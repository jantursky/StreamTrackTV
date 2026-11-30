/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { describe, expect, it, vi } from 'vitest'
import type { DashboardSource } from '../src/lib/data/source'
import type { Buckets } from '../src/lib/data/types'
import { handleTotals, TOTALS_LIMIT_PER_HOUR } from '../src/lib/totals/handler'
import {
  decodeCursor,
  encodeCursor,
  pageRows,
  parseTotalsQuery,
  totalRows,
  type TotalRow,
} from '../src/lib/totals/totals'

const DEVICE_A = '0b7a6c2e-3d1f-4c8e-9a51-6f2d7e8b9c10'
const DEVICE_B = '1c8b7d3f-4e2a-4d9f-8b62-7a3e8f9c0d21'
const TOKEN = `stp_${'a'.repeat(43)}`
const NOW = new Date('2026-11-30T10:00:00.000Z')

function buckets(): Buckets {
  return {
    usage: [
      { deviceId: DEVICE_A, day: '2026-11-02', hour: 9, packageName: 'x.a', foregroundMs: 600_000 },
      { deviceId: DEVICE_A, day: '2026-11-02', hour: 10, packageName: 'x.b', foregroundMs: 300_000 },
    ],
    keys: [{ deviceId: DEVICE_A, day: '2026-11-02', hour: 9, keyClass: 'select', count: 40 }],
    screen: [{ deviceId: DEVICE_A, day: '2026-11-02', hour: 9, screenOnMs: 1_200_000 }],
  }
}

function fakeSource(devices: { id: string; name: string }[], data: Buckets = buckets()): DashboardSource {
  return {
    devices: async () => devices,
    buckets: vi.fn(async () => data),
  } as unknown as DashboardSource
}

function request(path: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }): Request {
  return new Request(`https://example.test${path}`, { headers })
}

const limiterAllowing = (allowed: boolean) => ({ hit: vi.fn(async () => allowed) })
const authenticateAs = (userId: string | null) => async (bearer: string) =>
  bearer === TOKEN && userId !== null ? { userId, tokenId: 'tok-1' } : null

describe('parseTotalsQuery', () => {
  it('applies the default and the maximum limit', () => {
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-01&to=2026-11-02'))?.limit).toBe(200)
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-01&to=2026-11-02&limit=1000'))?.limit).toBe(1000)
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-01&to=2026-11-02&limit=1001'))).toBeNull()
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-01&to=2026-11-02&limit=0'))).toBeNull()
  })

  it('refuses a reversed range, a range of 366 days or more, and malformed days', () => {
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-02&to=2026-11-01'))).toBeNull()
    expect(parseTotalsQuery(new URLSearchParams('from=2025-01-01&to=2026-01-02'))).toBeNull()
    expect(parseTotalsQuery(new URLSearchParams('from=2025-01-01&to=2026-01-01'))).not.toBeNull()
    expect(parseTotalsQuery(new URLSearchParams('from=2026-02-30&to=2026-03-01'))).toBeNull()
    expect(parseTotalsQuery(new URLSearchParams('from=2025-01-01&to=2025-12-31'))).not.toBeNull()
  })

  it('refuses a device id that is not an id', () => {
    expect(parseTotalsQuery(new URLSearchParams('from=2026-11-01&to=2026-11-02&device=nope'))).toBeNull()
  })
})

describe('cursor', () => {
  it('round-trips a position and rejects anything else', () => {
    const cursor = encodeCursor({ day: '2026-11-02', deviceId: DEVICE_A })
    expect(decodeCursor(cursor)).toEqual({ day: '2026-11-02', deviceId: DEVICE_A })
    expect(decodeCursor('not base64 json')).toBeNull()
    expect(decodeCursor(Buffer.from('{"day":"soon"}').toString('base64url'))).toBeNull()
  })
})

describe('totalRows', () => {
  it('sums the hourly buckets into one row per device and day', () => {
    expect(totalRows(buckets())).toEqual([
      { day: '2026-11-02', deviceId: DEVICE_A, screenOnMs: 1_200_000, keyPresses: 40, foregroundMs: 900_000 },
    ])
  })
})

describe('pageRows', () => {
  const rows: TotalRow[] = Array.from({ length: 7 }, (_, i) => ({
    day: `2026-11-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`,
    deviceId: i % 2 === 0 ? DEVICE_A : DEVICE_B,
    screenOnMs: i,
    keyPresses: 0,
    foregroundMs: 0,
  }))

  it('walks every row exactly once with no repeats or gaps', () => {
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page = pageRows(rows, cursor === null ? null : decodeCursor(cursor), 3)
      seen.push(...page.rows.map((r) => `${r.day}|${r.deviceId}`))
      cursor = page.nextCursor
      pages++
    } while (cursor !== null)
    expect(pages).toBe(3)
    expect(seen).toEqual(rows.map((r) => `${r.day}|${r.deviceId}`))
    expect(new Set(seen).size).toBe(rows.length)
  })

  it('returns no cursor on the last page and an empty page past the end', () => {
    const last = pageRows(rows, null, 100)
    expect(last.nextCursor).toBeNull()
    expect(last.rows).toHaveLength(7)
    expect(pageRows(rows, { day: '2026-12-01', deviceId: DEVICE_A }, 3)).toEqual({ rows: [], nextCursor: null })
  })
})

describe('handleTotals', () => {
  it('answers 401 without a bearer value, with a device token, or with a revoked or unknown one', async () => {
    const deps = {
      authenticate: authenticateAs(null),
      limiter: limiterAllowing(true),
      source: () => fakeSource([]),
      now: () => NOW,
    }
    const url = '/api/v1/totals?from=2026-11-01&to=2026-11-02'
    expect((await handleTotals(request(url, {}), deps)).status).toBe(401)
    const deviceToken = await handleTotals(request(url, { authorization: `Bearer ${'d'.repeat(43)}` }), deps)
    expect(deviceToken.status).toBe(401)
  })

  it('answers the rows of the token owner, with a next cursor only when more rows follow', async () => {
    const devices = [{ id: DEVICE_A, name: 'Living room' }]
    const deps = {
      authenticate: authenticateAs('user-a'),
      limiter: limiterAllowing(true),
      source: () => fakeSource(devices),
      now: () => NOW,
    }
    const response = await handleTotals(request('/api/v1/totals?from=2026-11-01&to=2026-11-30'), deps)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = (await response.json()) as { rows: TotalRow[]; nextCursor: string | null }
    expect(body.rows).toHaveLength(1)
    expect(body.nextCursor).toBeNull()
  })

  it('answers not_found for a device the owner does not have', async () => {
    const deps = {
      authenticate: authenticateAs('user-a'),
      limiter: limiterAllowing(true),
      source: () => fakeSource([]),
      now: () => NOW,
    }
    const response = await handleTotals(
      request(`/api/v1/totals?from=2026-11-01&to=2026-11-02&device=${DEVICE_B}`),
      deps,
    )
    expect(response.status).toBe(404)
    expect(((await response.json()) as { error: string }).error).toBe('not_found')
  })

  it('answers 429 with Retry-After once the token has used its hour', async () => {
    const deps = {
      authenticate: authenticateAs('user-a'),
      limiter: limiterAllowing(false),
      source: () => fakeSource([]),
      now: () => NOW,
    }
    const response = await handleTotals(request('/api/v1/totals?from=2026-11-01&to=2026-11-02'), deps)
    expect(response.status).toBe(429)
    const retry = Number(response.headers.get('retry-after'))
    expect(retry).toBeGreaterThan(0)
    expect(retry).toBeLessThanOrEqual(3600)
    expect(deps.limiter.hit).toHaveBeenCalledWith('totals:tok-1', TOTALS_LIMIT_PER_HOUR, 3600)
  })

  it('answers invalid_payload for a bad cursor and never reads data for it', async () => {
    const reads = { count: 0 }
    const source = {
      devices: () => Promise.resolve([]),
      buckets: () => {
        reads.count++
        return Promise.resolve(buckets())
      },
    } as unknown as DashboardSource
    const deps = {
      authenticate: authenticateAs('user-a'),
      limiter: limiterAllowing(true),
      source: () => source,
      now: () => NOW,
    }
    const response = await handleTotals(request('/api/v1/totals?from=2026-11-01&to=2026-11-02&cursor=garbage'), deps)
    expect(response.status).toBe(400)
    expect(reads.count).toBe(0)
  })
})
