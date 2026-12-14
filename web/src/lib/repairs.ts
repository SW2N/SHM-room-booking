import type { Repair, RoomItem } from './api'

/** A row of the equipment editor. key is local; id is set for items already saved. */
export type ItemRow = { key: string; id?: string; name: string; quantity: string; note: string }

let seq = 0
export const newItemRow = (): ItemRow => ({ key: `new-${++seq}`, name: '', quantity: '1', note: '' })
export const fromItems = (items: RoomItem[]): ItemRow[] =>
  items.map((i) => ({ key: i.id, id: i.id, name: i.name, quantity: String(i.quantity), note: i.note ?? '' }))

/** The rows to save, skipping rows left completely empty (an added row nobody filled in). */
export function toSaveRows(rows: ItemRow[]) {
  return rows
    .filter((r) => r.id || r.name.trim() || r.note.trim())
    .map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), quantity: Number(r.quantity) || 0, note: r.note.trim() || null }))
}

/** Problems the editor shows before saving, keyed by row: a missing name, a bad quantity or a name listed twice. */
export function itemErrors(rows: ItemRow[]): Record<string, 'BAD_ITEM' | 'DUPLICATE_ITEM'> {
  const out: Record<string, 'BAD_ITEM' | 'DUPLICATE_ITEM'> = {}
  const seen = new Map<string, string>()
  for (const r of rows) {
    if (!r.id && !r.name.trim() && !r.note.trim()) continue
    const q = Number(r.quantity)
    if (!r.name.trim() || r.name.trim().length > 80 || !Number.isInteger(q) || q < 1 || q > 999) { out[r.key] = 'BAD_ITEM'; continue }
    const k = r.name.trim().toLowerCase()
    if (seen.has(k)) out[r.key] = 'DUPLICATE_ITEM'
    else seen.set(k, r.key)
  }
  return out
}

export const isUnfinished = (r: Repair) => r.status === 'open' || r.status === 'in_progress'

/** Unfinished repairs for one room, oldest first. */
export const unfinishedIn = (room: string, repairs: Repair[]) =>
  repairs.filter((r) => r.room_code === room && isUnfinished(r)).sort((a, b) => a.created_at.localeCompare(b.created_at))
