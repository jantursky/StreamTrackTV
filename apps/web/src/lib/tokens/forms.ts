import { z } from 'zod'

export const tokenForm = z.object({
  name: z.string().trim().min(1).max(60),
})

export const tokenIdForm = z.object({ id: z.uuid() })
