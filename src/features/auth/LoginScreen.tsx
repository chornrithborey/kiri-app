import { zodResolver } from '@hookform/resolvers/zod'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { z } from 'zod'
import { useAuth } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db } from '@/lib/db/schema'
import { setLanguage, type Language } from '@/lib/i18n'
import { isSupabaseConfigured } from '@/lib/supabase'

const loginSchema = z.object({
  email: z.email('auth.emailInvalid'),
  password: z.string().min(1, 'auth.passwordRequired'),
})
type LoginValues = z.infer<typeof loginSchema>

export function LoginScreen() {
  const { t, i18n } = useTranslation()
  const { status, signIn } = useAuth()
  const [failed, setFailed] = useState(false)
  // The session ended (expired, or offline too long) while changes were still waiting.
  const unsynced = useLiveQuery(() => db.outbox.count(), []) ?? 0
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) })

  if (status === 'signedIn' || status === 'inactive') return <Navigate to="/" replace />

  const onSubmit = async (values: LoginValues): Promise<void> => {
    setFailed(false)
    const { error } = await signIn(values.email, values.password)
    if (error) setFailed(true)
  }

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-teal-800">{t('app.name')}</h1>
        <p className="text-slate-600">{t('auth.subtitle')}</p>
      </div>

      <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-4">
        <Field
          htmlFor="email"
          label={t('auth.email')}
          error={errors.email?.message ? t(errors.email.message) : undefined}
        >
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby="email-msg"
            {...register('email')}
          />
        </Field>
        <Field
          htmlFor="password"
          label={t('auth.password')}
          error={errors.password?.message ? t(errors.password.message) : undefined}
        >
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby="password-msg"
            {...register('password')}
          />
        </Field>

        {unsynced > 0 && (
          <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            {t('auth.unsyncedOnDevice', { count: unsynced })}
          </p>
        )}
        {failed && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {t('auth.failed')}
          </p>
        )}
        {!isSupabaseConfigured && (
          <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            {t('auth.notConfigured')}
          </p>
        )}

        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? t('auth.signingIn') : t('auth.signIn')}
        </Button>
      </form>

      <Chips<Language>
        variant="segmented"
        label={t('settings.language')}
        value={i18n.language === 'km' ? 'km' : 'en'}
        onChange={setLanguage}
        options={[
          { value: 'en', label: 'English' },
          { value: 'km', label: 'ខ្មែរ' },
        ]}
      />
    </main>
  )
}
