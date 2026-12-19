import { notFound } from 'next/navigation'
import { CaptureNow, type CaptureNowLabels } from '@/components/client/CaptureNow'
import { DeviceFilter } from '@/components/client/DeviceFilter'
import { CaptureCard } from '@/components/dashboard/CaptureCard'
import { Headline } from '@/components/ui/Headline'
import { Empty, Panel } from '@/components/ui/Panel'
import { loadCaptures } from '@/lib/capture/load'
import { captureEnabled } from '@/lib/env'
import type { Translate } from '@/lib/i18n/translate'
import { viewContext } from '@/lib/workspace'
import type { ViewProps } from './types'

const nowLabels = (t: Translate): CaptureNowLabels => ({
  button: t('capture.button'),
  requesting: t('capture.requesting'),
  waiting: t('capture.waiting'),
  done: t('capture.done'),
  refused: t('capture.refused', { reason: '{reason}' }),
  expired: t('capture.expired'),
  cancelled: t('capture.cancelled'),
  rateLimited: t('capture.rateLimited'),
  failed: t('capture.failed'),
  disabledNow: t('capture.disabledNow'),
  reasons: {
    screen_off: t('capture.reasons.screen_off'),
    capture_disabled: t('capture.reasons.capture_disabled'),
    not_ready: t('capture.reasons.not_ready'),
  },
})

/** Remote capture: ask a TV for a screenshot and what it is doing; only the signed-in owner gets here. */
export async function CaptureView({ ws, params }: ViewProps) {
  const { t } = ws
  if (!ws.editable || !captureEnabled()) notFound()
  const ctx = await viewContext(ws, params)
  const devices = ctx.devices.filter((d) => d.revokedAt === null)
  const device = devices.find((d) => d.id === ctx.deviceIds?.[0]) ?? devices[0]
  const captures = device === undefined ? [] : await loadCaptures(device.id)
  const now = ws.source.now()

  return (
    <div className="flex flex-col gap-6">
      <Headline text={t('capture.headline')} highlight={t('capture.highlight')} />
      <p className="max-w-prose">{t('capture.intro')}</p>
      {device === undefined ? (
        <Empty>{t('capture.noTvs')}</Empty>
      ) : (
        <>
          <Panel title={device.name}>
            <div className="flex flex-col gap-4">
              {devices.length > 1 && (
                <DeviceFilter
                  label={t('capture.tv')}
                  allLabel={devices[0]?.name ?? ''}
                  devices={devices}
                  value={device.id}
                />
              )}
              {device.captureEnabled ? (
                <CaptureNow deviceId={device.id} labels={nowLabels(t)} />
              ) : (
                <p data-testid="capture-not-enabled">{t('capture.notEnabled')}</p>
              )}
              <p className="text-small text-muted">{t('capture.retention')}</p>
            </div>
          </Panel>
          {captures.length === 0 ? (
            <Empty>
              <span className="block">{t('capture.empty')}</span>
              <span className="block text-small text-muted">{t('capture.emptyHelp')}</span>
            </Empty>
          ) : (
            <section aria-label={t('capture.list', { tv: device.name })}>
              <ul className="flex flex-col gap-4">
                {captures.map((capture) => (
                  <CaptureCard
                    key={capture.id}
                    capture={capture}
                    t={t}
                    locale={ws.locale}
                    timeZone={ws.settings.timezone}
                    now={now}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
