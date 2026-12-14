// Typed wrappers for every back-end call. Each throws the Supabase error unchanged (see errors.ts for messages).
import { supabase } from '../supabase'
import type { StaffEntry, StaffInput } from './staffSheet'

export type Room = {
  code: string
  building: 'Academy' | 'Korn Thong'
  name_en: string
  name_th: string
  floor: number
  seats_min: number
  seats_max: number
  size_class: 'S' | 'M' | 'L' | 'XL'
  sort: number
}
export type Holiday = { day: string; name_th: string; name_en: string | null }
export type Booking = {
  id: string
  room_code: string
  owner_id: string
  series_id: string | null
  /** Who set up the series this booking belongs to; null for a one-off booking. */
  series_owner_id: string | null
  title: string
  starts_at: string
  ends_at: string
  status: 'confirmed' | 'checked_in' | 'no_show' | 'cancelled'
  checked_in_at: string | null
  /** False when the booking was made on the same (Bangkok) day it takes place: no check-in, never released as a no-show. */
  needs_check_in: boolean
  handover_unseen: boolean
  room_name_en: string
  room_name_th: string
  building: string
  floor: number
  owner_name: string
  owner_department: string | null
  owner_email: string
}
export type Hold = {
  id: string
  room_code: string
  starts_at: string
  ends_at: string
  user_id: string
  booking_id: string | null
  expires_at: string
  holder_name: string
}
/** A kind of item on the master list, e.g. PEN-01 Red pen. */
export type Equipment = { code: string; name: string; note: string | null }
export type ItemStatus = 'working' | 'under_repair' | 'lost' | 'retired'
/** One kind of item in one room, as it stands now. Nothing is deleted; an item that left is marked retired. */
export type RoomItem = { id: string; room_code: string; item_code: string; quantity: number; status: ItemStatus; added_on: string | null; note: string | null }
/** waiting = reported, waiting for HR; under_repair = someone is fixing it; fixed = done; closed = no repair needed. */
export type RepairStatus = 'waiting' | 'under_repair' | 'fixed' | 'closed'
/** A repair report as the screens read it (view repair_details). item_id null = something not on the room's list. */
export type Repair = {
  id: string
  room_code: string
  item_id: string | null
  item_code: string | null
  item_name: string | null
  description: string
  status: RepairStatus
  assigned_to: string | null
  admin_note: string | null
  created_at: string
  updated_at: string
  resolved_at: string | null
  reported_by: string | null
  reporter_name: string | null
  handler_name: string | null
  room_name_en: string
  room_name_th: string
  building: string
}
/** What an upload is sent as (see admin_import_equipment). */
export type MasterInput = { code: string; name: string; note: string | null }
export type ItemInput = { room_code: string; item_code: string; quantity: number; status: ItemStatus; added_on: string | null; note: string | null }
export type ImportResult = { master_added: number; master_changed: number; items_added: number; items_changed: number; items_counted: number }
/** Report rows (admins only): use between counts, and repairs, per room and item. */
export type UsageRow = { room_code: string; item_code: string; item_name: string; times_counted: number; first_counted_at: string; last_counted_at: string
  first_quantity: number; last_quantity: number; used: number; restocked: number }
export type RepairCountRow = { room_code: string; item_code: string | null; item_name: string | null; reports: number; fixed: number; unfinished: number; last_reported_at: string }
export type Rule = { freq: 'daily' | 'weekly' | 'monthly'; interval: number; weekdays?: number[]; until: string }
export type SeriesResult = { series_id: string | null; created: string[]; skipped: { date: string; reason: string }[] }

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export const createBooking = (room: string, start: string, end: string, title: string) =>
  rpc<Booking>('create_booking', { p_room: room, p_starts: start, p_ends: end, p_title: title })
export const updateBooking = (id: string, room: string, start: string, end: string, title: string) =>
  rpc<Booking>('update_booking', { p_id: id, p_room: room, p_starts: start, p_ends: end, p_title: title })
export const cancelBooking = (id: string) => rpc<Booking>('cancel_booking', { p_id: id })
export const createSeries = (room: string, title: string, firstDate: string, start: string, end: string, rule: Rule) =>
  rpc<SeriesResult>('create_series', { p_room: room, p_title: title, p_first_date: firstDate, p_start: start, p_end: end, p_rule: rule })
export const cancelSeries = (seriesId: string) => rpc<number>('cancel_series', { p_series_id: seriesId })
export const checkIn = (id: string) => rpc<Booking>('check_in', { p_id: id })
export const handOver = (id: string, wholeSeries: boolean, email: string) =>
  rpc<number>('hand_over', { p_booking_id: id, p_whole_series: wholeSeries, p_to_email: email })
export const acknowledgeHandovers = (ids: string[]) => rpc<number>('acknowledge_handovers', { p_ids: ids })
export const placeHold = (room: string, start: string, end: string, bookingId?: string) =>
  rpc<Hold>('place_hold', { p_room: room, p_starts: start, p_ends: end, p_booking_id: bookingId ?? null })
