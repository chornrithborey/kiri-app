import { zodResolver } from '@hookform/resolvers/zod'
import { useLiveQuery } from 'dexie-react-hooks'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { ProvincePicker } from '@/components/ProvincePicker'
import { Switch } from '@/components/Switch'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { upsertCustomer } from '@/lib/db/commands/customers'
import { db, type LocalCustomer } from '@/lib/db/schema'
import { moneyToInput } from '@/lib/money'
import { newId } from '@/lib/utils'
import { customerFormSchema, type CustomerFormInput, type CustomerFormOutput } from './schemas'

/** Route element for /customers/new and /customers/:id. */
export function CustomerScreen() {
  const { t } = useTranslation()
  const { id } = useParams()
  const customer = useLiveQuery(async () => (id ? ((await db.customers.get(id)) ?? null) : null), [id])

  if (id && customer === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (id && customer === null) {
    return (
      <>
        <PageHeader title={t('customers.title')} backTo="/customers" />
        <p className="p-8 text-center text-slate-600">{t('customers.notFound')}</p>
      </>
    )
  }
  return <CustomerForm key={id ?? 'new'} customer={customer ?? null} />
}

function defaults(customer: LocalCustomer | null): CustomerFormInput {
  return {
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    site: customer?.site ?? '',
    province_code: customer?.province_code ?? null,
    credit_limit:
      customer?.credit_limit_cents != null ? moneyToInput(customer.credit_limit_cents, 'USD') : '',
    allow_over_limit: customer?.allow_over_limit ?? false,
    notes: customer?.notes ?? '',
    active: customer?.active ?? true,
  }
}

function CustomerForm({ customer }: { customer: LocalCustomer | null }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { canEditCustomers, canSetCredit } = usePermissions()
  const isNew = customer === null
  const readOnly = !canEditCustomers

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CustomerFormInput, unknown, CustomerFormOutput>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: defaults(customer),
  })
  const message = (key: string | undefined): string | undefined => (key ? t(key) : undefined)

  const onSubmit = async (values: CustomerFormOutput): Promise<void> => {
    await upsertCustomer(
      {
        id: customer?.id ?? newId(),
        name: values.name,
        phone: values.phone || null,
        site: values.site || null,
        province_code: values.province_code,
        notes: values.notes || null,
        active: values.active,
        credit_limit_cents: values.credit_limit,
        allow_over_limit: values.allow_over_limit,
      },
      { canSetCredit },
    )
    void navigate('/customers')
  }

  return (
    <>
      <PageHeader title={isNew ? t('customers.new') : customer.name} backTo="/customers" />
      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="flex flex-col gap-4 p-4"
      >
        <Field htmlFor="name" label={t('customers.name')} required error={message(errors.name?.message)}>
          <Input
            id="name"
            autoComplete="off"
            disabled={readOnly}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby="name-msg"
            {...register('name')}
          />
        </Field>
        <Field htmlFor="phone" label={t('customers.phone')} error={message(errors.phone?.message)}>
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            disabled={readOnly}
            {...register('phone')}
          />
        </Field>
        <Field htmlFor="site" label={t('customers.site')} error={message(errors.site?.message)}>
          <Input id="site" autoComplete="off" disabled={readOnly} {...register('site')} />
        </Field>
        <Field htmlFor="province_code" label={t('customers.province')}>
          <Controller
            control={control}
            name="province_code"
            render={({ field }) => (
              <ProvincePicker
                id="province_code"
                value={field.value}
                onChange={field.onChange}
                disabled={readOnly}
              />
            )}
          />
        </Field>

        {/* Credit limit (decision D7): set by owner/office; others see it read-only. */}
        <fieldset className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <legend className="px-1 text-sm font-semibold text-slate-700">{t('customers.credit')}</legend>
          <Field
            htmlFor="credit_limit"
            label={t('customers.creditLimit')}
            hint={canSetCredit ? t('customers.creditLimitHint') : t('customers.creditOwnerOnly')}
            error={message(errors.credit_limit?.message)}
          >
            <Controller
              control={control}
              name="credit_limit"
              render={({ field }) => (
                <NumberField
                  id="credit_limit"
                  label={t('customers.creditLimit')}
                  value={field.value}
                  onChange={field.onChange}
                  maxDecimals={2}
                  prefix="$"
                  placeholder={t('customers.noLimit')}
                  quickValues={['500', '1000', '2000', '5000']}
                  disabled={!canSetCredit}
                  invalid={Boolean(errors.credit_limit)}
                  describedBy="credit_limit-msg"
                />
              )}
            />
          </Field>
          <Controller
            control={control}
            name="allow_over_limit"
            render={({ field }) => (
              <Switch
                id="allow_over_limit"
                checked={field.value}
                onChange={field.onChange}
                disabled={!canSetCredit}
                label={t('customers.allowOverLimit')}
                description={t('customers.allowOverLimitHint')}
              />
            )}
          />
        </fieldset>

        <Field htmlFor="notes" label={t('customers.notes')} error={message(errors.notes?.message)}>
          <Textarea id="notes" disabled={readOnly} {...register('notes')} />
        </Field>

        <Controller
          control={control}
          name="active"
          render={({ field }) => (
            <Switch
              id="active"
              checked={field.value}
              onChange={field.onChange}
              disabled={readOnly}
              label={t('customers.active')}
              description={t('customers.activeHint')}
            />
          )}
        />

        {!readOnly && (
          <Button type="submit" size="lg" disabled={isSubmitting}>
            {isNew ? t('customers.create') : t('common.save')}
          </Button>
        )}
      </form>
    </>
  )
}
