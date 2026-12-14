import type { ItemStatus, Repair } from './api'

export const ITEM_STATUSES: ItemStatus[] = ['working', 'under_repair', 'lost', 'retired']

export const isUnfinished = (r: Repair) => r.status === 'waiting' || r.status === 'under_repair'

/** Unfinished repairs for one room, oldest first. */
export const unfinishedIn = (room: string, repairs: Repair[]) =>
  repairs.filter((r) => r.room_code === room && isUnfinished(r)).sort((a, b) => a.created_at.localeCompare(b.created_at))
