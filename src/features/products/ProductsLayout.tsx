import { useLiveQuery } from 'dexie-react-hooks'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useMatch, useParams, useSearchParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { Chips, type ChipOption } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { SearchInput } from '@/components/SearchInput'
import { db, PRODUCT_CATEGORIES, type ProductCategory } from '@/lib/db/schema'
import { useIsDesktop } from '@/lib/hooks'
import { searchProducts } from '@/lib/search'
import { ProductList } from './ProductList'
import { productStatus } from './productUtils'

type CategoryFilter = 'all' | ProductCategory
type StatusFilter = 'all' | 'low' | 'inactive'

/** Products & stock (FR-P5): list with search and filters; the editor opens beside it on desktop. */
export function ProductsLayout() {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const { canEditProducts, canSeeCosts } = usePermissions()
  const onList = useMatch('/stock') != null
  const { id: selectedId } = useParams()
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const status: StatusFilter = params.get('status') === 'low' ? 'low' : params.get('status') === 'inactive' ? 'inactive' : 'all'

  const products = useLiveQuery(() => db.products.toArray())

  // Phones show either the list or the product; desktop shows both side by side.
  if (!isDesktop && !onList) return <Outlet />

  const visible = searchProducts(products ?? [], query).filter((product) => {
    if (category !== 'all' && product.category !== category) return false
    const s = productStatus(product)
    if (status === 'low') return s === 'low'
    if (status === 'inactive') return s === 'inactive'
    return true
  })

  const categoryOptions: ChipOption<CategoryFilter>[] = [
    { value: 'all', label: t('common.all') },
    ...PRODUCT_CATEGORIES.map((c) => ({ value: c, label: t(`category.${c}`) })),
  ]
  const statusOptions: ChipOption<StatusFilter>[] = [
    { value: 'all', label: t('common.all') },
    { value: 'low', label: t('products.status.low') },
    { value: 'inactive', label: t('products.status.inactive') },
  ]

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={t('products.title')}
          actions={
            canEditProducts && (
              <Link
                to="/stock/new"
                aria-label={t('products.new')}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-800"
              >
                <Plus aria-hidden="true" className="size-6" />
              </Link>
            )
          }
        />
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-white p-3">
          <SearchInput value={query} onChange={setQuery} label={t('products.search')} />
          <Chips scroll label={t('products.category')} options={categoryOptions} value={category} onChange={setCategory} />
          <Chips
            variant="segmented"
            label={t('products.statusLabel')}
            options={statusOptions}
            value={status}
            onChange={(next) => setParams(next === 'all' ? {} : { status: next }, { replace: true })}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {products === undefined ? (
            <p role="status" className="p-8 text-center text-slate-600">
              {t('common.loading')}
            </p>
          ) : (
            <ProductList products={visible} selectedId={selectedId} showCosts={canSeeCosts} />
          )}
        </div>
      </section>
      {isDesktop && !onList && (
        <aside className="w-[28rem] shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50">
          <Outlet />
        </aside>
      )}
    </div>
  )
}
