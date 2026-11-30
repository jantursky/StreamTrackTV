import { apiError } from '../http/api'
import type { Principal } from '../tokens/principal'
import { parseExportQuery, renderExport } from './export'

/** `GET /api/v1/export`: the same file for a session and for a personal access token. */
export async function handleExport(
  request: Request,
  principal: (request: Request) => Promise<Principal | null>,
  now: () => Date,
): Promise<Response> {
  const who = await principal(request)
  if (who === null) return apiError('unauthorized', 'Sign in or send a personal access token to export your data')

  const query = parseExportQuery(new URL(request.url).searchParams)
  if (query === null) return apiError('invalid_payload', 'Expected from and to as YYYY-MM-DD and format csv or json')

  const [devices, buckets] = await Promise.all([
    who.source.devices(),
    who.source.buckets(query, query.device ? [query.device] : null),
  ])
  const file = renderExport(query, buckets, devices, now())
  return new Response(file.body, {
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Cache-Control': 'no-store',
    },
  })
}
