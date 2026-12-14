import { describe, expect, it } from 'vitest'
import type { Repair } from './api'
import { fromItems, itemErrors, newItemRow, toSaveRows, unfinishedIn } from './repairs'

const row = (over: Partial<ReturnType<typeof newItemRow>>) => ({ ...newItemRow(), ...over })

describe('equipment editor rows', () => {
  it('saves existing items with their id, new ones without, and skips an added row left empty', () => {
    const rows = [
      ...fromItems([{ id: 'i1', room_code: 'KT5-3', name: 'TV', quantity: 1, note: null, sort: 1 }]),
      row({ name: ' Chairs ', quantity: '15' }),
      row({}),
    ]
    expect(toSaveRows(rows)).toEqual([
      { id: 'i1', name: 'TV', quantity: 1, note: null },
      { name: 'Chairs', quantity: 15, note: null },
    ])
  })
  it('flags a missing name, a bad quantity and a name listed twice', () => {
    const a = row({ name: '' , note: 'x' })
    const b = row({ name: 'TV', quantity: '0' })
    const c = row({ name: 'Projector' })
    const d = row({ name: ' projector' })
    expect(itemErrors([a, b, c, d])).toEqual({ [a.key]: 'BAD_ITEM', [b.key]: 'BAD_ITEM', [d.key]: 'DUPLICATE_ITEM' })
    expect(itemErrors([row({})])).toEqual({})
  })
})

describe('unfinishedIn', () => {
  const rep = (id: string, room: string, status: Repair['status'], created_at: string) => ({ id, room_code: room, status, created_at }) as Repair
  it('lists only open and in-progress repairs of that room, oldest first', () => {
    const list = [rep('a', 'KT5-3', 'open', '2026-12-02'), rep('b', 'KT5-3', 'fixed', '2026-12-01'),
      rep('c', 'KT5-3', 'in_progress', '2026-12-01'), rep('d', 'AC2-1', 'open', '2026-12-01')]
    expect(unfinishedIn('KT5-3', list).map((r) => r.id)).toEqual(['c', 'a'])
  })
})
