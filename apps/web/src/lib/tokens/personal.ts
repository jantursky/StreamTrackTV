import { generateToken, sha256 } from '../security/tokens'

/** Personal tokens start with this, so a leaked value is told apart from a TV's device token. */
export const TOKEN_PREFIX = 'stp_'
/** Characters of the token shown in the list; enough to tell tokens apart, not enough to use one. */
export const PREFIX_LENGTH = 8
export const MAX_ACTIVE_TOKENS = 10
/** `last_used_at` is written at most once a minute, so a busy script does not write on every call. */
export const LAST_USED_THROTTLE_MS = 60_000
/** A "used" event is written when the token was last used more than a day ago, so the audit stays readable. */
export const USED_EVENT_GAP_MS = 24 * 3_600_000

export interface PersonalTokenRow {
  id: string
  userId: string
  name: string
  prefix: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

export type TokenEventKind = 'created' | 'used' | 'revoked'

/** What the token code needs from the database; the Supabase adapter and the test fake both implement it. */
export interface TokenStore {
  findByHash(hash: string): Promise<PersonalTokenRow | null>
  activeCount(userId: string): Promise<number>
  insert(row: {
    userId: string
    name: string
    hash: string
    prefix: string
    createdAt: string
  }): Promise<PersonalTokenRow>
  setLastUsed(tokenId: string, at: string): Promise<void>
  markRevoked(tokenId: string, at: string): Promise<void>
  recordEvent(event: { userId: string; tokenId: string; kind: TokenEventKind; at: string }): Promise<void>
  /** Token of this owner with this id, or `null` for another owner's token. */
  ownedBy(tokenId: string, userId: string): Promise<PersonalTokenRow | null>
}

export function isPersonalToken(value: string): boolean {
  return value.startsWith(TOKEN_PREFIX)
}

/** A new token value: shown once to the owner, and afterwards only its hash and prefix exist. */
export function newPersonalToken(): { token: string; prefix: string; hash: string } {
  const token = `${TOKEN_PREFIX}${generateToken()}`
  return { token, prefix: token.slice(0, PREFIX_LENGTH), hash: sha256(token) }
}

export type CreateResult = { status: 'created'; token: string; row: PersonalTokenRow } | { status: 'limit_reached' }

export async function createPersonalToken(
  store: TokenStore,
  userId: string,
  name: string,
  now: Date,
): Promise<CreateResult> {
  if ((await store.activeCount(userId)) >= MAX_ACTIVE_TOKENS) return { status: 'limit_reached' }
  const { token, prefix, hash } = newPersonalToken()
  const at = now.toISOString()
  const row = await store.insert({ userId, name, hash, prefix, createdAt: at })
  await store.recordEvent({ userId, tokenId: row.id, kind: 'created', at })
  return { status: 'created', token, row }
}

export async function revokePersonalToken(
  store: TokenStore,
  userId: string,
  tokenId: string,
  now: Date,
): Promise<'revoked' | 'not_found'> {
  const row = await store.ownedBy(tokenId, userId)
  if (row === null) return 'not_found'
  if (row.revokedAt !== null) return 'revoked'
  const at = now.toISOString()
  await store.markRevoked(tokenId, at)
  await store.recordEvent({ userId, tokenId, kind: 'revoked', at })
  return 'revoked'
}

/**
 * Resolves a bearer value to its owner. Revoked and unknown values give `null`, and so does a device token,
 * because its hash is never stored in this table.
 */
export async function authenticatePersonalToken(
  store: TokenStore,
  value: string,
  now: Date,
): Promise<{ userId: string; tokenId: string } | null> {
  if (!isPersonalToken(value)) return null
  const row = await store.findByHash(sha256(value))
  if (row === null) return null
  if (row.revokedAt !== null) return null

  const last = row.lastUsedAt ? Date.parse(row.lastUsedAt) : null
  if (last === null || now.getTime() - last >= LAST_USED_THROTTLE_MS) {
    const at = now.toISOString()
    await store.setLastUsed(row.id, at)
    if (last === null || now.getTime() - last >= USED_EVENT_GAP_MS) {
      await store.recordEvent({ userId: row.userId, tokenId: row.id, kind: 'used', at })
    }
  }
  return { userId: row.userId, tokenId: row.id }
}
