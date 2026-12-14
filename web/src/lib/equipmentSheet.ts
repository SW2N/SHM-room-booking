import type { Equipment, ImportResult, ItemInput, ItemStatus, MasterInput, Room, RoomItem } from './api'

/**
 * The equipment Excel file HR downloads, edits and uploads again: sheets Rooms, Equipment Master and Room Equipment.
 * Reading it checks every row against the rooms and the master list; rows that don't fit are listed and left out.
 */
export const SHEETS = { rooms: 'Rooms', master: 'Equipment Master', items: 'Room Equipment', lists: 'Lists', help: 'How to fill' } as const

export const CODE = /^[A-Z0-9][A-Z0-9-]{0,19}$/
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
const norm = (v: unknown) => text(v).toUpperCase()

export const STATUS_LABEL: Record<ItemStatus, string> = { working: 'Working', under_repair: 'Under repair', lost: 'Lost', retired: 'Retired' }
/** An item status from a cell, in English or Thai. Empty means working. */
export function parseStatus(v: unknown): ItemStatus | null {
  const s = text(v).toLowerCase().replace(/[\s_-]+/g, ' ')
  if (!s || s === 'working' || s === 'ใช้งานได้' || s === 'ใช้งาน') return 'working'
  if (s === 'under repair' || s === 'กำลังซ่อม' || s === 'ส่งซ่อม') return 'under_repair'
  if (s === 'lost' || s === 'หาย' || s === 'สูญหาย') return 'lost'
  if (s === 'retired' || s === 'เลิกใช้' || s === 'ยกเลิก') return 'retired'
  return null
}

const iso = (y: number, m: number, d: number) => {
  if (y > 2400) y -= 543 // a Buddhist-era year
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null
}
/** A date from a cell: a date cell, an Excel day number, d/m/yyyy or yyyy-mm-dd. Empty gives '' and nonsense gives null. */
export function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || text(v) === '') return ''
  if (v instanceof Date) return isNaN(v.getTime()) ? null : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate())
  if (typeof v === 'number') {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000)
    return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
  }
  const s = text(v)
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s)
  if (m) return iso(+m[3], +m[2], +m[1])
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  return null
}

export type BadReason = 'CODE' | 'NAME' | 'NOTE' | 'DUP' | 'ROOM' | 'ITEM' | 'QTY' | 'STATUS' | 'DATE'
export type BadRow = { sheet: 'master' | 'items'; row: number; reason: BadReason }
export type ParsedFile = { master: MasterInput[]; items: ItemInput[]; bad: BadRow[] }

function columns(head: unknown[], find: Record<string, RegExp>) {
  const h = head.map((c) => text(c).toLowerCase())
  return Object.fromEntries(Object.entries(find).map(([k, re]) => [k, h.findIndex((x) => re.test(x))])) as Record<string, number>
}
const at = (r: unknown[], i: number) => (i >= 0 ? r[i] : null)
const blank = (r: unknown[] | undefined, cols: number[]) => !r || cols.every((i) => i < 0 || text(r[i]) === '')

/**
 * Reads the two sheets. Item codes must be on the master list: the one in the app, or a row of this file's master
 * sheet. Row numbers in `bad` are as Excel shows them.
 */
export function readEquipmentFile(masterData: unknown[][], itemData: unknown[][], rooms: Room[], current: Equipment[]): ParsedFile {
  const bad: BadRow[] = []
  const master: MasterInput[] = []
  const mc = columns(masterData[0] ?? [], { code: /code|รหัส/, name: /name|ชื่อ/, note: /note|หมายเหตุ/ })
  const seenCodes = new Set<string>()
  masterData.slice(1).forEach((r, i) => {
    const row = i + 2
    if (blank(r, [mc.code, mc.name, mc.note])) return
    const code = norm(at(r, mc.code))
    const name = text(at(r, mc.name))
    const note = text(at(r, mc.note))
    const reason: BadReason | null = !CODE.test(code) ? 'CODE' : seenCodes.has(code) ? 'DUP'
      : !name || name.length > 80 ? 'NAME' : note.length > 200 ? 'NOTE' : null
    seenCodes.add(code)
    if (reason) return void bad.push({ sheet: 'master', row, reason })
    master.push({ code, name, note: note || null })
  })

  const known = new Set([...current.map((e) => e.code), ...master.map((m) => m.code)])
  const roomCodes = new Set(rooms.map((r) => r.code))
  const ic = columns(itemData[0] ?? [], {
    room: /room\s*code|รหัสห้อง/, item: /item\s*code|รหัสอุปกรณ์/, qty: /quant|จำนวน/, status: /status|สถานะ/, date: /date|วันที่/, note: /note|หมายเหตุ/,
  })
  const items: ItemInput[] = []
  const seen = new Set<string>()
  itemData.slice(1).forEach((r, i) => {
    const row = i + 2
    if (blank(r, [ic.room, ic.item, ic.qty, ic.status, ic.date, ic.note])) return
    const room_code = norm(at(r, ic.room))
    const item_code = norm(at(r, ic.item))
    const q = at(r, ic.qty)
    const quantity = typeof q === 'number' ? q : text(q) === '' ? NaN : Number(text(q))
    const status = parseStatus(at(r, ic.status))
    const added = parseDate(at(r, ic.date))
    const note = text(at(r, ic.note))
    const key = `${room_code}|${item_code}`
    const reason: BadReason | null = !roomCodes.has(room_code) ? 'ROOM' : !known.has(item_code) ? 'ITEM' : seen.has(key) ? 'DUP'
      : !Number.isInteger(quantity) || quantity < 0 || quantity > 999 ? 'QTY' : !status ? 'STATUS' : added === null ? 'DATE'
      : note.length > 200 ? 'NOTE' : null
    seen.add(key)
    if (reason) return void bad.push({ sheet: 'items', row, reason })
    items.push({ room_code, item_code, quantity, status: status!, added_on: added || null, note: note || null })
  })
  return { master, items, bad }
}

