import { describe, expect, it } from 'vitest'
import type { Repair } from './api'
import { unfinishedIn } from './repairs'

describe('unfinishedIn', () => {
  const rep = (id: string, room: string, status: Repair['status'], created_at: string) => ({ id, room_code: room, status, created_at }) as Repair
  it('lists only repairs waiting for the admin or under repair in that room, oldest first', () => {
    const list = [rep('a', 'KT5-3', 'waiting', '2026-12-02'), rep('b', 'KT5-3', 'fixed', '2026-12-01'),
      rep('c', 'KT5-3', 'under_repair', '2026-12-01'), rep('d', 'AC2-1', 'waiting', '2026-12-01'), rep('e', 'KT5-3', 'closed', '2026-12-01')]
    expect(unfinishedIn('KT5-3', list).map((r) => r.id)).toEqual(['c', 'a'])
  })
})
