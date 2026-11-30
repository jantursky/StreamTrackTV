/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { describe, expect, it } from 'vitest'
import {
  LAST_USED_THROTTLE_MS,
  MAX_ACTIVE_TOKENS,
  USED_EVENT_GAP_MS,
  authenticatePersonalToken,
  createPersonalToken,
  revokePersonalToken,
  type PersonalTokenRow,
  type TokenEventKind,
  type TokenStore,
} from '../src/lib/tokens/personal'
import { sha256 } from '../src/lib/security/tokens'

interface Event {
  userId: string
  tokenId: string
  kind: TokenEventKind
  at: string
}

/** In-memory store with the same semantics as the table: one row per token, events appended. */
function memoryStore(): TokenStore & { rows: Map<string, PersonalTokenRow & { hash: string }>; events: Event[] } {
  const rows = new Map<string, PersonalTokenRow & { hash: string }>()
  const events: Event[] = []
  let seq = 0
  return {
    rows,
    events,
    async findByHash(hash) {
      return [...rows.values()].find((r) => r.hash === hash) ?? null
    },
    async activeCount(userId) {
      return [...rows.values()].filter((r) => r.userId === userId && r.revokedAt === null).length
    },
    async insert(row) {
      const id = `tok-${++seq}`
      const stored = {
        id,
        userId: row.userId,
        name: row.name,
        prefix: row.prefix,
        createdAt: row.createdAt,
        lastUsedAt: null,
        revokedAt: null,
        hash: row.hash,
      }
      rows.set(id, stored)
      return stored
    },
    async setLastUsed(tokenId, at) {
      const row = rows.get(tokenId)
      if (row) row.lastUsedAt = at
    },
    async markRevoked(tokenId, at) {
      const row = rows.get(tokenId)
      if (row) row.revokedAt = at
    },
    async recordEvent(event) {
      events.push(event)
    },
    async ownedBy(tokenId, userId) {
      const row = rows.get(tokenId)
      return row?.userId === userId ? row : null
    },
  }
}

const USER = 'user-a'
const NOW = new Date('2026-11-30T10:00:00.000Z')

describe('createPersonalToken', () => {
  it('returns the value once, stores only its hash and prefix, and records the creation', async () => {
    const store = memoryStore()
    const result = await createPersonalToken(store, USER, 'Laptop script', NOW)
    expect(result.status).toBe('created')
    if (result.status !== 'created') return
    expect(result.token.startsWith('stp_')).toBe(true)
    expect(result.row.prefix).toBe(result.token.slice(0, 8))
    const stored = store.rows.get(result.row.id)!
    expect(stored.hash).toBe(sha256(result.token))
    expect(JSON.stringify([...store.rows.values()])).not.toContain(result.token)
    expect(store.events).toEqual([{ userId: USER, tokenId: result.row.id, kind: 'created', at: NOW.toISOString() }])
  })

  it('refuses the eleventh active token', async () => {
    const store = memoryStore()
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) {
      expect((await createPersonalToken(store, USER, `t${i}`, NOW)).status).toBe('created')
    }
    expect(await createPersonalToken(store, USER, 'one too many', NOW)).toEqual({ status: 'limit_reached' })
    expect(store.rows.size).toBe(MAX_ACTIVE_TOKENS)
  })

  it('frees a slot when a token is revoked', async () => {
    const store = memoryStore()
    const first = await createPersonalToken(store, USER, 'first', NOW)
    for (let i = 1; i < MAX_ACTIVE_TOKENS; i++) await createPersonalToken(store, USER, `t${i}`, NOW)
    if (first.status !== 'created') throw new Error('setup')
    expect(await revokePersonalToken(store, USER, first.row.id, NOW)).toBe('revoked')
    expect((await createPersonalToken(store, USER, 'replacement', NOW)).status).toBe('created')
  })

  it('does not count another owner’s tokens against this owner', async () => {
    const store = memoryStore()
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) await createPersonalToken(store, 'user-b', `b${i}`, NOW)
    expect((await createPersonalToken(store, USER, 'mine', NOW)).status).toBe('created')
  })
})

describe('authenticatePersonalToken', () => {
  it('resolves a live token to its owner', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    expect(await authenticatePersonalToken(store, created.token, NOW)).toEqual({
      userId: USER,
      tokenId: created.row.id,
    })
  })

  it('refuses an unknown value, a value without the stp_ prefix, and a revoked token', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    expect(await authenticatePersonalToken(store, 'stp_' + 'x'.repeat(43), NOW)).toBeNull()
    // A device token (no stp_ prefix) never matches, even if its hash were stored here.
    expect(await authenticatePersonalToken(store, created.token.slice(4), NOW)).toBeNull()
    await revokePersonalToken(store, USER, created.row.id, NOW)
    expect(await authenticatePersonalToken(store, created.token, NOW)).toBeNull()
  })

  it('writes last_used at most once a minute', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    const first = new Date(NOW.getTime() + 1_000)
    await authenticatePersonalToken(store, created.token, first)
    const stamped = store.rows.get(created.row.id)!.lastUsedAt
    expect(stamped).toBe(first.toISOString())

    await authenticatePersonalToken(store, created.token, new Date(first.getTime() + LAST_USED_THROTTLE_MS - 1))
    expect(store.rows.get(created.row.id)!.lastUsedAt).toBe(stamped)

    const later = new Date(first.getTime() + LAST_USED_THROTTLE_MS)
    await authenticatePersonalToken(store, created.token, later)
    expect(store.rows.get(created.row.id)!.lastUsedAt).toBe(later.toISOString())
  })

  it('records a used event on first use and then at most once a day', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    const usedEvents = () => store.events.filter((e) => e.kind === 'used').length

    await authenticatePersonalToken(store, created.token, NOW)
    expect(usedEvents()).toBe(1)

    // Busy script: many calls in an hour, no extra audit rows.
    let lastCall = NOW.getTime()
    for (let minute = 2; minute < 60; minute += 2) {
      lastCall = NOW.getTime() + minute * 60_000
      await authenticatePersonalToken(store, created.token, new Date(lastCall))
    }
    expect(usedEvents()).toBe(1)

    // A day after the last recorded use, the next use is logged again.
    await authenticatePersonalToken(store, created.token, new Date(lastCall + USED_EVENT_GAP_MS))
    expect(usedEvents()).toBe(2)
  })
})

describe('revokePersonalToken', () => {
  it('revokes once, records the event, and reports a repeat as already revoked', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    expect(await revokePersonalToken(store, USER, created.row.id, NOW)).toBe('revoked')
    expect(await revokePersonalToken(store, USER, created.row.id, NOW)).toBe('revoked')
    expect(store.events.filter((e) => e.kind === 'revoked')).toHaveLength(1)
  })

  it('does not reveal or touch another owner’s token', async () => {
    const store = memoryStore()
    const created = await createPersonalToken(store, USER, 'api', NOW)
    if (created.status !== 'created') throw new Error('setup')
    expect(await revokePersonalToken(store, 'user-b', created.row.id, NOW)).toBe('not_found')
    expect(store.rows.get(created.row.id)!.revokedAt).toBeNull()
  })
})