/** What saving the file would do, worked out the way the database does it (for the preview before Save). */
export function previewImport(file: ParsedFile, current: Equipment[], items: RoomItem[]): ImportResult {
  const byCode = new Map(current.map((e) => [e.code, e]))
  const byKey = new Map(items.map((i) => [`${i.room_code}|${i.item_code}`, i]))
  let master_added = 0, master_changed = 0, items_added = 0, items_changed = 0
  for (const m of file.master) {
    const e = byCode.get(m.code)
    if (!e) master_added++
    else if (e.name !== m.name || (e.note ?? null) !== m.note) master_changed++
  }
  for (const n of file.items) {
    const o = byKey.get(`${n.room_code}|${n.item_code}`)
    if (!o) items_added++
    else if (o.quantity !== n.quantity || o.status !== n.status || (o.note ?? null) !== n.note || (n.added_on && n.added_on !== o.added_on)) items_changed++
  }
  return { master_added, master_changed, items_added, items_changed, items_counted: file.items.length }
}

const HELP: [string, 'title' | 'bold' | ''][] = [
  ['Room equipment – for HR', 'title'], ['', ''],
  ['Type only in the yellow cells. Grey cells fill in by themselves.', ''],
  ['1. Rooms: check each room\'s details. Don\'t change the Room code. If a detail is wrong, write it in Note to admin.', ''],
  ['2. Equipment Master: one row for each kind of item, with its own code, e.g. PEN-01 Red pen, PJT-01 Projector. Each code once. Codes use letters, numbers and - only.', ''],
  ['3. Room Equipment: one row for each kind of item in each room. Pick the Room code and the Item code from the lists; the names fill in.', ''],
  ['   • Quantity: how many are in the room now, 0 to 999.   • Status: Working, Under repair, Lost or Retired.', ''],
  ['   • Date added: the day it came into the room, if known (day/month/year).   • Note: optional, up to 200 characters.', ''],
  ['4. The Check column says OK or what to fix. Rows that are not OK are not saved.', ''],
  ['5. Upload the file in the app (Admin → Equipment). New rows are added and changed rows updated; nothing is deleted.', ''],
  ['   Each upload is kept as a count of every room, so the reports can show what was used and what was repaired.', ''],
  ['   For an item that left a room, keep its row and set Status to Retired (or Lost).', ''],
  ['', ''],
  ['วิธีกรอก (ภาษาไทย)', 'bold'],
  ['กรอกเฉพาะช่องสีเหลือง ช่องสีเทาจะขึ้นเอง', ''],
  ['1. Rooms: ตรวจสอบรายละเอียดห้อง ห้ามแก้รหัสห้อง ถ้าข้อมูลผิดให้เขียนใน Note to admin', ''],
  ['2. Equipment Master: 1 แถวต่ออุปกรณ์ 1 ชนิด พร้อมรหัส เช่น PEN-01 ปากกาแดง, PJT-01 โปรเจคเตอร์ รหัสห้ามซ้ำ ใช้ตัวอักษร ตัวเลข และ - เท่านั้น', ''],
  ['3. Room Equipment: 1 แถวต่ออุปกรณ์ 1 ชนิดในแต่ละห้อง เลือกรหัสห้องและรหัสอุปกรณ์จากรายการ ชื่อจะขึ้นเอง', ''],
  ['   • Quantity: จำนวนที่มีอยู่ตอนนี้ 0–999   • Status: Working (ใช้งานได้), Under repair (กำลังซ่อม), Lost (หาย), Retired (เลิกใช้)', ''],
  ['   • Date added: วันที่นำเข้าห้อง (ถ้าทราบ)   • Note: หมายเหตุ ไม่เกิน 200 ตัวอักษร', ''],
  ['4. ช่อง Check ต้องขึ้น OK แถวที่ไม่ OK จะไม่ถูกบันทึก', ''],
  ['5. อัปโหลดไฟล์ในแอป (Admin → Equipment) แถวใหม่จะถูกเพิ่ม แถวที่แก้จะถูกอัปเดต ไม่มีการลบ', ''],
  ['   ทุกครั้งที่อัปโหลดจะเก็บเป็นประวัติการนับของทุกห้อง เพื่อดูรายงานการใช้และการซ่อม', ''],
  ['   อุปกรณ์ที่ไม่อยู่ในห้องแล้ว ให้คงแถวไว้และเปลี่ยน Status เป็น Retired (หรือ Lost)', ''],
]

