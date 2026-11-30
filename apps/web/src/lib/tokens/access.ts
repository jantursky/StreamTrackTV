import { createSupabaseSource } from '../data/supabase-source'
import { isDemoOnly } from '../env'
import { createAdminClient } from '../supabase/server'
import { supabaseRateLimiter } from '../supabase/stores'
import { authenticatePersonalToken } from './personal'
import type { Principal } from './principal'
import { supabaseTokenStore } from './store'

/**
 * Service-role ports for personal token requests; `null` on a demo-only deployment. Every read goes through
 * `source(userId)`, which scopes the query to that owner in code, because this client bypasses row level security.
 */
export function personalApi() {
  const admin = isDemoOnly() ? null : createAdminClient()
  if (admin === null) return null
  return {
    tokens: supabaseTokenStore(admin),
    limiter: supabaseRateLimiter(admin),
    source: (userId: string) => createSupabaseSource(admin, userId, () => new Date()),
  }
}

/** Resolves a bearer value to the owner's principal; `null` for anything that is not a live personal token. */
export async function tokenPrincipal(bearer: string): Promise<Principal | null> {
  const api = personalApi()
  if (api === null) return null
  const auth = await authenticatePersonalToken(api.tokens, bearer, new Date())
  return auth === null ? null : { userId: auth.userId, source: api.source(auth.userId) }
}
