import { useLiveQuery } from 'dexie-react-hooks'
import { usePermissions } from '@/app/auth-context'
import { loadTrip, type TripData } from '@/lib/db/trips'

/** One trip from the local cache; undefined while loading, null when it is not on this device. */
export function useTrip(id: string | undefined): TripData | null | undefined {
  const { canSeeTripMoney } = usePermissions()
  return useLiveQuery(
    async () => (id ? loadTrip(id, { showMoney: canSeeTripMoney }) : null),
    [id, canSeeTripMoney],
  )
}
