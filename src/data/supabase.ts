import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { decodeCalendarMutation, encodeCalendarMutation } from './calendar-wire'
import { collectionNames } from './model'
import type { Mutation, Remote } from './repository'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

function validUrl(value: string | undefined) {
  if (!value) return false
  try { return ['https:', 'http:'].includes(new URL(value).protocol) }
  catch { return false }
}

export const configError = Boolean(url || key) && (!validUrl(url) || !key?.startsWith('sb_publishable_'))
export const remoteScope = url ? `supabase:${url.replace(/\/$/, '')}` : ''
const storageKey = `monthline-auth:${remoteScope}`
export const supabase = url && key && !configError
  ? createClient(url, key, { auth: { storageKey, persistSession: true, autoRefreshToken: true } })
  : null

export function offlineUserId(): string | undefined {
  if (!supabase || navigator.onLine) return
  try {
    const stored = localStorage.getItem(storageKey)
    if (!stored) return
    const session = JSON.parse(stored)
    if (typeof session?.user?.id === 'string' && session.access_token && session.refresh_token) {
      return session.user.id
    }
  } catch {
    // Storage may be unavailable in the browser.
  }
}

async function calendarRequest<T>(send: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try { return await send(controller.signal) }
  finally { clearTimeout(timer) }
}

export function supabaseRemote(client: SupabaseClient, userId: string): Remote {
  let nextCleanup = 0
  return {
    async read() {
      if (Date.now() >= nextCleanup) {
        // Older projects can sync normally until the retention migration is installed.
        nextCleanup = Date.now() + 60 * 60_000
        const cleanup = await calendarRequest(signal => client.rpc('prune_expired_planner_tasks').abortSignal(signal))
          .catch(() => undefined)
        if (cleanup && !cleanup.error) nextCleanup = Date.now() + 24 * 60 * 60_000
      }
      const { data, error } = await calendarRequest(signal => client.rpc('calendar_snapshot').abortSignal(signal))
      if (error) throw error
      return ((data ?? []) as Mutation[]).map(decodeCalendarMutation)
    },
    async apply(changes) {
      const { error } = await calendarRequest(signal => client.rpc('apply_calendar_changes', {
        changes: changes.map(encodeCalendarMutation),
      }).abortSignal(signal))
      if (error) throw error
    },
    watch(listener) {
      const channel = client.channel(`calendar:${userId}`)
      for (const table of collectionNames) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${userId}` }, listener)
      }
      channel.subscribe(status => { if (status === 'SUBSCRIBED') listener() })
      return () => { void client.removeChannel(channel) }
    },
  }
}
