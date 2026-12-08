import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, Truck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { Field } from '@/components/Field'
import { PageHeader } from '@/components/PageHeader'
import { Switch } from '@/components/Switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db, type LocalTruck } from '@/lib/db/schema'
import { cn, newId } from '@/lib/utils'
import { compareTrucks, saveTruck, truckSchema, type TruckError } from './trucks'

/** Trucks the office can put on a delivery (FR-D1). Owner and office only. */
export function TrucksScreen() {
  const { t } = useTranslation()
  const { canPlanDeliveries } = usePermissions()
  const trucks = useLiveQuery(() => db.trucks.toArray())
  // null = closed; a truck = edit it; 'new' = add one.
  const [editing, setEditing] = useState<LocalTruck | 'new' | null>(null)

  if (!canPlanDeliveries) {
    return (
      <>
        <PageHeader title={t('trucks.title')} backTo="/settings" />
        <p className="p-6 text-center text-slate-600">{t('trucks.notAllowed')}</p>
      </>
    )
  }

  const sorted = [...(trucks ?? [])].sort(compareTrucks)

  return (
    <>
      <PageHeader title={t('trucks.title')} backTo="/settings" />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <Button size="lg" className="w-full" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" className="size-5" />
          {t('trucks.add')}
        </Button>

        {trucks && sorted.length === 0 && <p className="py-6 text-center text-slate-600">{t('trucks.empty')}</p>}

        {sorted.length > 0 && (
          <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm">
            {sorted.map((truck) => (
              <li key={truck.id}>
                <button
                  type="button"
                  onClick={() => setEditing(truck)}
                  className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left"
                >
                  <Truck aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold text-slate-900">{truck.plate}</span>
                    {truck.label && <span className="block truncate text-sm text-slate-600">{truck.label}</span>}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-sm font-medium',
                      truck.active ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    {t(truck.active ? 'trucks.inUse' : 'trucks.notInUse')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <TruckSheet
          key={editing === 'new' ? 'new' : editing.id}
          truck={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

function TruckSheet({ truck, onClose }: { truck: LocalTruck | null; onClose: () => void }) {
  const { t } = useTranslation()
  const [plate, setPlate] = useState(truck?.plate ?? '')
  const [label, setLabel] = useState(truck?.label ?? '')
  const [active, setActive] = useState(truck?.active ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<TruckError | null>(null)

  const [id] = useState(() => truck?.id ?? newId())
  const parsed = truckSchema.safeParse({ id, plate, label, active })

  const save = async (): Promise<void> => {
    if (!parsed.success) return
    setSaving(true)
    setError(null)
    const result = await saveTruck(parsed.data)
    setSaving(false)
    if (result.ok) onClose()
    else setError(result.error)
  }

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t(truck ? 'trucks.edit' : 'trucks.add')}
      footer={
        <Button size="lg" className="w-full" disabled={!parsed.success || saving} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <Field
          htmlFor="truck-plate"
          label={t('trucks.plate')}
          required
          error={error === 'plate_taken' ? t('trucks.error.plate_taken') : undefined}
        >
          <Input
            id="truck-plate"
            value={plate}
            maxLength={20}
            autoCapitalize="characters"
            autoComplete="off"
            aria-invalid={error === 'plate_taken' || undefined}
            aria-describedby="truck-plate-msg"
            placeholder="PP 3A-1234"
            onChange={(event) => setPlate(event.target.value)}
          />
        </Field>
        <Field htmlFor="truck-label" label={`${t('trucks.label')} ${t('common.optional')}`} hint={t('trucks.labelHint')}>
          <Input
            id="truck-label"
            value={label}
            maxLength={40}
            autoComplete="off"
            aria-describedby="truck-label-msg"
            onChange={(event) => setLabel(event.target.value)}
          />
        </Field>
        {truck && (
          <Switch
            id="truck-active"
            checked={active}
            onChange={setActive}
            label={t('trucks.inUse')}
            description={t('trucks.inUseHint')}
          />
        )}
        {error && error !== 'plate_taken' && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {t(`trucks.error.${error}`)}
          </p>
        )}
      </form>
    </BottomSheet>
  )
}
