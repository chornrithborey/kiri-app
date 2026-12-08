import { Plus, UserRound } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth, usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { PageHeader } from '@/components/PageHeader'
import { Switch } from '@/components/Switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  compareUsers,
  costsAreOptional,
  defaultSeesCosts,
  displayName,
  inviteSchema,
  inviteUser,
  listUsers,
  MIN_PASSWORD,
  needsSetup,
  resetPassword,
  ROLES,
  saveUser,
  userSchema,
  type AppRole,
  type ManagedUser,
  type UserError,
} from './users'

/** Staff accounts: add people, set their role, switch access on and off. Owner only, online. */
export function UsersScreen() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const { canSetRate: isOwner } = usePermissions()
  const [users, setUsers] = useState<ManagedUser[] | null>(null)
  const [loadError, setLoadError] = useState<UserError | null>(null)
  // null = closed; a user = edit it; 'new' = add one.
  const [editing, setEditing] = useState<ManagedUser | 'new' | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const result = await listUsers()
    if (result.ok) {
      setUsers(result.value)
      setLoadError(null)
    } else {
      setLoadError(result.error)
    }
  }, [])

  useEffect(() => {
    if (!isOwner) return
    // Fetch on open; the list is not cached on the device.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [isOwner, load])

  if (!isOwner) {
    return (
      <>
        <PageHeader title={t('users.title')} backTo="/settings" />
        <p className="p-6 text-center text-slate-600">{t('users.notAllowed')}</p>
      </>
    )
  }

  const sorted = [...(users ?? [])].sort(compareUsers)
  const close = (changed: boolean): void => {
    setEditing(null)
    if (changed) void load()
  }

  return (
    <>
      <PageHeader title={t('users.title')} backTo="/settings" />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <Button size="lg" className="w-full" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" className="size-5" />
          {t('users.add')}
        </Button>

        {loadError && (
          <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            <p>{t(`users.error.${loadError}`)}</p>
            <Button variant="secondary" className="mt-2" onClick={() => void load()}>
              {t('sync.retry')}
            </Button>
          </div>
        )}
        {users === null && !loadError && (
          <p role="status" className="py-6 text-center text-slate-600">
            {t('common.loading')}
          </p>
        )}

        {sorted.length > 0 && (
          <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm">
            {sorted.map((user) => {
              const setup = needsSetup(user)
              return (
                <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => setEditing(user)}
                    className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left"
                  >
                    <UserRound aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-slate-900">
                        {displayName(user)}
                        {user.id === profile?.id && (
                          <span className="font-normal text-slate-600"> · {t('users.you')}</span>
                        )}
                      </span>
                      <span className="block truncate text-sm text-slate-600">
                        {setup ? (user.email ?? user.phone ?? '') : `${t(`role.${user.role}`)} · ${user.email ?? user.phone ?? ''}`}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-sm font-medium',
                        setup
                          ? 'bg-amber-100 text-amber-900'
                          : user.active
                            ? 'bg-teal-50 text-teal-800'
                            : 'bg-slate-100 text-slate-600',
                      )}
                    >
                      {t(setup ? 'users.needsSetup' : user.active ? 'users.active' : 'users.inactive')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {editing === 'new' && <InviteSheet onClose={close} />}
      {editing && editing !== 'new' && (
        <UserSheet key={editing.id} user={editing} isSelf={editing.id === profile?.id} onClose={close} />
      )}
    </>
  )
}

const roleOptions = (t: (key: string) => string): { value: AppRole; label: string }[] =>
  ROLES.map((value) => ({ value, label: t(`role.${value}`) }))

function ErrorNote({ error }: { error: UserError | null }) {
  const { t } = useTranslation()
  if (!error) return null
  return (
    <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
      {t(`users.error.${error}`)}
    </p>
  )
}

/** Add a person: the owner chooses a first password and hands it over. */
function InviteSheet({ onClose }: { onClose: (changed: boolean) => void }) {
  const { t } = useTranslation()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AppRole>('driver')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<UserError | null>(null)

  const parsed = inviteSchema.safeParse({ email, password, full_name: fullName, role })

  const save = async (): Promise<void> => {
    if (!parsed.success || saving) return
    setSaving(true)
    setError(null)
    const result = await inviteUser(parsed.data)
    setSaving(false)
    if (result.ok) onClose(true)
    else setError(result.error)
  }

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose(false)
      }}
      title={t('users.add')}
      footer={
        <Button size="lg" className="w-full" disabled={!parsed.success || saving} onClick={() => void save()}>
          {t('users.create')}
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
        <Field htmlFor="user-name" label={t('users.name')} required>
          <Input
            id="user-name"
            value={fullName}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setFullName(event.target.value)}
          />
        </Field>
        <Field
          htmlFor="user-email"
          label={t('users.email')}
          required
          error={error === 'email_taken' || error === 'invalid_email' ? t(`users.error.${error}`) : undefined}
        >
          <Input
            id="user-email"
            type="email"
            inputMode="email"
            value={email}
            maxLength={120}
            autoCapitalize="none"
            autoComplete="off"
            aria-describedby="user-email-msg"
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        {/* Shown as plain text: the owner has to read it out or write it down for the person. */}
        <Field
          htmlFor="user-password"
          label={t('users.password')}
          required
          hint={t('users.passwordHint', { count: MIN_PASSWORD })}
        >
          <Input
            id="user-password"
            value={password}
            maxLength={72}
            autoCapitalize="none"
            autoComplete="off"
            aria-describedby="user-password-msg"
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('users.role')}</p>
          <Chips<AppRole> label={t('users.role')} value={role} onChange={setRole} options={roleOptions(t)} />
          <p className="mt-1.5 text-sm text-slate-600">{t(`users.roleHint.${role}`)}</p>
        </div>
        {error !== 'email_taken' && error !== 'invalid_email' && <ErrorNote error={error} />}
      </form>
    </BottomSheet>
  )
}

interface UserSheetProps {
  user: ManagedUser
  isSelf: boolean
  onClose: (changed: boolean) => void
}

/** Edit one account: name, role, cost visibility, access, and a new password. */
function UserSheet({ user, isSelf, onClose }: UserSheetProps) {
  const { t } = useTranslation()
  const setup = needsSetup(user)
  const [fullName, setFullName] = useState(user.full_name)
  const [role, setRole] = useState<AppRole>(user.role)
  const [seesCosts, setSeesCosts] = useState(setup ? defaultSeesCosts(user.role) : user.can_see_costs)
  // Opening an account that waits for setup is the moment to let it in.
  const [active, setActive] = useState(setup ? true : user.active)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<UserError | null>(null)

  const [password, setPassword] = useState('')
  const [passwordState, setPasswordState] = useState<'idle' | 'saving' | 'done'>('idle')
  const [passwordError, setPasswordError] = useState<UserError | null>(null)

  const parsed = userSchema.safeParse({
    id: user.id,
    full_name: fullName,
    role,
    can_see_costs: costsAreOptional(role) ? seesCosts : defaultSeesCosts(role),
    active,
  })

  const changeRole = (next: AppRole): void => {
    setRole(next)
    setSeesCosts(defaultSeesCosts(next))
  }

  const save = async (): Promise<void> => {
    if (!parsed.success || saving) return
    setSaving(true)
    setError(null)
    const result = await saveUser(parsed.data)
    setSaving(false)
    if (result.ok) onClose(true)
    else setError(result.error)
  }

  const savePassword = async (): Promise<void> => {
    setPasswordState('saving')
    setPasswordError(null)
    const result = await resetPassword(user.id, password)
    if (result.ok) {
      setPasswordState('done')
    } else {
      setPasswordState('idle')
      setPasswordError(result.error)
    }
  }

  return (
    <BottomSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose(false)
      }}
      title={t(setup ? 'users.setUp' : 'users.edit')}
      description={user.email ?? user.phone ?? undefined}
      footer={
        <Button size="lg" className="w-full" disabled={!parsed.success || saving} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {setup && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{t('users.setUpHint')}</p>}
        <Field htmlFor="user-name" label={t('users.name')} required>
          <Input
            id="user-name"
            value={fullName}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setFullName(event.target.value)}
          />
        </Field>

        {isSelf ? (
          // The owner cannot demote or lock out their own account.
          <p className="text-sm text-slate-600">{t('users.selfHint')}</p>
        ) : (
          <>
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-700">{t('users.role')}</p>
              <Chips<AppRole> label={t('users.role')} value={role} onChange={changeRole} options={roleOptions(t)} />
              <p className="mt-1.5 text-sm text-slate-600">{t(`users.roleHint.${role}`)}</p>
            </div>
            {costsAreOptional(role) && (
              <Switch
                id="user-costs"
                checked={seesCosts}
                onChange={setSeesCosts}
                label={t('users.seesCosts')}
                description={t('users.seesCostsHint')}
              />
            )}
            <Switch
              id="user-active"
              checked={active}
              onChange={setActive}
              label={t('users.canSignIn')}
              description={t('users.canSignInHint')}
            />
          </>
        )}
        <ErrorNote error={error} />

        {!isSelf && user.email && (
          <section className="border-t border-slate-100 pt-4">
            <Field
              htmlFor="user-new-password"
              label={t('users.newPassword')}
              hint={t('users.passwordHint', { count: MIN_PASSWORD })}
            >
              <Input
                id="user-new-password"
                value={password}
                maxLength={72}
                autoCapitalize="none"
                autoComplete="off"
                aria-describedby="user-new-password-msg"
                onChange={(event) => {
                  setPassword(event.target.value)
                  setPasswordState('idle')
                }}
              />
            </Field>
            <Button
              variant="secondary"
              className="mt-2 w-full"
              disabled={password.length < MIN_PASSWORD || passwordState === 'saving'}
              onClick={() => void savePassword()}
            >
              {t('users.setPassword')}
            </Button>
            {passwordState === 'done' && (
              <p role="status" className="mt-2 text-sm font-medium text-emerald-800">
                {t('users.passwordSet')}
              </p>
            )}
            <div className="mt-2">
              <ErrorNote error={passwordError} />
            </div>
          </section>
        )}
      </div>
    </BottomSheet>
  )
}
