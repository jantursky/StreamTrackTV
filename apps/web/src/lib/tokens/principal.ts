import type { DashboardSource } from '../data/source'
import { bearerToken } from '../security/tokens'

/** Whose data a request may read, and the source that reads it. */
export interface Principal {
  userId: string
  source: DashboardSource
}

/**
 * The session comes first, as before. A personal access token is only tried when there is no session, so a
 * signed-in browser never changes meaning. A device token in the header resolves to nothing here.
 */
export async function pickPrincipal(
  request: Request,
  via: {
    session(): Promise<Principal | null>
    token(bearer: string): Promise<Principal | null>
  },
): Promise<Principal | null> {
  const session = await via.session()
  if (session !== null) return session
  const bearer = bearerToken(request.headers.get('authorization'))
  return bearer === null ? null : via.token(bearer)
}
