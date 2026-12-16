import { Check } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { markNotDelivered, type Actor } from '@/lib/db/commands/deliveries'
import { FAILURE_REASONS, type FailureCause, type FailureOutcome } from '@/lib/db/schema'
import { cn, newId } from '@/lib/utils'

interface NotDeliveredSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  deliveryId: string
  customerName: string
  /** The customer's orders still on the truck. */
  orders: readonly { invoiceId: string; number: string; items: string }[]
  actor: Actor & { name?: string | null }
}

/** Why an order was not dropped off and what happens next (FR-D14). Works offline. */
export function NotDeliveredSheet({
  open,
  onOpenChange,
  deliveryId,
  customerName,
  orders,
  actor,
}: NotDeliveredSheetProps) {
  const { t } = useTranslation()
  // With several orders the user says which ones; with one there is nothing to choose.
  const [selected, setSelected] = useState<string[]>(orders.map((order) => order.invoiceId))
  // No default: "cancelled" and "later" lead to different things.
  const [outcome, setOutcome] = useState<FailureOutcome | null>(null)
  const [reason, setReason] = useState<FailureCause | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const noteMissing = reason === 'other' && note.trim() === ''
  const canSave = selected.length > 0 && outcome != null && reason != null && !noteMissing && !saving

  const save = async (): Promise<void> => {
    if (outcome == null || reason == null) return
    setSaving(true)
    setError(null)
    try {
      for (const invoiceId of selected) {
        await markNotDelivered(
          {
            id: newId(),
            delivery_id: deliveryId,
            invoice_id: invoiceId,
            outcome,
            reason,
            note: note.trim() || null,
          },
          actor,
        )
      }
      onOpenChange(false)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    } finally {
      setSaving(false)
    }
  }

  const heading = 'mb-1.5 text-sm font-medium text-slate-700'
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('notDelivered.title')}
      description={customerName}
      footer={
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('notDelivered.save')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {orders.length > 1 ? (
          <fieldset>
            <legend className={heading}>{t('notDelivered.whichOrders')}</legend>
            <div className="flex flex-col gap-2">
              {orders.map((order) => {
                const checked = selected.includes(order.invoiceId)
                return (
                  <button
                    key={order.invoiceId}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() =>
                      setSelected(
                        checked ? selected.filter((id) => id !== order.invoiceId) : [...selected, order.invoiceId],
                      )
                    }
                    className={cn(
                      'flex min-h-14 w-full items-start gap-3 rounded-2xl border-2 p-3 text-left',
                      checked ? 'border-teal-700 bg-teal-50' : 'border-slate-200 bg-white',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border-2',
                        checked ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-400 bg-white',
                      )}
                    >
                      {checked && <Check className="size-4" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-base font-semibold text-slate-900">{order.number}</span>
                      <span className="block text-sm text-slate-600">{order.items}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>
        ) : (
          orders[0] && (
            <p className="text-base text-slate-700">
              <b className="font-semibold text-slate-900">{orders[0].number}</b> · {orders[0].items}
            </p>
          )
        )}

        <div>
          <p className={heading}>{t('notDelivered.outcomeLabel')}</p>
          <Chips<FailureOutcome>
            label={t('notDelivered.outcomeLabel')}
            value={outcome}
            onChange={setOutcome}
            options={[
              { value: 'retry', label: t('notDelivered.outcome.retry') },
              { value: 'cancelled', label: t('notDelivered.outcome.cancelled') },
            ]}
          />
          <p aria-live="polite" className="mt-2 text-sm text-slate-600">
            {outcome != null && t(`notDelivered.outcomeHint.${outcome}`)}
          </p>
        </div>

        <div>
          <p className={heading}>{t('notDelivered.reasonLabel')}</p>
          <Chips<FailureCause>
            label={t('notDelivered.reasonLabel')}
            value={reason}
            onChange={setReason}
            options={FAILURE_REASONS.map((value) => ({ value, label: t(`notDelivered.reason.${value}`) }))}
          />
        </div>

        <Field htmlFor="not-delivered-note" label={t('notDelivered.note')} required={reason === 'other'}>
          <Input
            id="not-delivered-note"
            value={note}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  )
}
