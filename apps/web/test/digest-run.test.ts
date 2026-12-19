/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runDigest } from '../src/lib/digest/run'

const sendMail = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<void>>())

vi.mock('../src/lib/digest/mail', () => ({ sendMail }))
vi.mock('../src/lib/digest/digest', () => ({
  buildDigest: () => ({ subject: 'weekly' }),
  digestWeeks: () => ({
    current: { from: '2026-11-23', to: '2026-11-29' },
    previous: { from: '2026-11-16', to: '2026-11-22' },
  }),
}))
vi.mock('../src/lib/data/supabase-source', () => ({
  createSupabaseSource: () => ({
    today: async () => '2026-11-30',
    settings: async () => ({ locale: 'en' }),
    apps: async () => [],
    buckets: async () => ({ usage: [], keys: [], screen: [] }),
  }),
}))

interface Row {
  enabled: boolean
  sentAt: string | null
}

const DAY = 86_400_000
const MAIL = { apiKey: 'test', from: 'digest@example.com' } as never
const NOW = new Date('2026-11-30T10:00:00.000Z')

/**
 * Fake of the service-role client: settings rows, the claim_digest function with the same rule as the migration,
 * and the auth lookup. Writes go straight into the rows, so a claim and a give-back are visible to the next run.
 */
function fakeAdmin(rows: Map<string, Row>): SupabaseClient {
  const admin = {
    from: (table: string) => {
      if (table !== 'settings') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: async () => ({
            data: [...rows.entries()]
              .filter(([, r]) => r.enabled)
              .map(([userId, r]) => ({ user_id: userId, digest_sent_at: r.sentAt })),
            error: null,
          }),
        }),
        update: (values: { digest_sent_at: string | null }) => ({
          eq: async (_column: string, userId: string) => {
            const row = rows.get(userId)
            if (row) row.sentAt = values.digest_sent_at
            return { error: null }
          },
        }),
      }
    },
    rpc: async (_name: string, args: { p_user: string; p_min_interval: string }) => {
      const row = rows.get(args.p_user)
      const due =
        row !== undefined && row.enabled && (row.sentAt === null || Date.parse(row.sentAt) < NOW.getTime() - 6 * DAY)
      if (due) row.sentAt = new Date().toISOString()
      return { data: due, error: null }
    },
    auth: {
      admin: {
        getUserById: async (userId: string) => ({ data: { user: { email: `${userId}@example.com` } }, error: null }),
      },
    },
  }
  return admin as unknown as SupabaseClient
}

function users(count: number, sentAt: string | null = null): Map<string, Row> {
  return new Map(Array.from({ length: count }, (_, i) => [`user-${i}`, { enabled: true, sentAt }]))
}

beforeEach(() => {
  sendMail.mockReset()
  sendMail.mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('runDigest', () => {
  it('sends a user one digest when two overlapping runs start together', async () => {
    const rows = users(1)
    const admin = fakeAdmin(rows)
    const [first, second] = await Promise.all([runDigest(admin, MAIL, NOW), runDigest(admin, MAIL, NOW)])
    expect(sendMail).toHaveBeenCalledTimes(1)
    expect(first.sent + second.sent).toBe(1)
    expect(first.skipped + second.skipped).toBe(1)
  })

  it('skips a user whose digest went out less than six days ago', async () => {
    const rows = users(1, new Date(NOW.getTime() - 2 * DAY).toISOString())
    expect(await runDigest(fakeAdmin(rows), MAIL, NOW)).toMatchObject({ sent: 0, skipped: 1, failed: 0 })
    expect(sendMail).not.toHaveBeenCalled()
  })

  it('gives a failed send back, so the catch-up run sends it', async () => {
    const rows = users(1)
    const admin = fakeAdmin(rows)
    sendMail.mockRejectedValueOnce(new Error('mail provider down'))
    expect(await runDigest(admin, MAIL, NOW)).toMatchObject({ sent: 0, failed: 1 })
    expect(rows.get('user-0')?.sentAt).toBeNull()

    expect(await runDigest(admin, MAIL, NOW)).toMatchObject({ sent: 1, failed: 0 })
    expect(rows.get('user-0')?.sentAt).not.toBeNull()
  })

  it('gives back the previous send time, not null, when a send fails', async () => {
    const previous = new Date(NOW.getTime() - 7 * DAY).toISOString()
    const rows = users(1, previous)
    sendMail.mockRejectedValueOnce(new Error('timeout'))
    await runDigest(fakeAdmin(rows), MAIL, NOW)
    expect(rows.get('user-0')?.sentAt).toBe(previous)
  })

  it('stops starting new groups when the time budget is spent and reports the rest', async () => {
    const rows = users(12)
    let elapsed = 0
    sendMail.mockImplementation(async () => {
      elapsed += 1_000
    })
    const result = await runDigest(fakeAdmin(rows), MAIL, NOW, { budgetMs: 500, clock: () => elapsed })
    // The first group of five runs; the budget is then spent, so seven users wait for the next run.
    expect(result).toEqual({ sent: 5, skipped: 0, failed: 0, remaining: 7 })
    expect(sendMail).toHaveBeenCalledTimes(5)
  })
})
