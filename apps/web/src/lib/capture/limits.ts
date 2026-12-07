import { LIMITS } from 'streamtrack-tv'

const HOUR = 3600

/** Per device and hour. A TV polls every 10 seconds while capture is on; the poll limit leaves room for retries. */
export const CAPTURE_RATE_LIMITS = {
  settings: { limit: 30, windowSeconds: HOUR },
  request: { limit: 10, windowSeconds: HOUR },
  poll: { limit: 400, windowSeconds: HOUR },
  upload: { limit: 20, windowSeconds: HOUR },
} as const

/** Image links the dashboard receives are valid this long. */
export const SIGNED_URL_SECONDS = 60

/** Room for the JSON part and multipart framing around the largest image. */
export const UPLOAD_OVERHEAD_BYTES = 16 * 1024
export const MAX_UPLOAD_BYTES = LIMITS.maxCaptureImageBytes + UPLOAD_OVERHEAD_BYTES

export const SETTINGS_MAX_BYTES = 1024
export const OWNER_MAX_BYTES = 1024

export const captureImagePath = (userId: string, deviceId: string, captureId: string) =>
  `${userId}/${deviceId}/${captureId}.jpg`
