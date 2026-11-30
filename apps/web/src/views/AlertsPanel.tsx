import { ActionForm, SubmitButton } from '@/components/client/ActionForm'
import { Empty, Panel } from '@/components/ui/Panel'
import { rotateWebhookSecret, saveAlerts, saveWebhook } from '@/lib/alerts/actions'
import { NO_ALERTS, type AlertSettings } from '@/lib/alerts/kinds'
import { readAlertPanel, type AlertPanelData } from '@/lib/alerts/read'
import { currentUser } from '@/lib/auth/session'
import { mailConfig } from '@/lib/env'
import type { MessageKey } from '@/lib/i18n/translate'
import { createSessionClient } from '@/lib/supabase/server'
import type { Workspace } from '@/lib/workspace'

const hhmm = (minute: number | null): string =>
  minute === null ? '' : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** One checkbox per alert kind: form field, label key, and the setting it shows. */
const KIND_ROWS: readonly { field: string; label: MessageKey; on: (s: AlertSettings) => boolean }[] = [
  { field: 'goal_reached', label: 'alerts.goal', on: (s) => s.goalReached },
  { field: 'bedtime_screen_on', label: 'alerts.bedtime', on: (s) => s.bedtimeScreenOn },
  { field: 'wrong_pin', label: 'alerts.wrongPin', on: (s) => s.wrongPin },
  { field: 'silent_tv', label: 'alerts.silent', on: (s) => s.silentTv },
]

/** Alerts section of the settings page. Read-only in the demo; the webhook secret is never read back. */
export async function AlertsPanel({ ws }: { ws: Workspace }) {
  const { t } = ws
  const user = ws.editable ? await currentUser() : null
  const client = user ? await createSessionClient() : null
  const data: AlertPanelData | null = user && client ? await readAlertPanel(client, user.id) : null
  const s: AlertSettings = data?.settings ?? NO_ALERTS
  const disabled = data === null
  const format = new Intl.DateTimeFormat(ws.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: ws.settings.timezone,
  })

  return (
    <Panel title={t('alerts.title')} className="lg:col-span-2">
      <p className="mb-4">{t('alerts.hint')}</p>
      {disabled && <p className="mb-4 text-small text-faint">{t('alerts.readOnly')}</p>}
      {mailConfig() === null && <p className="mb-4 text-small text-faint">{t('alerts.noMail')}</p>}

      <ActionForm action={saveAlerts} className="flex flex-col gap-5">
        <fieldset disabled={disabled} className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            {KIND_ROWS.map((row) => (
              <label key={row.field} className="flex items-center gap-3">
                <input
                  type="checkbox"
                  name={row.field}
                  defaultChecked={row.on(s)}
                  className="size-4 shrink-0 accent-current"
                />
                <span className="text-ink">{t(row.label)}</span>
              </label>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="min-w-0">
              <legend className="label">{t('alerts.quiet')}</legend>
              <p className="mb-2 text-small">{t('alerts.quietHint')}</p>
              <div className="flex gap-2">
                <label className="min-w-0 flex-1">
                  <span className="label">{t('alerts.from')}</span>
                  <input type="time" name="quiet_start" defaultValue={hhmm(s.quietStart)} className="input" />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="label">{t('alerts.to')}</span>
                  <input type="time" name="quiet_end" defaultValue={hhmm(s.quietEnd)} className="input" />
                </label>
              </div>
            </fieldset>
            <fieldset className="min-w-0">
              <legend className="label">{t('alerts.bedtimeWindow')}</legend>
              <p className="mb-2 text-small">{t('alerts.bedtimeHint')}</p>
              <div className="flex gap-2">
                <label className="min-w-0 flex-1">
                  <span className="label">{t('alerts.from')}</span>
                  <input type="time" name="bedtime_start" defaultValue={hhmm(s.bedtimeStart)} className="input" />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="label">{t('alerts.to')}</span>
                  <input type="time" name="bedtime_end" defaultValue={hhmm(s.bedtimeEnd)} className="input" />
                </label>
              </div>
            </fieldset>
          </div>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              name="email_enabled"
              defaultChecked={s.emailEnabled}
              className="size-4 shrink-0 accent-current"
            />
            <span className="text-ink">{t('alerts.email')}</span>
          </label>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name="app_names_in_alerts"
              defaultChecked={s.appNamesInAlerts}
              className="mt-1 size-4 shrink-0 accent-current"
            />
            <span>
              <span className="block text-ink">{t('alerts.appNames')}</span>
              <span className="block text-small">{t('alerts.appNamesHint')}</span>
            </span>
          </label>
          <div>
            <SubmitButton>{t('alerts.save')}</SubmitButton>
          </div>
        </fieldset>
      </ActionForm>

      {data !== null && (
        <section className="mt-8 border-t border-line pt-6" aria-labelledby="alerts-webhook">
          <h3 id="alerts-webhook" className="mb-2 font-semibold text-ink">
            {t('alerts.webhook')}
          </h3>
          <p className="mb-4 text-small">{t('alerts.webhookHint')}</p>
          <ActionForm action={saveWebhook} className="flex flex-wrap items-end gap-3" valueLabel={t('alerts.secret')}>
            <label className="min-w-0 flex-1 basis-64">
              <span className="label">{t('alerts.webhookUrl')}</span>
              <input name="url" type="url" required defaultValue={data.webhookUrl ?? ''} className="input" />
            </label>
            <SubmitButton>{t('alerts.webhookSave')}</SubmitButton>
          </ActionForm>
          {data.webhookUrl === null ? (
            <p className="mt-3 text-small">{t('alerts.webhookNone')}</p>
          ) : (
            <div className="mt-4">
              <ActionForm action={rotateWebhookSecret} valueLabel={t('alerts.secret')}>
                <SubmitButton variant="ghost">{t('alerts.rotate')}</SubmitButton>
              </ActionForm>
            </div>
          )}

          <h3 className="mb-2 mt-8 font-semibold text-ink">{t('alerts.failed')}</h3>
          <p className="mb-3 text-small">{t('alerts.failedHint')}</p>
          {data.failed.length === 0 ? (
            <Empty>{t('alerts.failedEmpty')}</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-line" data-testid="failed-deliveries">
              {data.failed.map((f) => (
                <li key={f.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                  <div className="min-w-0">
                    <p className="text-ink">
                      {t(`alerts.kind.${f.kind}` satisfies MessageKey)} ·{' '}
                      {t(`alerts.channel.${f.channel}` satisfies MessageKey)}
                    </p>
                    {f.lastError !== null && <p className="text-small">{f.lastError}</p>}
                  </div>
                  <p className="text-small tabular-nums">
                    {t('alerts.tries', { count: f.attempts })} · {format.format(new Date(f.createdAt))}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Panel>
  )
}
