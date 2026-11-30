'use server'

import { revalidatePath } from 'next/cache'
import type { ActionState } from '../action-state'
import { currentUser } from '../auth/session'
import { createTranslator, type MessageKey, type Translate } from '../i18n/translate'
import { formFields } from '../account/forms'
import { createAdminClient } from '../supabase/server'
import { createPersonalToken, revokePersonalToken } from './personal'
import { tokenForm, tokenIdForm } from './forms'
import { supabaseTokenStore } from './store'

const fail = (t: Translate, key: MessageKey): ActionState => ({ status: 'error', message: t(key) })

/**
 * Creates a personal token for the signed-in owner. The value is returned once, in `value`, and never stored.
 * Writes use the service role for the audit row, so the owner is checked in code on every call.
 */
export async function createApiToken(_: ActionState, form: FormData): Promise<ActionState> {
  const t = createTranslator()
  const user = await currentUser()
  const admin = user ? createAdminClient() : null
  if (!user || !admin) return fail(t, 'common.readOnly')
  const parsed = tokenForm.safeParse(formFields(form))
  if (!parsed.success) return fail(t, 'common.invalid')
  try {
    const result = await createPersonalToken(supabaseTokenStore(admin), user.id, parsed.data.name, new Date())
    if (result.status === 'limit_reached') return fail(t, 'tokens.limit')
    revalidatePath('/app', 'layout')
    return { status: 'ok', message: t('tokens.createdDone'), value: result.token }
  } catch {
    return fail(t, 'common.failed')
  }
}

export async function revokeApiToken(_: ActionState, form: FormData): Promise<ActionState> {
  const t = createTranslator()
  const user = await currentUser()
  const admin = user ? createAdminClient() : null
  if (!user || !admin) return fail(t, 'common.readOnly')
  const parsed = tokenIdForm.safeParse(formFields(form))
  if (!parsed.success) return fail(t, 'common.invalid')
  try {
    const result = await revokePersonalToken(supabaseTokenStore(admin), user.id, parsed.data.id, new Date())
    if (result === 'not_found') return fail(t, 'common.failed')
    revalidatePath('/app', 'layout')
    return { status: 'ok', message: t('tokens.revokedDone') }
  } catch {
    return fail(t, 'common.failed')
  }
}
