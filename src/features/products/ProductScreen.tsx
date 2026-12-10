import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { MoneyText } from '@/components/MoneyText'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { Switch } from '@/components/Switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { upsertProduct } from '@/lib/db/commands/products'
import { db, PRODUCT_CATEGORIES, PRODUCT_UNITS, type LocalProduct } from '@/lib/db/schema'
import { useLocalRecord, useSettings } from '@/lib/hooks'
import { formatPercentBps, moneyToInput, unitCostToCents } from '@/lib/money'
import { formatQty, qtyToInput } from '@/lib/qty'
import { fold } from '@/lib/search'
import { cn, newId } from '@/lib/utils'
import { AdjustStockSheet } from './AdjustStockSheet'
import { StatusBadge } from './ProductList'
import { canAdjustStock, isMarginLow, productMarginBps, productStatus, qtyDecimals } from './productUtils'
import { productFormSchema, type ProductFormInput, type ProductFormOutput } from './schemas'
import { SupplierSelect } from './SupplierSelect'

/** Route element for /stock/new and /stock/:id. */
export function ProductScreen() {
  const { t } = useTranslation()
  const { id } = useParams()
  // undefined = still loading, null = not found
  const product = useLocalRecord(db.products, id)

  if (id && product === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (id && product === null) {
    return (
      <>
        <PageHeader title={t('products.title')} backTo="/stock" />
        <p className="p-8 text-center text-slate-600">{t('products.notFound')}</p>
      </>
    )
  }
  return <ProductForm key={id ?? 'new'} product={product ?? null} />
}

function defaults(product: LocalProduct | null): ProductFormInput {
  return {
    name_en: product?.name_en ?? '',
    name_km: product?.name_km ?? '',
    sku: product?.sku ?? '',
    category: product?.category ?? 'cement',
    unit: product?.unit ?? 'bag',
    sell_price: product ? moneyToInput(product.sell_price_cents, 'USD') : '',
    last_buy_cost: product?.last_buy_cost != null ? String(product.last_buy_cost) : '',
    reorder_level: product ? qtyToInput(product.reorder_level) : '',
    weight_kg: product ? qtyToInput(product.weight_kg) : '',
    default_supplier_id: product?.default_supplier_id ?? null,
    active: product?.active ?? true,
    allow_sell_without_stock: product?.allow_sell_without_stock ?? false,
    opening_qty: '',
  }
}

function StockSummary({ product }: { product: LocalProduct }) {
  const { t } = useTranslation()
  const { role, canSeeCosts, canManagePurchasing } = usePermissions()
  const settings = useSettings()
  const [adjusting, setAdjusting] = useState(false)
  const unit = t(`unit.${product.unit}`)
  const bps = productMarginBps(product)

  const cell = (label: string, value: string, strong = false) => (
    <div className="flex-1 rounded-xl bg-white p-3 text-center">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className={cn('text-xl tabular-nums', strong ? 'font-bold text-slate-900' : 'font-semibold text-slate-800')}>
        {value}
      </dd>
    </div>
  )

  return (
    <section aria-label={t('stock.title')} className="flex flex-col gap-3 bg-slate-100 p-4">
      <div className="flex items-center gap-2">
        <StatusBadge status={productStatus(product)} />
        <span className="text-sm text-slate-600">
          {t('products.reorderAt', { qty: formatQty(product.reorder_level), unit })}
        </span>
      </div>
      {/* FR-S2: on hand, reserved and available are all shown. */}
      <dl className="flex gap-2">
        {cell(t('products.onHand'), formatQty(product.on_hand))}
        {cell(t('products.reserved'), formatQty(product.reserved))}
        {cell(t('products.available'), formatQty(product.available), true)}
      </dl>
      {canSeeCosts && product.avg_cost != null && (
        <p className="text-sm text-slate-700">
          {t('products.avgCost')}:{' '}
          <MoneyText
            money={{ amountMinor: unitCostToCents(product.avg_cost), currency: 'USD' }}
            className="font-semibold"
          />
          {bps != null && (
            <>
              {' · '}
              {t('products.margin')}:{' '}
              <span className={cn('font-semibold tabular-nums', isMarginLow(bps, settings) && 'text-red-700')}>
                {formatPercentBps(bps)}
              </span>
            </>
          )}
        </p>
      )}
      {canAdjustStock(role, settings) && (
        <>
          <Button variant="secondary" onClick={() => setAdjusting(true)}>
            {t('stock.adjust')}
          </Button>
          <AdjustStockSheet product={product} open={adjusting} onOpenChange={setAdjusting} />
        </>
      )}
      {canManagePurchasing && product.active && (
        // FR-PO5: a new purchase order pre-filled with this product and its suggested quantity.
        <Link
          to={`/purchasing/new?product=${product.id}`}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-900 hover:bg-slate-100"
        >
          {t('purchasing.reorder')}
        </Link>
      )}
    </section>
  )
}

function ProductForm({ product }: { product: LocalProduct | null }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { canEditProducts, canSeeCosts } = usePermissions()
  const isNew = product === null
  const readOnly = !canEditProducts

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProductFormInput, unknown, ProductFormOutput>({
    resolver: zodResolver(productFormSchema),
    defaultValues: defaults(product),
  })
  const unit = useWatch({ control, name: 'unit' })
  const unitLabel = t(`unit.${unit}`)
  const message = (key: string | undefined): string | undefined => (key ? t(key) : undefined)

  const onSubmit = async (values: ProductFormOutput): Promise<void> => {
    const id = product?.id ?? newId()
    // FR-P2: names are unique, case-insensitive. Checked here against the local cache and
    // again by the server.
    const others = await db.products.filter((p) => p.id !== id).toArray()
    if (others.some((p) => fold(p.name_en) === fold(values.name_en))) {
      setError('name_en', { message: 'products.nameTaken' }, { shouldFocus: true })
      return
    }
    if (values.sku !== '' && others.some((p) => p.sku != null && fold(p.sku) === fold(values.sku))) {
      setError('sku', { message: 'products.skuTaken' }, { shouldFocus: true })
      return
    }

    await upsertProduct({
      id,
      sku: values.sku || null,
      name_en: values.name_en,
      name_km: values.name_km || null,
      category: values.category,
      unit: values.unit,
      sell_price_cents: values.sell_price,
      last_buy_cost: canSeeCosts ? (values.last_buy_cost ?? 0) : null,
      reorder_level: values.reorder_level,
      weight_kg: values.weight_kg,
      default_supplier_id: values.default_supplier_id,
      active: values.active,
      allow_sell_without_stock: values.allow_sell_without_stock,
      opening_qty: isNew ? values.opening_qty : 0,
    })
    void navigate('/stock')
  }

  return (
    <>
      <PageHeader title={isNew ? t('products.new') : product.name_en} backTo="/stock" />
      {product && <StockSummary product={product} />}

      <form
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        noValidate
        className="flex flex-col gap-4 p-4"
      >
        <Field htmlFor="name_en" label={t('products.nameEn')} required error={message(errors.name_en?.message)}>
          <Input
            id="name_en"
            autoComplete="off"
            disabled={readOnly}
            aria-invalid={errors.name_en ? true : undefined}
            aria-describedby="name_en-msg"
            {...register('name_en')}
          />
        </Field>
        <Field htmlFor="name_km" label={t('products.nameKm')} error={message(errors.name_km?.message)}>
          <Input id="name_km" lang="km" autoComplete="off" disabled={readOnly} {...register('name_km')} />
        </Field>
        <Field htmlFor="sku" label={t('products.sku')} error={message(errors.sku?.message)}>
          <Input
            id="sku"
            autoComplete="off"
            autoCapitalize="characters"
            disabled={readOnly}
            aria-invalid={errors.sku ? true : undefined}
            aria-describedby="sku-msg"
            {...register('sku')}
          />
        </Field>

        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('products.category')}</p>
          <Controller
            control={control}
            name="category"
            render={({ field }) => (
              <Chips
                label={t('products.category')}
                value={field.value}
                onChange={field.onChange}
                disabled={readOnly}
                options={PRODUCT_CATEGORIES.map((c) => ({ value: c, label: t(`category.${c}`) }))}
              />
            )}
          />
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('products.unit')}</p>
          <Controller
            control={control}
            name="unit"
            render={({ field }) => (
              <Chips
                label={t('products.unit')}
                value={field.value}
                onChange={field.onChange}
                disabled={readOnly}
                options={PRODUCT_UNITS.map((u) => ({ value: u, label: t(`unit.${u}`) }))}
              />
            )}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field
            htmlFor="sell_price"
            label={t('products.sellPrice')}
            required
            error={message(errors.sell_price?.message)}
          >
            <Controller
              control={control}
              name="sell_price"
              render={({ field }) => (
                <NumberField
                  id="sell_price"
                  label={t('products.sellPrice')}
                  value={field.value}
                  onChange={field.onChange}
                  maxDecimals={2}
                  prefix="$"
                  placeholder="0.00"
                  disabled={readOnly}
                  invalid={Boolean(errors.sell_price)}
                  describedBy="sell_price-msg"
                />
              )}
            />
          </Field>
          {canSeeCosts && (
            <Field
              htmlFor="last_buy_cost"
              label={t('products.lastBuyCost')}
              error={message(errors.last_buy_cost?.message)}
            >
              <Controller
                control={control}
                name="last_buy_cost"
                render={({ field }) => (
                  <NumberField
                    id="last_buy_cost"
                    label={t('products.lastBuyCost')}
                    value={field.value}
                    onChange={field.onChange}
                    maxDecimals={4}
                    prefix="$"
                    placeholder="0.00"
                    disabled={readOnly}
                    invalid={Boolean(errors.last_buy_cost)}
                    describedBy="last_buy_cost-msg"
                  />
                )}
              />
            </Field>
          )}
          <Field
            htmlFor="weight_kg"
            label={t('products.weight')}
            required
            hint={t('products.weightHint', { unit: unitLabel })}
            error={message(errors.weight_kg?.message)}
          >
            <Controller
              control={control}
              name="weight_kg"
              render={({ field }) => (
                <NumberField
                  id="weight_kg"
                  label={t('products.weight')}
                  value={field.value}
                  onChange={field.onChange}
                  maxDecimals={3}
                  suffix="kg"
                  disabled={readOnly}
                  invalid={Boolean(errors.weight_kg)}
                  describedBy="weight_kg-msg"
                />
              )}
            />
          </Field>
          <Field
            htmlFor="reorder_level"
            label={t('products.reorderLevel')}
            error={message(errors.reorder_level?.message)}
          >
            <Controller
              control={control}
              name="reorder_level"
              render={({ field }) => (
                <NumberField
                  id="reorder_level"
                  label={t('products.reorderLevel')}
                  value={field.value}
                  onChange={field.onChange}
                  maxDecimals={qtyDecimals(unit)}
                  suffix={unitLabel}
                  disabled={readOnly}
                  invalid={Boolean(errors.reorder_level)}
                  describedBy="reorder_level-msg"
                />
              )}
            />
          </Field>
        </div>

        {isNew && (
          <Field
            htmlFor="opening_qty"
            label={t('products.openingStock')}
            hint={t('products.openingHint')}
            error={message(errors.opening_qty?.message)}
          >
            <Controller
              control={control}
              name="opening_qty"
              render={({ field }) => (
                <NumberField
                  id="opening_qty"
                  label={t('products.openingStock')}
                  value={field.value}
                  onChange={field.onChange}
                  maxDecimals={qtyDecimals(unit)}
                  suffix={unitLabel}
                  invalid={Boolean(errors.opening_qty)}
                  describedBy="opening_qty-msg"
                />
              )}
            />
          </Field>
        )}

        <Field htmlFor="default_supplier_id" label={t('products.defaultSupplier')}>
          <Controller
            control={control}
            name="default_supplier_id"
            render={({ field }) => (
              <SupplierSelect
                id="default_supplier_id"
                value={field.value}
                onChange={field.onChange}
                disabled={readOnly}
              />
            )}
          />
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
              label={t('products.active')}
              description={t('products.activeHint')}
            />
          )}
        />

        <Controller
          control={control}
          name="allow_sell_without_stock"
          render={({ field }) => (
            <Switch
              id="allow_sell_without_stock"
              checked={field.value}
              onChange={field.onChange}
              disabled={readOnly}
              label={t('products.sellWithoutStock')}
              description={t('products.sellWithoutStockHint')}
            />
          )}
        />

        {!readOnly && (
          <Button type="submit" size="lg" disabled={isSubmitting}>
            {isNew ? t('products.create') : t('common.save')}
          </Button>
        )}
      </form>
    </>
  )
}
