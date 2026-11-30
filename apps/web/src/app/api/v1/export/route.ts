import { currentUser } from '@/lib/auth/session'
import { createSupabaseSource } from '@/lib/data/supabase-source'
import { handleExport } from '@/lib/export/handler'
import { guarded } from '@/lib/http/route'
import { createSessionClient } from '@/lib/supabase/server'
import { tokenPrincipal } from '@/lib/tokens/access'
import { pickPrincipal } from '@/lib/tokens/principal'

/**
 * Download of the owner's buckets. A signed-in session reads through the session client, so row level security
 * applies; a personal access token reads through the service role, scoped to its owner in code.
 */
export function GET(request: Request) {
  return guarded(() =>
    handleExport(
      request,
      (req) =>
        pickPrincipal(req, {
          session: async () => {
            const user = await currentUser()
            if (!user) return null
            const client = await createSessionClient()
            return client ? { userId: user.id, source: createSupabaseSource(client, user.id, () => new Date()) } : null
          },
          token: tokenPrincipal,
        }),
      () => new Date(),
    ),
  )
}
