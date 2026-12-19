import { handleCaptureDelete } from '@/lib/capture/owner'
import { captureOff, captureOwnerApi } from '@/lib/capture/route'
import { guarded } from '@/lib/http/route'

export function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return guarded(async () => {
    const api = await captureOwnerApi()
    return api === null ? captureOff() : handleCaptureDelete((await context.params).id, api)
  })
}
