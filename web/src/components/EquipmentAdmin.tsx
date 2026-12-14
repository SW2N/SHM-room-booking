import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readSheet } from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'
import { importEquipment, repairReport, usageReport, type RepairCountRow, type UsageRow } from '../lib/api'
import { bkkDate, formatDate } from '../lib/dates'
import { buildEquipmentWorkbook, previewImport, readEquipmentFile, SHEETS, type ParsedFile } from '../lib/equipmentSheet'
import { errorMessage } from '../lib/errors'
import { t, type StringKey } from '../lib/i18n'
import { roomName } from '../lib/search'
import { useData } from '../state/data'
import { useSession } from '../state/session'
import { useToast } from './Toast'

/**
 * Admin → Equipment. HR downloads the Excel file (rooms, master list, room lists, with dropdowns), edits it and
 * uploads it again. The upload is checked row by row and previewed; nothing is written until "Save this file".
 * Saving adds and updates rows, deletes nothing, and keeps the file's counts as history for the reports below.
 */
export function EquipmentAdmin() {
  const { lang, opts } = useSession()
  const { rooms, equipment, items, reloadRooms } = useData()
  const toast = useToast()
  const file = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<(ParsedFile & { name: string }) | null>(null)
  const [readError, setReadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [usage, setUsage] = useState<UsageRow[]>([])
  const [repairsBy, setRepairsBy] = useState<RepairCountRow[]>([])
  const [room, setRoom] = useState('')

  const loadReports = useCallback(async () => {
    const [u, r] = await Promise.all([usageReport(), repairReport()]).catch(() => [[], []] as [UsageRow[], RepairCountRow[]])
    setUsage(u)
    setRepairsBy(r)
  }, [])
  useEffect(() => { void loadReports() }, [loadReports])

  const preview = useMemo(() => (parsed ? previewImport(parsed, equipment, items) : null), [parsed, equipment, items])
  const inRooms = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of items) if (i.status !== 'retired') m.set(i.item_code, (m.get(i.item_code) ?? 0) + 1)
    return m
  }, [items])
  const rName = (code: string) => { const r = rooms.find((x) => x.code === code); return r ? roomName(r, lang) : code }

  async function download() {
    const wb = await buildEquipmentWorkbook(rooms, equipment, items)
    const buf = await wb.xlsx.writeBuffer()
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'SHM-room-equipment.xlsx'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function upload(f: File | undefined) {
    if (!f) return
    setReadError('')
    setParsed(null)
    try {
      const [m, i] = await Promise.all([readSheet(f, SHEETS.master), readSheet(f, SHEETS.items)])
      setParsed({ ...readEquipmentFile(m as unknown[][], i as unknown[][], rooms, equipment), name: f.name })
    } catch {
      setReadError(t('uploadFailed', lang))
    } finally {
      if (file.current) file.current.value = ''
    }
  }

  async function save() {
    if (!parsed) return
    setBusy(true)
    try {
      await importEquipment(parsed.master, parsed.items, parsed.name)
      setParsed(null)
      await reloadRooms()
      await loadReports()
      toast(t('uploadSaved', lang))
    } catch (e) {
      toast(errorMessage(e, lang), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function downloadReport() {
    const head = (cols: string[]) => cols.map((value) => ({ value, fontWeight: 'bold' as const }))
    const date = (iso: string) => ({ type: Date, value: new Date(iso), format: 'd/m/yyyy' })
    const u = [head(['Room code', 'Room', 'Item code', 'Item', 'Counts', 'First count', 'Latest', 'Used', 'Restocked', 'First counted', 'Last counted']),
      ...usage.map((r) => [{ value: r.room_code }, { value: rName(r.room_code) }, { value: r.item_code }, { value: r.item_name },
        { type: Number, value: r.times_counted }, { type: Number, value: r.first_quantity }, { type: Number, value: r.last_quantity },
        { type: Number, value: r.used }, { type: Number, value: r.restocked }, date(r.first_counted_at), date(r.last_counted_at)])]
    const rp = [head(['Room code', 'Room', 'Item code', 'Item', 'Reports', 'Fixed', 'Not finished', 'Last reported']),
      ...repairsBy.map((r) => [{ value: r.room_code }, { value: rName(r.room_code) }, { value: r.item_code ?? '' }, { value: r.item_name ?? 'Something else' },
        { type: Number, value: r.reports }, { type: Number, value: r.fixed }, { type: Number, value: r.unfinished }, date(r.last_reported_at)])]
    await writeXlsxFile([u, rp] as never, { sheets: ['Use of items', 'Repairs per item'] } as never).toFile('SHM-room-equipment-report.xlsx')
  }

  const shownUsage = usage.filter((r) => !room || r.room_code === room)
  const shownRepairs = repairsBy.filter((r) => !room || r.room_code === room)
  const nothing = parsed && parsed.master.length + parsed.items.length === 0

  return (
    <section className="form equipment-admin">
      <div className="tl-top">
        <h3>{t('equipmentTab', lang)}</h3>
        <div className="row">
          <label className="button-like">
            {t('uploadExcel', lang)}
            <input ref={file} type="file" accept=".xlsx" aria-label={t('uploadExcel', lang)} className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
          <button onClick={() => void download()}>{t('downloadExcel', lang)}</button>
        </div>
      </div>
      <p className="muted small">{t('equipmentAdminHint', lang)}</p>
      {readError && <p className="error" role="alert">{readError}</p>}

      {parsed && preview && (
        <div className="import-preview" role="status">
          <p><strong>{t('fileRead', lang).replace('{file}', parsed.name)}</strong></p>
          <p>{t('importMaster', lang).replace('{a}', String(preview.master_added)).replace('{c}', String(preview.master_changed))}</p>
          <p>{t('importItems', lang).replace('{a}', String(preview.items_added)).replace('{c}', String(preview.items_changed)).replace('{n}', String(preview.items_counted))}</p>
          {parsed.bad.length > 0 && (
            <>
              <p className="warn">{t('importBad', lang)}</p>
              <ul className="plain bad-rows">
                {parsed.bad.slice(0, 30).map((b) => (
                  <li key={`${b.sheet}-${b.row}`}>
                    {t(b.sheet === 'master' ? 'sheetMasterRow' : 'sheetItemsRow', lang).replace('{r}', String(b.row))}: {t(`bad_${b.reason}` as StringKey, lang)}
                  </li>
                ))}
                {parsed.bad.length > 30 && <li>… +{parsed.bad.length - 30}</li>}
              </ul>
            </>
          )}
          {nothing && <p className="warn">{t('importNothing', lang)}</p>}
          <div className="actions">
            <button onClick={() => setParsed(null)}>{t('discard', lang)}</button>
            <button className="primary" disabled={busy || !!nothing} onClick={() => void save()}>{t('saveUpload', lang)}</button>
          </div>
        </div>
      )}

      <h3>{t('masterList', lang)}</h3>
      {equipment.length === 0 ? <p className="muted">{t('noReportData', lang)}</p> : (
        <div className="sheet-scroll">
          <table className="sheet">
            <thead><tr><th>{t('itemCode', lang)}</th><th>{t('item', lang)}</th><th>{t('inRooms', lang)}</th></tr></thead>
            <tbody>
              {equipment.map((e) => <tr key={e.code}><td>{e.code}</td><td>{e.name}{e.note ? <span className="muted small"> · {e.note}</span> : null}</td><td>{inRooms.get(e.code) ?? 0}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}

      <div className="tl-top">
        <h3>{t('reports', lang)}</h3>
        <div className="row">
          <select aria-label={t('allRooms', lang)} value={room} onChange={(e) => setRoom(e.target.value)}>
            <option value="">{t('allRooms', lang)}</option>
            {rooms.map((r) => <option key={r.code} value={r.code}>{r.code} · {roomName(r, lang)}</option>)}
          </select>
          <button onClick={() => void downloadReport()}>{t('downloadReport', lang)}</button>
        </div>
      </div>

      <h4>{t('repairReport', lang)}</h4>
      <p className="muted small">{t('repairReportHint', lang)}</p>
      {shownRepairs.length === 0 ? <p className="muted">{t('noReportData', lang)}</p> : (
        <div className="sheet-scroll">
          <table className="sheet">
            <thead><tr><th>{t('room', lang)}</th><th>{t('item', lang)}</th><th>{t('reportsCount', lang)}</th><th>{t('fixedCount', lang)}</th><th>{t('lastReported', lang)}</th></tr></thead>
            <tbody>
              {shownRepairs.map((r) => (
                <tr key={`${r.room_code}-${r.item_code ?? 'other'}`}>
                  <td>{rName(r.room_code)}</td><td>{r.item_name ?? t('somethingElse', lang)}{r.item_code ? <span className="muted small"> · {r.item_code}</span> : null}</td>
                  <td>{r.reports}</td><td>{r.fixed}</td><td>{formatDate(bkkDate(r.last_reported_at), opts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h4>{t('usageReport', lang)}</h4>
      <p className="muted small">{t('usageHint', lang)}</p>
      {shownUsage.length === 0 ? <p className="muted">{t('noReportData', lang)}</p> : (
        <div className="sheet-scroll">
          <table className="sheet">
            <thead><tr><th>{t('room', lang)}</th><th>{t('item', lang)}</th><th>{t('timesCounted', lang)}</th><th>{t('firstCount', lang)}</th><th>{t('lastCount', lang)}</th><th>{t('used', lang)}</th><th>{t('restocked', lang)}</th></tr></thead>
            <tbody>
              {shownUsage.map((r) => (
                <tr key={`${r.room_code}-${r.item_code}`}>
                  <td>{rName(r.room_code)}</td><td>{r.item_name}<span className="muted small"> · {r.item_code}</span></td>
                  <td>{r.times_counted}</td><td>{r.first_quantity}</td><td>{r.last_quantity}</td><td>{r.used}</td><td>{r.restocked}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
