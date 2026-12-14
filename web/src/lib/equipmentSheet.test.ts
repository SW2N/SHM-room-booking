import { readSheet } from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import type { Equipment, Room, RoomItem } from './api'
import { buildEquipmentWorkbook, parseDate, parseStatus, previewImport, readEquipmentFile, SHEETS } from './equipmentSheet'

const room = (code: string, name_en: string) => ({ code, name_en, name_th: name_en, building: 'Korn Thong', floor: 5, seats_min: 4, seats_max: 6, size_class: 'S', sort: 1 }) as Room
const rooms = [room('KT5-3', 'Champ'), room('AC2-1', 'Gracie')]
const master: Equipment[] = [{ code: 'TV-01', name: 'TV', note: null }, { code: 'PEN-01', name: 'Red pen', note: 'Box of 10' }]
const items: RoomItem[] = [
  { id: 'a', room_code: 'KT5-3', item_code: 'TV-01', quantity: 1, status: 'working', added_on: '2025-03-01', note: null },
  { id: 'b', room_code: 'KT5-3', item_code: 'PEN-01', quantity: 10, status: 'working', added_on: null, note: 'Drawer' },
]
const MASTER_HEAD = ['Item code', 'Item name', 'Note', 'Check']
const ITEM_HEAD = ['Room code', 'Room name', 'Item code', 'Item name', 'Quantity', 'Status', 'Date added', 'Note', 'Check']

describe('cells', () => {
  it('reads statuses in English or Thai, empty as working', () => {
    expect(['Working', 'under repair', 'Under_Repair', 'หาย', 'Retired', '', 'Broken'].map(parseStatus))
      .toEqual(['working', 'under_repair', 'under_repair', 'lost', 'retired', 'working', null])
  })
  it('reads dates from date cells, Excel day numbers, d/m/yyyy (Buddhist years too) and yyyy-mm-dd', () => {
    expect([new Date(Date.UTC(2025, 2, 1)), 45717, '1/3/2025', '1/3/2568', '2025-03-01', '', '31/2/2025', 'soon'].map(parseDate))
      .toEqual(['2025-03-01', '2025-03-01', '2025-03-01', '2025-03-01', '2025-03-01', '', null, null])
  })
})

describe('readEquipmentFile', () => {
  it('reads both sheets by their headings and keeps the good rows', () => {
    const f = readEquipmentFile(
      [MASTER_HEAD, ['pjt-01', 'Projector', '', ''], ['TV-01', 'TV (55 inch)', null, 'OK'], [null, null, null, '']],
      [ITEM_HEAD, ['kt5-3', 'Champ', 'pjt-01', 'Projector', 1, 'Working', '1/3/2025', '', 'OK'], ['AC2-1', 'Gracie', 'PEN-01', 'Red pen', 0, 'Lost', null, 'All used', '']],
      rooms, master)
    expect(f.master).toEqual([{ code: 'PJT-01', name: 'Projector', note: null }, { code: 'TV-01', name: 'TV (55 inch)', note: null }])
    expect(f.items).toEqual([
      { room_code: 'KT5-3', item_code: 'PJT-01', quantity: 1, status: 'working', added_on: '2025-03-01', note: null },
      { room_code: 'AC2-1', item_code: 'PEN-01', quantity: 0, status: 'lost', added_on: null, note: 'All used' },
    ])
    expect(f.bad).toEqual([])
  })
  it('lists each row it refuses, with the reason, as Excel numbers the rows', () => {
    const f = readEquipmentFile(
      [MASTER_HEAD, ['BAD CODE', 'X'], ['TV-01', ''], ['A-1', 'A'], ['a-1', 'A again']],
      [ITEM_HEAD,
        ['XX-9', '', 'TV-01', '', 1, 'Working'], ['KT5-3', '', 'SOFA-01', '', 1, 'Working'], ['KT5-3', '', 'TV-01', '', 1, 'Working'],
        ['KT5-3', '', 'TV-01', '', 2, 'Working'], ['KT5-3', '', 'PEN-01', '', 1.5, 'Working'], ['AC2-1', '', 'PEN-01', '', 3, 'Broken'],
        ['AC2-1', '', 'TV-01', '', 3, 'Working', 'soon'], ['AC2-1', '', 'A-1', '', 1, '']],
      rooms, master)
    expect(f.bad).toEqual([
      { sheet: 'master', row: 2, reason: 'CODE' }, { sheet: 'master', row: 3, reason: 'NAME' }, { sheet: 'master', row: 5, reason: 'DUP' },
      { sheet: 'items', row: 2, reason: 'ROOM' }, { sheet: 'items', row: 3, reason: 'ITEM' }, { sheet: 'items', row: 5, reason: 'DUP' },
      { sheet: 'items', row: 6, reason: 'QTY' }, { sheet: 'items', row: 7, reason: 'STATUS' }, { sheet: 'items', row: 8, reason: 'DATE' },
    ])
    expect(f.items.map((i) => `${i.room_code}/${i.item_code}`)).toEqual(['KT5-3/TV-01', 'AC2-1/A-1'])
  })
})

