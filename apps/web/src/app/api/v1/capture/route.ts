import { handleCaptureList } from '@/lib/capture/owner'
import { captureOff, captureOwnerApi } from '@/lib/capture/route'
import { guarded } from '@/lib/http/route'

export function GET(request: Request) {
  return guarded(async () => {
    const api = await captureOwnerApi()
    return api === null ? captureOff() : handleCaptureList(new URL(request.url).searchParams.get('device'), api)
  })
}
