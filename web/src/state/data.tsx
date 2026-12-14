import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Booking, Equipment, Hold, Holiday, Repair, Room, RoomItem } from '../lib/api'
import { addDays, todayBkk, toTimestamp } from '../lib/dates'
import { fetchAllPages, makeKeyedDebouncer } from '../lib/loading'
import { supabase } from '../supabase'
import { useSession } from './session'

type DataValue = {
  rooms: Room[]
  holidays: Holiday[]
  bookings: Booking[]
  /** The signed-in person's own upcoming bookings, with no date limit. */
  mine: Booking[]
  holds: Hold[]
  /** The master list of item kinds, by code. */
  equipment: Equipment[]
  /** Every room's equipment as it stands now (retired items included). */
  items: RoomItem[]
  /** Repairs not finished yet (reported or being repaired), in every room. */
  repairs: Repair[]
  loading: boolean
  setRange: (from: string, to: string) => void
  reload: () => Promise<void>
  reloadRooms: () => Promise<void>
}

const Ctx = createContext<DataValue | null>(null)

/**
 * Loads rooms, holidays, bookings for the visible range and live holds, and keeps them current:
 * any change to bookings or holds by anyone triggers a refetch (Supabase Realtime), so no screen polls.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { session, profile } = useSession()
  const myId = profile?.id
  const [rooms, setRooms] = useState<Room[]>([])
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [mine, setMine] = useState<Booking[]>([])
  const [holds, setHolds] = useState<Hold[]>([])
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [items, setItems] = useState<RoomItem[]>([])
  const [repairs, setRepairs] = useState<Repair[]>([])
  const [loading, setLoading] = useState(true)
  const [range, setRangeState] = useState(() => ({ from: addDays(todayBkk(), -7), to: addDays(todayBkk(), 45) }))
  const rangeRef = useRef(range)
  rangeRef.current = range

  // Each loader keeps what is on screen if the request fails (e.g. a phone waking up offline).
  const loadBookings = useCallback(async () => {
    const { from, to } = rangeRef.current
    try {
      const rows = await fetchAllPages<Booking>((a, b) =>
        supabase
          .from('booking_details')
          .select('*')
          .in('status', ['confirmed', 'checked_in'])
          .gte('starts_at', toTimestamp(from, '00:00'))
          .lt('starts_at', toTimestamp(addDays(to, 1), '00:00'))
          .order('starts_at')
          .order('id')
          .range(a, b),
      )
      setBookings(rows)
    } catch {
      /* keep the previous data */
    }
  }, [])

  const loadMine = useCallback(async () => {
    if (!myId) return
    try {
      const rows = await fetchAllPages<Booking>((a, b) =>
        supabase
          .from('booking_details')
          .select('*')
          .eq('owner_id', myId)
          .in('status', ['confirmed', 'checked_in'])
          .gt('ends_at', new Date().toISOString())
          .order('starts_at')
          .order('id')
          .range(a, b),
      )
      setMine(rows)
    } catch {
      /* keep the previous data */
    }
  }, [myId])

  const loadHolds = useCallback(async () => {
    const { data, error } = await supabase.from('hold_details').select('*').gt('expires_at', new Date().toISOString())
    if (!error) setHolds((data as Hold[]) ?? [])
  }, [])

  const loadHolidays = useCallback(async () => {
    const { data, error } = await supabase.from('holidays').select('*').order('day')
    if (!error) setHolidays((data as Holiday[]) ?? [])
  }, [])

  const loadItems = useCallback(async () => {
    const [eq, it] = await Promise.all([
      supabase.from('equipment').select('code, name, note').order('code'),
      supabase.from('room_items').select('id, room_code, item_code, quantity, status, added_on, note').order('room_code').order('item_code'),
    ])
    if (!eq.error) setEquipment((eq.data as Equipment[]) ?? [])
    if (!it.error) setItems((it.data as RoomItem[]) ?? [])
  }, [])

  const loadRepairs = useCallback(async () => {
    const { data, error } = await supabase.from('repair_details').select('*').in('status', ['waiting', 'under_repair']).order('created_at')
    if (!error) setRepairs((data as Repair[]) ?? [])
  }, [])

  /** Equipment lists and unfinished repairs (after a save, or anyone's change). */
  const reloadRooms = useCallback(async () => {
    await Promise.all([loadItems(), loadRepairs()])
  }, [loadItems, loadRepairs])

  const reload = useCallback(async () => {
    await Promise.all([loadBookings(), loadMine(), loadHolds(), loadHolidays(), loadItems(), loadRepairs()])
  }, [loadBookings, loadMine, loadHolds, loadHolidays, loadItems, loadRepairs])

  useEffect(() => {
    if (!session) return
    let alive = true
    ;(async () => {
      const r = await supabase.from('rooms').select('*').order('sort')
      if (!alive) return
      setRooms((r.data as Room[]) ?? [])
      await reload()
      if (alive) setLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [session, reload])

  useEffect(() => {
    if (session) void loadBookings()
  }, [range, session, loadBookings])

  // Live updates: refetch when anyone changes bookings or holds (one pending reload per table), catch up after
  // the connection comes back or the tab becomes visible, and drop lapsed holds from view every 30 s.
  useEffect(() => {
    if (!session) return
    const later = makeKeyedDebouncer(150)
    const channel = supabase
      .channel('live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
        later('bookings', () => void loadBookings())
        later('mine', () => void loadMine())
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'holds' }, () => later('holds', () => void loadHolds()))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_items' }, () => later('items', () => void loadItems()))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipment' }, () => later('items', () => void loadItems()))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'repair_requests' }, () => later('repairs', () => void loadRepairs()))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void reload()
      })
    const catchUp = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    document.addEventListener('visibilitychange', catchUp)
    window.addEventListener('online', catchUp)
    const tick = setInterval(() => setHolds((hs) => hs.filter((h) => new Date(h.expires_at) > new Date())), 30_000)
    return () => {
      later.cancelAll()
      clearInterval(tick)
      document.removeEventListener('visibilitychange', catchUp)
      window.removeEventListener('online', catchUp)
      void supabase.removeChannel(channel)
    }
  }, [session, loadBookings, loadMine, loadHolds, loadItems, loadRepairs, reload])

  const setRange = useCallback((from: string, to: string) => {
    setRangeState((r) => (from < r.from || to > r.to ? { from: from < r.from ? from : r.from, to: to > r.to ? to : r.to } : r))
  }, [])

  const value = useMemo(
    () => ({ rooms, holidays, bookings, mine, holds, equipment, items, repairs, loading, setRange, reload, reloadRooms }),
    [rooms, holidays, bookings, mine, holds, equipment, items, repairs, loading, setRange, reload, reloadRooms],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useData(): DataValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useData outside DataProvider')
  return v
}
