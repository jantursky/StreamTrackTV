import { after } from 'next/server'
import { evaluateAlertsSafely } from '@/lib/alerts/evaluate'
import { handleEvents } from '@/lib/events/events'
import { deviceApi, disabled, guarded } from '@/lib/http/route'

export function POST(request: Request) {
  return guarded(async () => {
    const api = deviceApi()
    if (api === null) return disabled()
    return handleEvents(request, {
      store: api.events,
      devices: api.ingest,
      limiter: api.limiter,
      now: api.now,
      afterIngest: (deviceId) => {
        after(() => evaluateAlertsSafely(api.alerts, deviceId))
      },
    })
  })
}
