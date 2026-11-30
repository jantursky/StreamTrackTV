/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { SCHEMA_VERSION, apiErrorSchema } from 'streamtrack-tv'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiError, jsonResponse, withRequestId } from '../src/lib/http/api'
import { guarded } from '../src/lib/http/route'
import { handleSync } from '../src/lib/ingest/sync'
import { sha256 } from '../src/lib/security/tokens'
import { MemoryIngestStore, MemoryLimiter, jsonRequest } from './helpers/memory'

const TOKEN = 'b'.repeat(43)
const URL = 'https://tv.example/api/v1/sync'
const NOW = new Date('2026-11-08T20:00:00Z')
const ID = '6f1c2a3e-0000-4000-8000-000000000002'

describe('error diagnostics', () => {
  let store: MemoryIngestStore
  beforeEach(() => {
    store = new MemoryIngestStore()
    store.devices.push({ id: 'tv-1', userId: 'user-1', tokenHash: sha256(TOKEN) })
  })

  it('lists every validation problem and keeps the first one as the message', async () => {
    const body = {
      schemaVersion: SCHEMA_VERSION,
      sentAt: '2026-11-08T20:15:00+01:00',
      timezone: 'Europe/Bratislava',
      usage: [{ hour: 19, packageName: 'com.netflix.ninja', foregroundMs: 1 }],
      keys: [{ day: '2026-11-08', hour: 19, keyClass: 'KEYCODE_DPAD_UP', count: 1 }],
      screen: [],
    }
    const response = await handleSync(jsonRequest(URL, body, { authorization: `Bearer ${TOKEN}` }), {
      store,
      limiter: new MemoryLimiter(),
      now: () => NOW,
    })
    expect(response.status).toBe(400)
    const error = apiErrorSchema.parse(await response.json())
    expect(error.message).toMatch(/^usage\.0\.day/)
    expect(error.issues?.length).toBeGreaterThanOrEqual(2)
    expect(error.issues?.[0]?.path).toBe('usage.0.day')
    expect(error.issues?.map((issue) => issue.path)).toContain('keys.0.keyClass')
  })

  it('stamps the request id on an error body and on the header, and leaves a success body alone', async () => {
    const failure = await withRequestId(apiError('unauthorized', 'Nope'), ID)
    expect(failure.headers.get('X-Request-Id')).toBe(ID)
    expect(apiErrorSchema.parse(await failure.json())).toEqual({
      error: 'unauthorized',
      message: 'Nope',
      requestId: ID,
    })

    const success = await withRequestId(jsonResponse({ accepted: 1 }), ID)
    expect(success.headers.get('X-Request-Id')).toBe(ID)
    expect(await success.json()).toEqual({ accepted: 1 })
  })

  it('turns an unexpected failure into a 500 that names the request id in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await guarded(async () => {
      throw new Error('database down')
    })
    expect(response.status).toBe(500)
    const id = response.headers.get('X-Request-Id')
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(apiErrorSchema.parse(await response.json())).toEqual({
      error: 'server_error',
      message: 'Unexpected server error',
      requestId: id,
    })
    expect(log.mock.calls.some((call) => String(call[0]).includes(id!))).toBe(true)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