/** The Excel file to download: current rooms, master list and room lists, with dropdowns, lookups and checks. */
export async function buildEquipmentWorkbook(rooms: Room[], equipment: Equipment[], items: RoomItem[]) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.calcProperties.fullCalcOnLoad = true
  const font = { name: 'Arial', size: 10 }
  const head = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } })
  const HEAD = fill('FF1F4E78'), INPUT = fill('FFFFF2CC'), CALC = fill('FFEDEDED')
  const thin = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
  const border = { top: thin, left: thin, bottom: thin, right: thin }
  type WS = ReturnType<typeof wb.addWorksheet>
  // Range validations exist at runtime but are missing from exceljs's types.
  const dv = (ws: WS) => (ws as unknown as { dataValidations: { add(address: string, v: object): void } }).dataValidations
  const sheet = (name: string, cols: [string, number][]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = cols.map(([header, width]) => ({ header, width }))
    ws.getRow(1).eachCell((c) => { c.font = head; c.fill = HEAD; c.border = border })
    return ws
  }
  const style = (ws: WS, r: number, c: number, kind: 'input' | 'calc' | 'plain') => {
    const cell = ws.getCell(r, c)
    cell.font = font
    cell.border = border
    if (kind !== 'plain') cell.fill = kind === 'input' ? INPUT : CALC
    return cell
  }

  const help = wb.addWorksheet(SHEETS.help)
  help.getColumn(1).width = 120
  HELP.forEach(([t, k], i) => {
    const c = help.getCell(i + 1, 1)
    c.value = t
    c.font = { name: 'Arial', size: k === 'title' ? 14 : 10, bold: k !== '' }
  })

  const nRooms = rooms.length
  const rs = sheet(SHEETS.rooms, [['Room code', 11], ['Building', 12], ['Room name (EN)', 16], ['Room name (TH)', 16], ['Floor', 7],
    ['Seats min', 10], ['Seats max', 10], ['Size', 7], ['Note to admin', 34]])
  rooms.forEach((r, i) => {
    ;[r.code, r.building, r.name_en, r.name_th, r.floor, r.seats_min, r.seats_max, r.size_class].forEach((v, j) => { style(rs, i + 2, j + 1, 'plain').value = v })
    style(rs, i + 2, 9, 'input')
  })
  const ROOMS = `Rooms!$A$2:$A$${nRooms + 1}`, ROOM_NAMES = `Rooms!$C$2:$C$${nRooms + 1}`

  const NM = Math.max(300, equipment.length + 100)
  const ms = sheet(SHEETS.master, [['Item code', 12], ['Item name', 30], ['Note', 34], ['Check', 30]])
  for (let r = 2; r <= NM + 1; r++) {
    const e = equipment[r - 2]
    ;[e?.code, e?.name, e?.note].forEach((v, j) => { style(ms, r, j + 1, 'input').value = v ?? null })
    style(ms, r, 4, 'calc').value = {
      formula: `IF(COUNTA(A${r},B${r},C${r})=0,"",IF(A${r}="","Add an item code",IF(OR(LEN(TRIM(A${r}))>20,ISNUMBER(FIND(" ",TRIM(A${r}))),ISNUMBER(FIND("_",A${r})),ISNUMBER(FIND("/",A${r})),ISNUMBER(FIND(".",A${r}))),"Use letters, numbers and - only, like PEN-01",`
        + `IF(COUNTIF($A$2:$A$${NM + 1},A${r})>1,"Item code used twice",`
        + `IF(B${r}="","Add an item name",IF(LEN(B${r})>80,"Item name over 80 characters",IF(LEN(C${r})>200,"Note over 200 characters","OK")))))))`,
      result: e ? 'OK' : '',
    }
  }
  dv(ms).add(`B2:B${NM + 1}`, { type: 'textLength', operator: 'lessThanOrEqual', formulae: [80], allowBlank: true, showErrorMessage: true, error: 'Item name: 80 characters at most.' })
  dv(ms).add(`C2:C${NM + 1}`, { type: 'textLength', operator: 'lessThanOrEqual', formulae: [200], allowBlank: true, showErrorMessage: true, error: 'Note: 200 characters at most.' })
  const M = `'${SHEETS.master}'`, CODES = `${M}!$A$2:$A$${NM + 1}`, NAMES = `${M}!$B$2:$B$${NM + 1}`

  const ls = sheet(SHEETS.lists, [['Status', 16]])
  Object.values(STATUS_LABEL).forEach((v, i) => { style(ls, i + 2, 1, 'plain').value = v })

  const N = Math.max(600, items.length + 200)
  const names = new Map(equipment.map((e) => [e.code, e.name]))
  const roomNames = new Map(rooms.map((r) => [r.code, r.name_en]))
  const sorted = [...items].sort((a, b) => a.room_code.localeCompare(b.room_code) || a.item_code.localeCompare(b.item_code))
  const es = sheet(SHEETS.items, [['Room code', 11], ['Room name', 16], ['Item code', 12], ['Item name', 28], ['Quantity', 10], ['Status', 14],
    ['Date added', 13], ['Note', 30], ['Check', 32]])
  for (let r = 2; r <= N + 1; r++) {
    const it = sorted[r - 2]
    style(es, r, 1, 'input').value = it?.room_code ?? null
    style(es, r, 2, 'calc').value = { formula: `IF(A${r}="","",IFERROR(INDEX(${ROOM_NAMES},MATCH(A${r},${ROOMS},0)),"Unknown room"))`, result: it ? roomNames.get(it.room_code) ?? '' : '' }
    style(es, r, 3, 'input').value = it?.item_code ?? null
    style(es, r, 4, 'calc').value = { formula: `IF(C${r}="","",IFERROR(INDEX(${NAMES},MATCH(C${r},${CODES},0)),"Not in master list"))`, result: it ? names.get(it.item_code) ?? '' : '' }
    const q = style(es, r, 5, 'input'); q.value = it ? it.quantity : null; q.numFmt = '0'
    style(es, r, 6, 'input').value = it ? STATUS_LABEL[it.status] : null
    const d = style(es, r, 7, 'input'); d.numFmt = 'd/m/yyyy'
    d.value = it?.added_on ? new Date(`${it.added_on}T00:00:00Z`) : null
    style(es, r, 8, 'input').value = it?.note ?? null
    style(es, r, 9, 'calc').value = {
      formula: `IF(COUNTA(A${r},C${r},E${r},F${r},G${r},H${r})=0,"",IF(ISNA(MATCH(A${r},${ROOMS},0)),"Pick a room code",`
        + `IF(ISNA(MATCH(C${r},${CODES},0)),"Pick an item code from the master list",`
        + `IF(COUNTIFS($A$2:$A$${N + 1},A${r},$C$2:$C$${N + 1},C${r})>1,"Item listed twice in this room",`
        + `IF(OR(NOT(ISNUMBER(E${r})),E${r}<0,E${r}>999,E${r}<>INT(E${r})),"Quantity must be 0 to 999",`
        + `IF(ISNA(MATCH(F${r},Lists!$A$2:$A$5,0)),"Pick a status",IF(AND(G${r}<>"",NOT(ISNUMBER(G${r}))),"Date added must be a date",`
        + `IF(LEN(H${r})>200,"Note over 200 characters","OK"))))))))`,
      result: it ? 'OK' : '',
    }
  }
  const range = (c: string) => `${c}2:${c}${N + 1}`
  const list = (formula: string, error: string) => ({ type: 'list' as const, allowBlank: true, formulae: [formula], showErrorMessage: true, error })
  dv(es).add(range('A'), list(ROOMS, 'Pick a room code from the list.'))
  dv(es).add(range('C'), list(CODES, 'Pick an item code from the Equipment Master sheet.'))
  dv(es).add(range('E'), { type: 'whole', operator: 'between', formulae: [0, 999], allowBlank: true, showErrorMessage: true, error: 'Quantity must be a whole number from 0 to 999.' })
  dv(es).add(range('F'), list('Lists!$A$2:$A$5', 'Pick Working, Under repair, Lost or Retired.'))
  dv(es).add(range('G'), { type: 'date', operator: 'greaterThan', formulae: [new Date(Date.UTC(2000, 0, 1))], allowBlank: true, showErrorMessage: true, error: 'Type a date, e.g. 1/3/2025.' })
  dv(es).add(range('H'), { type: 'textLength', operator: 'lessThanOrEqual', formulae: [200], allowBlank: true, showErrorMessage: true, error: 'Note: 200 characters at most.' })
  wb.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: 3, visibility: 'visible' }]
  return wb
}
