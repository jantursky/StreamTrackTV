import { z } from 'zod'

/** The part of a PostgREST response we rely on; rows are validated with zod before use. */
export interface QueryResult {
  data: unknown
  error: { message: string } | null
}

export function unwrap(result: QueryResult): unknown {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

export function parseRows<T>(schema: z.ZodType<T>, result: QueryResult): T[] {
  return z.array(schema).parse(unwrap(result) ?? [])
}

export function parseRow<T>(schema: z.ZodType<T>, result: QueryResult): T | null {
  const data = unwrap(result)
  return data === null ? null : schema.parse(data)
}

/** PostgREST caps responses (1000 rows by default), so long ranges are read page by page. */
const PAGE_SIZE = 1000

/** Pages after the first that are requested at once. Higher would strain PostgREST's connection pool. */
const PARALLEL_PAGES = 6

/**
 * Reads every row of a bucket query. The first page answers whether there is more; the rest are requested in
 * groups of [PARALLEL_PAGES] at once, and the groups are concatenated in page order so rows keep their key order.
 * Reading stops at the first short page. A group may ask for pages past the end, which come back empty.
 */
export async function fetchAllRows<T>(
  schema: z.ZodType<T>,
  page: (from: number, to: number) => PromiseLike<QueryResult>,
): Promise<T[]> {
  const first = parseRows(schema, await page(0, PAGE_SIZE - 1))
  if (first.length < PAGE_SIZE) return first
  const rows: T[] = [...first]
  for (let start = 1; ; start += PARALLEL_PAGES) {
    const group = await Promise.all(
      Array.from({ length: PARALLEL_PAGES }, (_, i) => {
        const from = (start + i) * PAGE_SIZE
        return page(from, from + PAGE_SIZE - 1).then((result) => parseRows(schema, result))
      }),
    )
    for (const batch of group) {
      rows.push(...batch)
      if (batch.length < PAGE_SIZE) return rows
    }
  }
}
