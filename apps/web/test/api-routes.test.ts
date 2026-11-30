import { describe, expect, it } from 'vitest'
import { apiError, STATUS } from '../src/lib/http/api'
import { handleEvents, EVENTS_MAX_BYTES } from '../src/lib/events/events'
import { handleSync, SYNC_MAX_BYTES, SYNC_RATE_LIMIT } from '../src/lib/ingest/sync'
import { sha256 } from '../src/lib/security/tokens'
import { MemoryEventsStore, MemoryIngestStore, MemoryLimiter, jsonRequest } from './helpers/memory'

const TOKEN = 'device-token-'.padEnd(40, 'x')
const DEVICE = 'device-1'
const NOW = new Date('2026-11-30T10:00:00.000Z')

function world(limiter = new MemoryLimiter()) {
  const ingest = new MemoryIngestStore()
  ingest.devices.push({ id: DEVICE, userId: 'user-a', tokenHash: sha256(TOKEN) })
  return { ingest, events: new MemoryEventsStore(), limiter }
}

/** The shape every non-2xx answer must have: the error code, a message, and the status of the code. */
async function expectApiError(response: Response, error: string, status: number) {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toMatch(/application\/json/)
  const body: unknown = await response.json()
  expect(body).toEqual(expect.objectContaining({ error }))
  expect(typeof (body as { message?: unknown }).message).toBe('string')
  // 413 is the only status that a code does not carry by default: an oversized body is `invalid_payload` at 413.
  if (status !== 413) expect(STATUS[error as keyof typeof STATUS]).toBe(status)
  return body as { error: string; message: string; issues?: { path: string; message: string }[] }
}

const auth = { authorization: `Bearer ${TOKEN}` }
const validSync = { schemaVersion: 1, sentAt: NOW.toISOString(), timezone: 'UTC', usage: [], keys: [], screen: [] }

describe('API error shapes', () => {
  it('answers 401 when the device token is missing, malformed or unknown', async () => {
    const w = world()
    const deps = { store: w.ingest, limiter: w.limiter, now: () => NOW }
    await expectApiError(await handleSync(jsonRequest('https://x/api/v1/sync', validSync), deps), 'unauthorized', 401)
    await expectApiError(
      await handleSync(jsonRequest('https://x/api/v1/sync', validSync, { authorization: 'Bearer short' }), deps),
      'unauthorized',
      401,
    )
    const unknown = { authorization: `Bearer ${'z'.repeat(40)}` }
    await expectApiError(
      await handleEvents(jsonRequest('https://x/api/v1/events', {}, unknown), {
        store: w.events,
        devices: w.ingest,
        limiter: w.limiter,
        now: () => NOW,
      }),
      'unauthorized',
      401,
    )
  })

  it('answers 400 with the issues when the payload does not match the schema', async () => {
    const w = world()
    const response = await handleSync(jsonRequest('https://x/api/v1/sync', { timezone: 42 }, auth), {
      store: w.ingest,
      limiter: w.limiter,
      now: () => NOW,
    })
    const body = await expectApiError(response, 'invalid_payload', 400)
    expect(body.issues?.length).toBeGreaterThan(0)
    expect(body.issues?.every((i) => typeof i.path === 'string' && typeof i.message === 'string')).toBe(true)
  })

  it('answers 413 when the body is larger than the route allows, without storing anything', async () => {
    const w = world()
    const huge = { ...validSync, padding: 'x'.repeat(SYNC_MAX_BYTES + 1) }
    const response = await handleSync(jsonRequest('https://x/api/v1/sync', huge, auth), {
      store: w.ingest,
      limiter: w.limiter,
      now: () => NOW,
    })
    await expectApiError(response, 'invalid_payload', 413)
    expect(w.ingest.rows.size).toBe(0)

    const events = await handleEvents(
      jsonRequest('https://x/api/v1/events', { events: 'x'.repeat(EVENTS_MAX_BYTES + 1) }, auth),
      { store: w.events, devices: w.ingest, limiter: w.limiter, now: () => NOW },
    )
    await expectApiError(events, 'invalid_payload', 413)
    expect(w.events.events.size).toBe(0)
  })

  it('answers 429 with Retry-After once the limit is spent', async () => {
    const w = world()
    for (let i = 0; i < SYNC_RATE_LIMIT.limit; i++) {
      await w.limiter.hit(`sync:${DEVICE}`, SYNC_RATE_LIMIT.limit)
    }
    const response = await handleSync(jsonRequest('https://x/api/v1/sync', validSync, auth), {
      store: w.ingest,
      limiter: w.limiter,
      now: () => NOW,
    })
    await expectApiError(response, 'rate_limited', 429)
    expect(response.headers.get('retry-after')).toBe(String(SYNC_RATE_LIMIT.windowSeconds))
  })

  it('answers 404 with the same shape for routes that are not enabled', async () => {
    await expectApiError(apiError('not_found', 'The device API is not enabled on this deployment'), 'not_found', 404)
  })

  it('answers 200 with no error fields for a valid sync', async () => {
    const w = world()
    const response = await handleSync(jsonRequest('https://x/api/v1/sync', validSync, auth), {
      store: w.ingest,
      limiter: w.limiter,
      now: () => NOW,
    })
    expect(response.status).toBe(200)
    const body: Record<string, unknown> = (await response.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('error')
    expect(body).toMatchObject({ accepted: { usage: 0, keys: 0, screen: 0 } })
  })
})
