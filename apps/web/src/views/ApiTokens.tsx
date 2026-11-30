import { ActionForm, SubmitButton } from '@/components/client/ActionForm'
import { Empty, Panel } from '@/components/ui/Panel'
import { currentUser } from '@/lib/auth/session'
import { createSessionClient } from '@/lib/supabase/server'
import { createApiToken, revokeApiToken } from '@/lib/tokens/actions'
import { listPersonalTokens } from '@/lib/tokens/store'
import type { PersonalTokenRow } from '@/lib/tokens/personal'
import type { Workspace } from '@/lib/workspace'

/** The owner's active tokens, read through their session. No value is ever read back. */
async function activeTokens(ws: Workspace): Promise<PersonalTokenRow[] | null> {
  if (!ws.editable) return null
  const user = await currentUser()
  const client = user ? await createSessionClient() : null
  return client ? listPersonalTokens(client) : null
}

function dateFormatter(ws: Workspace) {
  const format = new Intl.DateTimeFormat(ws.locale, { dateStyle: 'medium', timeZone: ws.settings.timezone })
  return (iso: string) => format.format(new Date(iso))
}

/** Settings: create a token (value shown once), and revoke the active ones. */
export async function TokenManager({ ws }: { ws: Workspace }) {
  const { t } = ws
  const tokens = await activeTokens(ws)
  const date = dateFormatter(ws)
  const disabled = tokens === null
  return (
    <Panel title={t('tokens.title')} className="lg:col-span-2">
      <p className="mb-4">{t('tokens.hint')}</p>
      <ActionForm action={createApiToken} className="flex flex-wrap items-end gap-3" valueLabel={t('tokens.value')}>
        <fieldset disabled={disabled} className="contents">
          <label className="min-w-0 flex-1 basis-48">
            <span className="label">{t('tokens.name')}</span>
            <input name="name" required maxLength={60} className="input" />
          </label>
          <SubmitButton>{t('tokens.create')}</SubmitButton>
        </fieldset>
      </ActionForm>

      {tokens === null || tokens.length === 0 ? (
        <Empty>{t('tokens.empty')}</Empty>
      ) : (
        <ul className="mt-4 flex flex-col divide-y divide-line" data-testid="api-tokens">
          {tokens.map((token) => (
            <li key={token.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0">
                <p className="text-ink">{token.name}</p>
                <p className="text-small">
                  {t('tokens.startsWith', { prefix: token.prefix })} ·{' '}
                  {t('tokens.created', { date: date(token.createdAt) })}
                  {' · '}
                  {token.lastUsedAt === null
                    ? t('tokens.neverUsed')
                    : t('tokens.lastUsed', { date: date(token.lastUsedAt) })}
                </p>
              </div>
              <ActionForm action={revokeApiToken}>
                <input type="hidden" name="id" value={token.id} />
                <fieldset disabled={disabled} className="contents">
                  <SubmitButton variant="ghost">{t('tokens.revoke')}</SubmitButton>
                </fieldset>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** Security page: the same tokens, names and dates only. Read-only. */
export async function ApiTokenList({ ws }: { ws: Workspace }) {
  const { t } = ws
  const tokens = await activeTokens(ws)
  const date = dateFormatter(ws)
  return (
    <Panel title={t('tokens.securityTitle')}>
      <p className="mb-4 text-small">{t('tokens.securityHint')}</p>
      {tokens === null || tokens.length === 0 ? (
        <Empty>{t('tokens.empty')}</Empty>
      ) : (
        <ul className="flex flex-col divide-y divide-line" data-testid="api-token-list">
          {tokens.map((token) => (
            <li key={token.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
              <p className="text-ink">{token.name}</p>
              <p className="text-small tabular-nums">
                {t('tokens.startsWith', { prefix: token.prefix })} ·{' '}
                {token.lastUsedAt === null
                  ? t('tokens.neverUsed')
                  : t('tokens.lastUsed', { date: date(token.lastUsedAt) })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
