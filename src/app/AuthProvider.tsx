import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { clearLocalData, db } from '@/lib/db/schema'
import { supabase } from '@/lib/supabase'
import { AuthContext, type AuthContextValue, type AuthStatus, type Profile } from './auth-context'

const PROFILE_KEY = 'kiri.profile'
const USER_META_KEY = 'userId'

function readCachedProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    return raw ? (JSON.parse(raw) as Profile) : null
  } catch {
    return null
  }
}

function cacheProfile(profile: Profile | null): void {
  try {
    if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile))
    else localStorage.removeItem(PROFILE_KEY)
  } catch {
    // storage unavailable: the app still works online
  }
}

/** The local cache belongs to one user. Wipe it when someone else signs in. */
async function claimLocalData(userId: string): Promise<void> {
  const owner = await db.meta.get(USER_META_KEY)
  if (owner && owner.value !== userId) await clearLocalData()
  await db.meta.put({ key: USER_META_KEY, value: userId })
}

interface State {
  status: AuthStatus
  profile: Profile | null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading', profile: null })

  const loadProfile = useCallback(async (userId: string): Promise<void> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, can_see_costs, active')
      .eq('id', userId)
      .maybeSingle()

    let profile: Profile | null = data
    if (error || !profile) {
      // Offline (or the request failed): fall back to the profile cached at the last sign-in.
      const cached = readCachedProfile()
      profile = cached && cached.id === userId ? cached : null
    }
    if (!profile) {
      setState({ status: 'signedOut', profile: null })
      return
    }
    cacheProfile(profile)
    if (!profile.active) {
      setState({ status: 'inactive', profile })
      return
    }
    await claimLocalData(profile.id)
    setState({ status: 'signedIn', profile })
  }, [])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // Never await Supabase calls inside this callback (it holds the auth lock): defer them.
      setTimeout(() => {
        if (session) {
          if (event === 'TOKEN_REFRESHED') return
          void loadProfile(session.user.id)
          return
        }
        // No session. If we are offline and this device has a cached profile, keep working
        // from local data; commands queue in the outbox until the user signs in again.
        const cached = readCachedProfile()
        if (event === 'INITIAL_SESSION' && cached?.active && !navigator.onLine) {
          setState({ status: 'signedIn', profile: cached })
        } else {
          setState({ status: 'signedOut', profile: null })
        }
      }, 0)
    })
    return () => data.subscription.unsubscribe()
  }, [loadProfile])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      async signIn(email, password) {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        return { error: error ? error.message : null }
      },
      async signOut() {
        await supabase.auth.signOut({ scope: 'local' })
        cacheProfile(null)
        await clearLocalData()
        setState({ status: 'signedOut', profile: null })
      },
    }),
    [state],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
