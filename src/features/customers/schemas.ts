import { z } from 'zod'
import { parseMoneyInput } from '@/lib/money'

/** Blank = no limit (FR-C5). Otherwise USD → cents. Messages are i18n keys. */
const optionalUsd = z.string().transform((text, ctx) => {
  if (text.trim() === '') return null
  const cents = parseMoneyInput(text, 'USD')
  if (cents == null) {
    ctx.addIssue({ code: 'custom', message: 'validation.amount' })
    return z.NEVER
  }
  return cents
})

export const customerFormSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(120, 'validation.tooLong'),
  phone: z.string().trim().max(40, 'validation.tooLong'),
  site: z.string().trim().max(200, 'validation.tooLong'),
  province_code: z.string().nullable(),
  credit_limit: optionalUsd,
  allow_over_limit: z.boolean(),
  notes: z.string().trim().max(500, 'validation.tooLong'),
  active: z.boolean(),
})

export type CustomerFormInput = z.input<typeof customerFormSchema>
export type CustomerFormOutput = z.output<typeof customerFormSchema>
