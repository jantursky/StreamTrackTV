import { captureOwnerApi } from './route'
import { listCaptures, type CaptureWithLink } from './owner'

/** The signed-in owner's captures of one device with 60 second image links; empty for anyone else. */
export async function loadCaptures(deviceId: string): Promise<CaptureWithLink[]> {
  const api = await captureOwnerApi()
  if (api?.userId == null) return []
  return listCaptures(deviceId, api)
}
