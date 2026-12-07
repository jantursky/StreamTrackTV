import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { parseRows, unwrap } from '../supabase/query'
import type { TrashPorts } from './trash'

export const CAPTURE_BUCKET = 'captures'

const trashRow = z.object({ image_path: z.string() })

/** The trash queue and the private bucket, through the service role. */
export function supabaseTrashPorts(admin: SupabaseClient): TrashPorts {
  return {
    async pending(limit) {
      const result = await admin
        .from('capture_object_trash')
        .select('image_path')
        .order('created_at', { ascending: true })
        .limit(limit)
      return parseRows(trashRow, result).map((row) => row.image_path)
    },
    async remove(paths) {
      const { error } = await admin.storage.from(CAPTURE_BUCKET).remove(paths)
      if (error) throw new Error(error.message)
    },
    async clear(paths) {
      unwrap(await admin.from('capture_object_trash').delete().in('image_path', paths))
    },
  }
}
