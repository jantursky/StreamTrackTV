import { handleCaptureRequest } from '@/lib/capture/owner'
import { captureOff, captureOwnerApi } from '@/lib/capture/route'
import { guarded } from '@/lib/http/route'

export function POST(request: Request) {
  return guarded(async () => {
    const api = await captureOwnerApi()
    return api === null ? captureOff() : handleCaptureRequest(request, api)
  })
}
