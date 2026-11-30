/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { describe, expect, it, vi } from 'vitest'
import type { DashboardSource } from '../src/lib/data/source'
import { handleExport } from '../src/lib/export/handler'
import { pickPrincipal, type Principal } from '../src/lib/tokens/principal'

const TOKEN = `stp_${'b'.repeat(43)}`

function principal(userId: string): Principal {
  const source = {
    devices: async () => [{ id: '0b7a6c2e-3d1f-4c8e-9a51-6f2d7e8b9c10', name: 'Hall' }],
    buckets: async () => ({
      usage: [],
      keys: [],
      screen: [{ deviceId: '0b7a6c2e-3d1f-4c8e-9a51-6f2d7e8b9c10', day: '2026-11-02', hour: 9, screenOnMs: 60_000 }],
    }),
  } as unknown as DashboardSource
  return { userId, source }
}

const req = (headers: Record<string, string> = {}) =>
  new Request('https://example.test/api/v1/export?from=2026-11-01&to=2026-11-30&format=csv', { headers })

describe('pickPrincipal', () => {
  it('uses the session and never reads the token when a session exists', async () => {
    const token = vi.fn(async () => principal('token-owner'))
    const found = await pickPrincipal(req({ authorization: `Bearer ${TOKEN}` }), {
      session: async () => principal('session-owner'),
      token,
    })
    expect(found?.userId).toBe('session-owner')
    expect(token).not.toHaveBeenCalled()
  })

  it('takes the token when there is no session', async () => {
    const found = await pickPrincipal(req({ authorization: `Bearer ${TOKEN}` }), {
      session: async () => null,
      token: async (bearer) => (bearer === TOKEN ? principal('token-owner') : null),
    })
    expect(found?.userId).toBe('token-owner')
  })

  it('gives nothing with neither a session nor a bearer value, and nothing for a bearer the token check refuses', async () => {
    const token = vi.fn(async () => null)
    expect(await pickPrincipal(req(), { session: async () => null, token })).toBeNull()
    expect(token).not.toHaveBeenCalled()
    expect(
      await pickPrincipal(req({ authorization: `Bearer ${'d'.repeat(43)}` }), { session: async () => null, token }),
    ).toBeNull()
  })
})

describe('handleExport', () => {
  const now = () => new Date('2026-11-30T10:00:00.000Z')

  it('answers unauthorized when no principal resolves', async () => {
    const response = await handleExport(req(), async () => null, now)
    expect(response.status).toBe(401)
  })

  it('writes the same file for a token and for a session of the same owner', async () => {
    const forSession = await handleExport(req(), async () => principal('owner'), now)
    const forToken = await handleExport(req({ authorization: `Bearer ${TOKEN}` }), async () => principal('owner'), now)
    expect(forToken.status).toBe(200)
    expect(forToken.headers.get('content-disposition')).toBe(forSession.headers.get('content-disposition'))
    expect(await forToken.text()).toBe(await forSession.text())
  })

  it('answers invalid_payload for a malformed query', async () => {
    const response = await handleExport(
      new Request('https://example.test/api/v1/export?from=nope'),
      async () => principal('owner'),
      now,
    )
    expect(response.status).toBe(400)
  })
})
