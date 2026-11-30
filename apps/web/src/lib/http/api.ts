import type { ApiError } from 'streamtrack-tv'
import type { z } from 'zod'

const NO_STORE = { 'Cache-Control': 'no-store' }

export const STATUS: Record<ApiError['error'], number> = {
  invalid_payload: 400,
  unauthorized: 401,
  not_found: 404,
  rate_limited: 429,
  server_error: 500,
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return Response.json(body, { status: init.status, headers: { ...NO_STORE, ...init.headers } })
}

/** Every non-2xx answer of the API has the `ApiError` shape. */
export function apiError(
  error: ApiError['error'],
  message: string,
  init: { status?: number; headers?: Record<string, string>; issues?: ApiError['issues'] } = {},
): Response {
  const body: ApiError = init.issues ? { error, message, issues: init.issues } : { error, message }
  return jsonResponse(body, { status: init.status ?? STATUS[error], headers: init.headers })
}

/**
 * Adds the request id to every answer as `X-Request-Id`, and to the body of an error answer, so a user can
 * quote the id and the server log finds the request. Success bodies are left as they are.
 */
export async function withRequestId(response: Response, requestId: string): Promise<Response> {
  const headers = new Headers(response.headers)
  headers.set('X-Request-Id', requestId)
  if (response.status < 400 || !headers.get('content-type')?.includes('application/json')) {
    return new Response(response.body, { status: response.status, headers })
  }
  const text = await response.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return new Response(text, { status: response.status, headers })
  }
  if (typeof body !== 'object' || body === null || !('error' in body)) {
    return new Response(text, { status: response.status, headers })
  }
  return new Response(JSON.stringify({ ...body, requestId }), { status: response.status, headers })
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; response: Response }

/**
 * Reads a JSON body without ever buffering more than `maxBytes`, so an oversized upload is cut off
 * early instead of being parsed.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyResult> {
  const tooLarge = (): BodyResult => ({
    ok: false,
    response: apiError('invalid_payload', `Body exceeds ${maxBytes} bytes`, { status: 413 }),
  })
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > maxBytes) return tooLarge()
  if (request.body === null) return { ok: false, response: apiError('invalid_payload', 'Missing JSON body') }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return tooLarge()
    }
    chunks.push(value)
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return { ok: false, response: apiError('invalid_payload', 'Body is not valid JSON') }
  }
}

/**
 * `429` for a fixed-window limit. `Retry-After` names the seconds left in the current window, which is when
 * the counter of the `hit_rate_limit` SQL function starts over.
 */
export function rateLimited(message: string, windowSeconds: number, now: Date): Response {
  const elapsed = Math.floor(now.getTime() / 1000) % windowSeconds
  return apiError('rate_limited', message, { headers: { 'Retry-After': String(windowSeconds - elapsed) } })
}

/** Short, human-readable reason of the first validation issue, e.g. `keys.0.keyClass: Invalid option`. */
export function describeIssues(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return 'Invalid payload'
  const path = issue.path.map(String).join('.')
  return path ? `${path}: ${issue.message}` : issue.message
}

/** Every validation problem as `{ path, message }`, so a client can show all of them, not only the first. */
export function listIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))
}

/** Parses a body with a schema; a failure is already the 400 response. */
export async function parseBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  maxBytes: number,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const body = await readJsonBody(request, maxBytes)
  if (!body.ok) return body
  const parsed = schema.safeParse(body.value)
  if (!parsed.success) {
    const issues = listIssues(parsed.error)
    return { ok: false, response: apiError('invalid_payload', describeIssues(parsed.error), { issues }) }
  }
  return { ok: true, value: parsed.data }
}
