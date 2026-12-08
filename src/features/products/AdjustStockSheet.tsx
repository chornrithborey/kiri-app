import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ADJUST_REASONS,
  adjustDirection,
  adjustStock,
  type AdjustReason,
} from '@/lib/db/commands/products'
import type { LocalProduct } from '@/lib/db/schema'
import { useLocalName } from '@/lib/hooks'
import { addQty, formatQty, parseQty } from '@/lib/qty'
import { qtyDecimals } from './productUtils'

type Direction = 'in' | 'out'

interface AdjustStockSheetProps {
  product: LocalProduct
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Stock adjustment with a reason (FR-S4). Queued through the adjust_stock command. */
export function AdjustStockSheet({ product, open, onOpenChange }: AdjustStockSheetProps) {
  const { t } = useTranslation()
  const localName = useLocalName()
  const [reason, setReason] = useState<AdjustReason>('adjustment')
  const [direction, setDirection] = useState<Direction>('out')
  const [qtyText, setQtyText] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const fixed = adjustDirection(reason)
  const effective: Direction = fixed === 'both' ? direction : fixed
  const qty = parseQty(qtyText) ?? 0
  const signed = effective === 'in' ? qty : -qty
  const after = addQty(product.on_hand, signed)
  const unit = t(`unit.${product.unit}`)
  const noteMissing = reason === 'adjustment' && note.trim() === ''
  const canSave = qty > 0 && after >= 0 && !noteMissing && !saving

  const close = (next: boolean): void => {
    if (!next) {
      setReason('adjustment')
      setDirection('out')
      setQtyText('')
      setNote('')
      setError(null)
    }
    onOpenChange(next)
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await adjustStock({ product_id: product.id, qty: signed, reason, note: note.trim() || null })
      close(false)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : ''
      setError(code === 'insufficient_stock' ? t('errors.insufficient_stock') : t('errors.generic'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={close}
      title={t('stock.adjustTitle')}
      description={localName(product)}
      footer={
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('stock.saveAdjustment')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('stock.reason')}</p>
          <Chips
            label={t('stock.reason')}
            value={reason}
            onChange={setReason}
            options={ADJUST_REASONS.map((r) => ({ value: r, label: t(`stock.reasons.${r}`) }))}
          />
        </div>

        <Chips<Direction>
          variant="segmented"
          label={t('stock.direction')}
          value={effective}
          onChange={setDirection}
          disabled={fixed !== 'both'}
          options={[
            { value: 'out', label: t('stock.remove') },
            { value: 'in', label: t('stock.add') },
          ]}
        />

        <Field
          htmlFor="adjust-qty"
          label={t('products.quantity')}
          error={after < 0 ? t('errors.insufficient_stock') : undefined}
          hint={t('stock.afterAdjust', {
            before: formatQty(product.on_hand),
            after: formatQty(after),
            unit,
          })}
        >
          <NumberField
            id="adjust-qty"
            label={t('products.quantity')}
            value={qtyText}
            onChange={setQtyText}
            maxDecimals={qtyDecimals(product.unit)}
            suffix={unit}
            invalid={after < 0}
            describedBy="adjust-qty-msg"
          />
        </Field>

        <Field
          htmlFor="adjust-note"
          label={t('stock.note')}
          required={reason === 'adjustment'}
          hint={reason === 'adjustment' ? t('stock.noteHint') : undefined}
        >
          <Input
            id="adjust-note"
            value={note}
            maxLength={200}
            autoComplete="off"
            aria-describedby="adjust-note-msg"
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
