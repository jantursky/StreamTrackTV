'use server'

import { revalidatePath } from 'next/cache'
import type { ActionState } from '../action-state'
import { currentUser } from '../auth/session'
import { mailConfig } from '../env'
import { createTranslator, type MessageKey, type Translate } from '../i18n/translate'
import { generateToken } from '../security/tokens'
import { createSessionClient } from '../supabase/server'
import { formFields } from '../account/forms'
import { alertsForm, webhookForm } from './forms'
import { checkEndpoint, systemResolve } from './webhook'

const fail = (t: Translate, key: MessageKey): ActionState => ({ status: 'error', message: t(key) })

/** Writes only for a signed-in owner through their own session; the demo and shared views have no session. */
async function owned(): Promise<{
  userId: string
  client: NonNullable<Awaited<ReturnType<typeof createSessionClient>>>
} | null> {
  const user = await currentUser()
  const client = user && (await createSessionClient())
  return user && client ? { userId: user.id, client } : null
}

export async function saveAlerts(_: ActionState, form: FormData): Promise<ActionState> {
  const t = createTranslator()
  const who = await owned()
  if (who === null) return fail(t, 'common.readOnly')
  const parsed = alertsForm.safeParse(formFields(form))
  if (!parsed.success) return fail(t, 'alerts.invalidTime')
  const f = parsed.data
  if (f.email_enabled && mailConfig() === null) return fail(t, 'alerts.noMail')
  try {
    const { error } = await who.client.from('alert_settings').upsert(
      {
        user_id: who.userId,
        goal_reached: f.goal_reached,
        bedtime_screen_on: f.bedtime_screen_on,
        wrong_pin: f.wrong_pin,
        silent_tv: f.silent_tv,
        email_enabled: f.email_enabled,
        app_names_in_alerts: f.app_names_in_alerts,
        quiet_start: f.quiet_start,
        quiet_end: f.quiet_end,
        bedtime_start: f.bedtime_start,
        bedtime_end: f.bedtime_end,
      },
      { onConflict: 'user_id' },
    )
    if (error) return fail(t, 'common.failed')
    revalidatePath('/app', 'layout')
    return { status: 'ok', message: t('alerts.saved') }
  } catch {
    return fail(t, 'common.failed')
  }
}

/**
 * Saves the webhook address. The first save also creates the signing secret and returns it once in `value`;
 * later saves change the address only, so the secret stays the same.
 */
export async function saveWebhook(_: ActionState, form: FormData): Promise<ActionState> {
  const t = createTranslator()
  const who = await owned()
  if (who === null) return fail(t, 'common.readOnly')
  const parsed = webhookForm.safeParse(formFields(form))
  if (!parsed.success) return fail(t, 'alerts.webhookInvalid')

  const check = await checkEndpoint(parsed.data.url, systemResolve)
  if (!check.ok) return { status: 'error', message: t('alerts.webhookRefused', { reason: check.reason }) }

  try {
    const existing = await who.client
      .from('webhook_endpoints')
      .select('user_id')
      .eq('user_id', who.userId)
      .maybeSingle()
    if (existing.error) return fail(t, 'common.failed')
    if (existing.data) {
      const { error } = await who.client
        .from('webhook_endpoints')
        .update({ url: parsed.data.url })
        .eq('user_id', who.userId)
      if (error) return fail(t, 'common.failed')
      revalidatePath('/app', 'layout')
      return { status: 'ok', message: t('alerts.webhookSaved') }
    }
    const secret = `whsec_${generateToken()}`
    const { error } = await who.client
      .from('webhook_endpoints')
      .insert({ user_id: who.userId, url: parsed.data.url, secret })
    if (error) return fail(t, 'common.failed')
    revalidatePath('/app', 'layout')
    return { status: 'ok', message: t('alerts.secretShown'), value: secret }
  } catch {
    return fail(t, 'common.failed')
  }
}

/** Replaces the signing secret. The old one stops signing at once; the new one is returned once. */
export async function rotateWebhookSecret(_: ActionState): Promise<ActionState> {
  const t = createTranslator()
  const who = await owned()
  if (who === null) return fail(t, 'common.readOnly')
  const secret = `whsec_${generateToken()}`
  try {
    const { data, error } = await who.client
      .from('webhook_endpoints')
      .update({ secret, rotated_at: new Date().toISOString() })
      .eq('user_id', who.userId)
      .select('user_id')
    if (error || data.length === 0) return fail(t, 'common.failed')
    revalidatePath('/app', 'layout')
    return { status: 'ok', message: t('alerts.rotated'), value: secret }
  } catch {
    return fail(t, 'common.failed')
  }
}
