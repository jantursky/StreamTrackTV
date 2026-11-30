import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { parseRow, unwrap } from '../supabase/query'
import type { PersonalTokenRow, TokenStore } from './personal'

const COLUMNS = 'id, user_id, name, prefix, created_at, last_used_at, revoked_at'

const tokenRow = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  prefix: z.string(),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
})

const toRow = (row: z.infer<typeof tokenRow>): PersonalTokenRow => ({
  id: row.id,
  userId: row.user_id,
  name: row.name,
  prefix: row.prefix,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
  revokedAt: row.revoked_at,
})

/** The owner's tokens, read through their own session. The hash is not selectable there, so it never shows. */
export async function listPersonalTokens(client: SupabaseClient): Promise<PersonalTokenRow[]> {
  const { data, error } = await client
    .from('api_tokens')
    .select(COLUMNS)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return z.array(tokenRow).parse(data).map(toRow)
}

/**
 * Supabase implementation of the personal token store. Runs with the service role, so every query names its
 * owner; the token hash is only compared here and is never selected back out.
 */
export function supabaseTokenStore(admin: SupabaseClient): TokenStore {
  return {
    async findByHash(hash) {
      const row = parseRow(
        tokenRow,
        await admin.from('api_tokens').select(COLUMNS).eq('token_hash', hash).maybeSingle(),
      )
      return row === null ? null : toRow(row)
    },

    async activeCount(userId) {
      const { count, error } = await admin
        .from('api_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .is('revoked_at', null)
      if (error) throw error
      return count ?? 0
    },

    async insert(row) {
      const inserted = parseRow(
        tokenRow,
        await admin
          .from('api_tokens')
          .insert({
            user_id: row.userId,
            name: row.name,
            token_hash: row.hash,
            prefix: row.prefix,
            created_at: row.createdAt,
          })
          .select(COLUMNS)
          .maybeSingle(),
      )
      if (inserted === null) throw new Error('The token could not be stored')
      return toRow(inserted)
    },

    async setLastUsed(tokenId, at) {
      unwrap(await admin.from('api_tokens').update({ last_used_at: at }).eq('id', tokenId))
    },

    async markRevoked(tokenId, at) {
      unwrap(await admin.from('api_tokens').update({ revoked_at: at }).eq('id', tokenId).is('revoked_at', null))
    },

    async recordEvent(event) {
      unwrap(
        await admin.from('api_token_events').insert({
          user_id: event.userId,
          token_id: event.tokenId,
          kind: event.kind,
          at: event.at,
        }),
      )
    },

    async ownedBy(tokenId, userId) {
      const row = parseRow(
        tokenRow,
        await admin.from('api_tokens').select(COLUMNS).eq('id', tokenId).eq('user_id', userId).maybeSingle(),
      )
      return row === null ? null : toRow(row)
    },
  }
}