export const renewHold = (id: string) => rpc<Hold>('renew_hold', { p_id: id })
export const releaseHold = (id: string) => rpc<void>('release_hold', { p_id: id })
// The signed-in person's access token, kept current so a hold can be released while the page is closing,
// when there is no time to wait for an async lookup.
let accessToken: string | null = null
void supabase.auth.getSession().then(({ data }) => { accessToken = data.session?.access_token ?? accessToken })
supabase.auth.onAuthStateChange((_e, session) => { accessToken = session?.access_token ?? null })

/** Releases a hold as the page closes: a keepalive request outlives the page, unlike a normal one. */
export function releaseHoldOnExit(id: string) {
  if (!accessToken) return
  void fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/release_hold`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_id: id }),
  }).catch(() => {})
}
export const adminLiftBan = (userId: string) => rpc<void>('admin_lift_ban', { p_user: userId })
export const adminRemoveUser = (userId: string) => rpc<void>('admin_remove_user', { p_user: userId })

export async function addHoliday(day: string, nameTh: string, nameEn: string) {
  const { error } = await supabase.from('holidays').insert({ day, name_th: nameTh, name_en: nameEn || null })
  if (error) throw error
}
/** Saves the holiday table's edits: removed dates first, then new and changed rows. */
export async function saveHolidays({ upserts, deletes }: { upserts: Holiday[]; deletes: string[] }) {
  if (deletes.length) {
    const { error } = await supabase.from('holidays').delete().in('day', deletes)
    if (error) throw error
  }
  if (upserts.length) {
    const { error } = await supabase.from('holidays').upsert(upserts, { onConflict: 'day' })
    if (error) throw error
  }
}
export async function deleteHoliday(day: string) {
  const { error } = await supabase.from('holidays').delete().eq('day', day)
  if (error) throw error
}
export async function findProfileByEmail(email: string) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, display_name, department')
    .eq('email', email.trim().toLowerCase())
    .maybeSingle()
  if (error) throw error
  return data
}

/** Admin: save a room's whole equipment list, in display order (rows without an id are new; items left out are removed). */
/** Admin (HR): save an uploaded Excel file. Rows are added or updated, nothing is removed, and every room row is kept as history. */
export const importEquipment = (master: MasterInput[], items: ItemInput[], fileName: string) =>
  rpc<ImportResult>('admin_import_equipment', { p_master: master, p_items: items, p_file: fileName })
/** Anyone: report a problem in a room, on one of its items (or null for something not on the list). */
export const reportRepair = (room: string, itemId: string | null, description: string) =>
  rpc<Repair>('report_repair', { p_room: room, p_item: itemId, p_description: description })
/** Admin (HR): move a repair along, with who is fixing it and a note the reporter can read (null keeps either). */
export const updateRepair = (id: string, status: RepairStatus, note: string | null, assignedTo: string | null) =>
  rpc<Repair>('admin_update_repair', { p_id: id, p_status: status, p_note: note, p_assigned_to: assignedTo })
/** A room's finished repairs, newest first (the unfinished ones are always loaded). */
export async function finishedRepairs(room: string, limit = 10): Promise<Repair[]> {
  const { data, error } = await supabase.from('repair_details').select('*').eq('room_code', room)
    .in('status', ['fixed', 'closed']).order('resolved_at', { ascending: false }).limit(limit)
  if (error) throw error
  return (data as Repair[]) ?? []
}
/** Admin: the per-room reports. */
export async function usageReport(): Promise<UsageRow[]> {
  const { data, error } = await supabase.from('room_item_usage').select('*').order('room_code').order('item_code')
  if (error) throw error
  return (data as UsageRow[]) ?? []
}
export async function repairReport(): Promise<RepairCountRow[]> {
  const { data, error } = await supabase.from('room_item_repairs').select('*').order('room_code').order('reports', { ascending: false })
  if (error) throw error
  return (data as RepairCountRow[]) ?? []
}

/** Admin: everyone on the staff list, with their account details. */
export const staffList = () => rpc<StaffEntry[]>('admin_staff_list', {})
/** Admin: save new or changed people (disabling cancels their upcoming bookings; hand any over first). */
export const saveStaff = (rows: StaffInput[]) => rpc<number>('admin_save_staff', { p_rows: rows })
/** Someone's upcoming confirmed bookings (for the review before disabling them). */
export async function upcomingBookingsOf(userId: string): Promise<Booking[]> {
  const { data, error } = await supabase.from('booking_details').select('*').eq('owner_id', userId)
    .eq('status', 'confirmed').gt('starts_at', new Date().toISOString()).order('starts_at')
  if (error) throw error
  return (data as Booking[]) ?? []
}
/** Admin: give someone a new temporary password (returned once, to pass on). */
export const adminResetPassword = (email: string) => rpc<string>('admin_reset_password', { p_email: email })
