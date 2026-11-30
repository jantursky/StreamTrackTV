import { z } from 'zod'
import type { Buckets } from '../data/types'
import { daysBetween, isIsoDay } from '../time/days'
import { MAX_RANGE_DAYS } from '../time/range'

export const TOTALS_DEFAULT_LIMIT = 200
export const TOTALS_MAX_LIMIT = 1000

/** One device on one day: the totals a script usually wants. Apps are left out on purpose. */
export interface TotalRow {
  day: string
  deviceId: string
  screenOnMs: number
  keyPresses: number
  foregroundMs: number
}

const day = z.string().refine(isIsoDay)

const totalsQuery = z
  .object({
    from: day,
    to: day,
    device: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(TOTALS_MAX_LIMIT).default(TOTALS_DEFAULT_LIMIT),
    cursor: z.string().min(1).max(256).optional(),
  })
  .refine((q) => q.from <= q.to && daysBetween(q.from, q.to) < MAX_RANGE_DAYS)

export type TotalsQuery = z.infer<typeof totalsQuery>

/** Reads the query string; `null` when anything is missing, malformed, or the range is too long. */
export function parseTotalsQuery(params: URLSearchParams): TotalsQuery | null {
  const parsed = totalsQuery.safeParse(Object.fromEntries(params))
  return parsed.success ? parsed.data : null
}

/** The position after which the next page starts, as an opaque string. */
export interface Position {
  day: string
  deviceId: string
}

const position = z.object({ day, deviceId: z.string().min(1).max(64) })

export function encodeCursor(at: Position): string {
  return Buffer.from(JSON.stringify({ day: at.day, deviceId: at.deviceId }), 'utf8').toString('base64url')
}

/** `null` for a cursor that was not produced by `encodeCursor`. */
export function decodeCursor(cursor: string): Position | null {
  try {
    const parsed = position.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function comparePositions(a: Position, b: Position): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1
  if (a.deviceId !== b.deviceId) return a.deviceId < b.deviceId ? -1 : 1
  return 0
}

/** Sums the hourly buckets into one row per device and day, ordered by (day, deviceId). */
export function totalRows(buckets: Buckets): TotalRow[] {
  const rows = new Map<string, TotalRow>()
  const row = (day: string, deviceId: string): TotalRow => {
    const key = `${day}\u0000${deviceId}`
    let found = rows.get(key)
    if (found === undefined) {
      found = { day, deviceId, screenOnMs: 0, keyPresses: 0, foregroundMs: 0 }
      rows.set(key, found)
    }
    return found
  }
  for (const u of buckets.usage) row(u.day, u.deviceId).foregroundMs += u.foregroundMs
  for (const k of buckets.keys) row(k.day, k.deviceId).keyPresses += k.count
  for (const s of buckets.screen) row(s.day, s.deviceId).screenOnMs += s.screenOnMs
  return [...rows.values()].sort(comparePositions)
}

export interface Page {
  rows: TotalRow[]
  nextCursor: string | null
}

/**
 * Keyset page: the rows strictly after `after`, at most `limit` of them. Because the position is a value, not an
 * offset, a page never repeats or skips a row even if rows are added between two requests.
 */
export function pageRows(rows: readonly TotalRow[], after: Position | null, limit: number): Page {
  const start = after === null ? 0 : rows.findIndex((r) => comparePositions(r, after) > 0)
  if (start === -1) return { rows: [], nextCursor: null }
  const page = rows.slice(start, start + limit)
  const last = page[page.length - 1]
  const more = start + limit < rows.length
  return { rows: page, nextCursor: more && last !== undefined ? encodeCursor(last) : null }
}
