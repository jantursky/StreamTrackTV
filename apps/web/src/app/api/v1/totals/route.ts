import { authenticatePersonalToken } from '@/lib/tokens/personal'
import { personalApi } from '@/lib/tokens/access'
import { disabled, guarded } from '@/lib/http/route'
import { handleTotals } from '@/lib/totals/handler'

/** Daily totals per device for a personal access token. */
export function GET(request: Request) {
  return guarded(async () => {
    const api = personalApi()
    if (api === null) return disabled()
    return handleTotals(request, {
      authenticate: (bearer) => authenticatePersonalToken(api.tokens, bearer, new Date()),
      limiter: api.limiter,
      source: api.source,
      now: () => new Date(),
    })
  })
}
