import { z } from 'zod'

/**
 * Schemas of the alert settings forms. A checkbox sends `on` when ticked and nothing otherwise; a time field sends
 * `HH:MM` or nothing. Both are checked here before the database sees them.
 */

const checkbox = z
  .string()
  .optional()
  .transform((v) => v === 'on')

const time = z
  .union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)])
  .transform((v) => (v === '' ? null : v))

export const alertsForm = z
  .object({
    goal_reached: checkbox,
    bedtime_screen_on: checkbox,
    wrong_pin: checkbox,
    silent_tv: checkbox,
    email_enabled: checkbox,
    app_names_in_alerts: checkbox,
    quiet_start: time,
    quiet_end: time,
    bedtime_start: time,
    bedtime_end: time,
  })
  .refine((f) => (f.quiet_start === null) === (f.quiet_end === null), { path: ['quiet_end'], message: 'pair' })
  .refine((f) => (f.bedtime_start === null) === (f.bedtime_end === null), { path: ['bedtime_end'], message: 'pair' })
  .refine((f) => !f.bedtime_screen_on || f.bedtime_start !== null, { path: ['bedtime_start'], message: 'needed' })

export const webhookForm = z.object({
  url: z.string().trim().min(1).max(2048),
})