describe('previewImport', () => {
  it('counts what saving would add and change, as the database does', () => {
    const f = readEquipmentFile(
      [MASTER_HEAD, ['TV-01', 'TV'], ['PEN-01', 'Red pen (box)', 'Box of 10'], ['PJT-01', 'Projector']],
      [ITEM_HEAD, ['KT5-3', '', 'TV-01', '', 1, 'Working'], ['KT5-3', '', 'PEN-01', '', 4, 'Working', '', 'Drawer'], ['AC2-1', '', 'PJT-01', '', 1, 'Working']],
      rooms, master)
    expect(previewImport(f, master, items)).toEqual({ master_added: 1, master_changed: 1, items_added: 1, items_changed: 1, items_counted: 3 })
  })
})

describe('buildEquipmentWorkbook', () => {
  it('writes the current lists so that uploading the download unchanged changes nothing', async () => {
    const wb = await buildEquipmentWorkbook(rooms, master, items)
    const NodeBuffer = (globalThis as unknown as { Buffer: { from(b: ArrayBuffer): Parameters<typeof readSheet>[0] } }).Buffer
    const buf = NodeBuffer.from(await wb.xlsx.writeBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual([SHEETS.help, SHEETS.rooms, SHEETS.master, SHEETS.lists, SHEETS.items])
    const f = readEquipmentFile(await readSheet(buf, SHEETS.master) as unknown[][], await readSheet(buf, SHEETS.items) as unknown[][], rooms, master)
    expect(f.bad).toEqual([])
    expect(f.master).toEqual(master)
    const key = (i: { room_code: string; item_code: string }) => `${i.room_code}/${i.item_code}`
    expect([...f.items].sort((a, b) => key(a).localeCompare(key(b)))).toEqual(items.map(({ room_code, item_code, quantity, status, added_on, note }) => ({ room_code, item_code, quantity, status, added_on, note })).sort((a, b) => key(a).localeCompare(key(b))))
    expect(previewImport(f, master, items)).toEqual({ master_added: 0, master_changed: 0, items_added: 0, items_changed: 0, items_counted: 2 })
  })
  it('has dropdowns for room, item code and status, and names that fill in', async () => {
    const wb = await buildEquipmentWorkbook(rooms, master, items)
    const ws = wb.getWorksheet(SHEETS.items)!
    const lists = (ws as unknown as { dataValidations: { model: Record<string, { formulae: unknown[] }> } }).dataValidations.model
    expect(lists['A2:A601'].formulae).toEqual(['Rooms!$A$2:$A$3'])
    expect(lists['C2:C601'].formulae).toEqual(["'Equipment Master'!$A$2:$A$301"])
    expect(lists['E2:E601'].formulae).toEqual([0, 999])
    expect(lists['F2:F601'].formulae).toEqual(['Lists!$A$2:$A$5'])
    expect((ws.getCell('D2').value as { result: string }).result).toBe('Red pen')
  })
})
