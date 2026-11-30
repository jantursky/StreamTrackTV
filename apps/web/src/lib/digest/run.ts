import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { selectBuckets } from '../analytics/aggregate'
import { appDirectory } from '../data/catalog'
import { createSupabaseSource } from '../data/supabase-source'
import type { MailConfig } from '../env'
import { createTranslator } from '../i18n/translate'
import { parseRows } from '../supabase/query'
import { buildDigest, digestWeeks } from './digest'
import { sendMail } from './mail'

/** A user whose digest went out less than six days ago is skipped, so a retried cron never doubles up. */
const RESEND_AFTER = '6 days'
/** Users built in parallel; each one reads its own buckets, so the group size bounds open database requests. */
const GROUP_SIZE = 5
/** No new group starts after this, so the run ends inside the function time limit; the rest waits for the next run. */
const DIGEST_BUDGET_MS = 45_000

export interface DigestRun {
  sent: number
  skipped: number
  failed: number
  /** Users not reached because the time budget ran out. The catch-up cron sends them. */
  remaining: number
}

export interface DigestOptions {
  budgetMs?: number
  clock?: () => number
}

type Outcome = 'sent' | 'skipped' | 'failed'

interface Recipient {
  userId: string
  sentAt: string | null
}

/** Sends the weekly summary to every user who turned it on. Runs with the service role. */
export async function runDigest(
  admin: SupabaseClient,
  mail: MailConfig,
  now: Date,
  options: DigestOptions = {},
): Promise<DigestRun> {
  const { budgetMs = DIGEST_BUDGET_MS, clock = () => Date.now() } = options
  const started = clock()
  const rows = parseRows(
    z.object({ user_id: z.string(), digest_sent_at: z.string().nullable() }),
    await admin.from('settings').select('user_id, digest_sent_at').eq('digest_enabled', true),
  )
  const users: Recipient[] = rows.map((r) => ({ userId: r.user_id, sentAt: r.digest_sent_at }))
  const result: DigestRun = { sent: 0, skipped: 0, failed: 0, remaining: 0 }

  let next = 0
  while (next < users.length && clock() - started < budgetMs) {
    const group = users.slice(next, next + GROUP_SIZE)
    next += group.length
    const outcomes = await Promise.all(group.map((user) => sendOne(admin, mail, user, now)))
    for (const outcome of outcomes) result[outcome]++
  }
  result.remaining = users.length - next
  return result
}

/**
 * Claims the user's digest before building it, so two overlapping runs send it once. A failed send gives the claim
 * back, so the catch-up run can send it again.
 */
async function sendOne(admin: SupabaseClient, mail: MailConfig, user: Recipient, now: Date): Promise<Outcome> {
  const { userId, sentAt } = user
  const claim: { data: boolean | null; error: { message: string } | null } = await admin.rpc('claim_digest', {
    p_user: userId,
    p_min_interval: RESEND_AFTER,
  })
  if (claim.error) {
    console.error(`digest claim for ${userId} failed`, claim.error.message)
    return 'failed'
  }
  if (claim.data !== true) return 'skipped'

  const giveBack = async () => {
    await admin.from('settings').update({ digest_sent_at: sentAt }).eq('user_id', userId)
  }
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId)
    const email = data.user?.email
    if (error || !email) {
      await giveBack()
      return 'skipped'
    }
    const source = createSupabaseSource(admin, userId, () => now)
    const [today, settings, apps] = await Promise.all([source.today(), source.settings(), source.apps(null)])
    const { current, previous } = digestWeeks(today)
    const buckets = await source.buckets({ from: previous.from, to: current.to }, null)
    const digest = buildDigest(
      current,
      selectBuckets(buckets, current),
      selectBuckets(buckets, previous),
      appDirectory(apps),
      createTranslator(settings.locale),
      settings.locale,
    )
    await sendMail(mail, email, digest)
    return 'sent'
  } catch (error) {
    console.error(`digest for ${userId} failed`, error)
    await giveBack()
    return 'failed'
  }
}
