import type { DashboardSource } from '../data/source'
import { apiError, rateLimited } from '../http/api'
import { bearerToken } from '../security/tokens'
import { decodeCursor, pageRows, parseTotalsQuery, totalRows } from './totals'

export const TOTALS_LIMIT_PER_HOUR = 120
const WINDOW_SECONDS = 3_600

export interface TotalsDeps {
  authenticate(bearer: string): Promise<{ userId: string; tokenId: string } | null>
  limiter: { hit(key: string, limit: number, windowSeconds: number): Promise<boolean> }
  /** The owner's data. Every read is scoped to `userId` in code, so a foreign device never reaches the query. */
  source(userId: string): DashboardSource
  now(): Date
}

/** `GET /api/v1/totals` for a personal access token. Session cookies are not accepted here. */
export async function handleTotals(request: Request, deps: TotalsDeps): Promise<Response> {
  const bearer = bearerToken(request.headers.get('authorization'))
  const auth = bearer === null ? null : await deps.authenticate(bearer)
  if (auth === null) return apiError('unauthorized', 'Send a personal access token as Authorization: Bearer stp_…')

  const now = deps.now()
  if (!(await deps.limiter.hit(`totals:${auth.tokenId}`, TOTALS_LIMIT_PER_HOUR, WINDOW_SECONDS))) {
    return rateLimited(`Too many requests: ${TOTALS_LIMIT_PER_HOUR} per token per hour`, WINDOW_SECONDS, now)
  }

  const query = parseTotalsQuery(new URL(request.url).searchParams)
  if (query === null) {
    return apiError(
      'invalid_payload',
      'Expected from and to as YYYY-MM-DD spanning less than 366 days, an optional device id, limit 1 to 1000 and a cursor from an earlier answer',
    )
  }
  const after = query.cursor === undefined ? null : decodeCursor(query.cursor)
  if (query.cursor !== undefined && after === null) {
    return apiError('invalid_payload', 'The cursor is not one this API returned')
  }

  const source = deps.source(auth.userId)
  if (query.device !== undefined) {
    const devices = await source.devices()
    if (!devices.some((d) => d.id === query.device)) return apiError('not_found', 'No device with that id')
  }
  const buckets = await source.buckets({ from: query.from, to: query.to }, query.device ? [query.device] : null)
  const page = pageRows(totalRows(buckets), after, query.limit)
  return Response.json(page, { headers: { 'Cache-Control': 'no-store' } })
}
