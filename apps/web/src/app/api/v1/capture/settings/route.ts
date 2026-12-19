import { handleCaptureSettings } from '@/lib/capture/device'
import { captureDeviceApi, captureOff } from '@/lib/capture/route'
import { guarded } from '@/lib/http/route'

export function POST(request: Request) {
  return guarded(async () => {
    const api = captureDeviceApi()
    return api === null ? captureOff() : handleCaptureSettings(request, api)
  })
}
