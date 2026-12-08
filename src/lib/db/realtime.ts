import { supabase } from '@/lib/supabase'
import { syncNow } from './sync'

const TABLES = ['deliveries', 'delivery_stops', 'expenses'] as const

/**
 * Follow trips live (docs/architecture.md §5.4): when a driver starts a trip, ticks a stop or
 * logs an expense, the office board pulls the change straight away instead of waiting for the
 * next timed sync. Only a nudge: the data still arrives through the normal pull, and if the
 * socket cannot connect nothing else is affected. Row level security decides who is told.
 */
export function startRealtime(): () => void {
  let timer: number | undefined
  const nudge = (): void => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void syncNow(), 300) // one pull for a burst of changes
  }

  let channel = supabase.channel('trip-board')
  for (const table of TABLES) {
    channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, nudge)
  }
  channel.subscribe()

  return () => {
    window.clearTimeout(timer)
    void supabase.removeChannel(channel)
  }
}
