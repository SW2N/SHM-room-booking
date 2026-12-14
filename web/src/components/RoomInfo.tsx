import { useEffect, useMemo, useState } from 'react'
import { finishedRepairs, reportRepair, saveRoomItems, type Repair } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { t } from '../lib/i18n'
import { fromItems, isUnfinished, itemErrors, newItemRow, toSaveRows, unfinishedIn, type ItemRow } from '../lib/repairs'
import { roomName } from '../lib/search'
import { useData } from '../state/data'
import { useSession } from '../state/session'
import { Modal } from './Modal'
import { RepairList } from './RepairList'
import { useToast } from './Toast'

const OTHER = 'other'

/**
 * A room's equipment and repairs: what is in the room, a form to report something broken, and where each report
 * stands. Admins (HR handles repairs) also edit the list and move reports along.
 */
export function RoomInfo({ room, onClose }: { room: string; onClose: () => void }) {
  const { lang, isAdmin } = useSession()
  const { rooms, items, repairs, reloadRooms } = useData()
  const toast = useToast()
  const r = rooms.find((x) => x.code === room)
  const list = useMemo(() => items.filter((i) => i.room_code === room).sort((a, b) => a.sort - b.sort), [items, room])
  const open = useMemo(() => unfinishedIn(room, repairs), [room, repairs])
  const [finished, setFinished] = useState<Repair[]>([])
  const [editing, setEditing] = useState(false)
  const [rows, setRows] = useState<ItemRow[]>([])
  // Which item the report is about: the first listed until someone picks; OTHER = something not on the list.
  const [picked, setPicked] = useState<string | null>(null)
  const itemId = picked ?? list[0]?.id ?? OTHER
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const loadFinished = () => { finishedRepairs(room).then(setFinished).catch(() => {}) }
  useEffect(loadFinished, [room])

  const errors = useMemo(() => itemErrors(rows), [rows])
  const brokenItems = new Set(open.map((x) => x.item_id).filter(Boolean))
  const repeat = itemId !== OTHER && brokenItems.has(itemId)

  function startEdit() {
    setRows(list.length ? fromItems(list) : [newItemRow()])
    setError('')
    setEditing(true)
  }
  const edit = (key: string, patch: Partial<ItemRow>) => setRows((rs) => rs.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  async function saveList() {
    setError('')
    if (Object.keys(errors).length) return setError(errorMessage(Object.values(errors)[0], lang))
    setBusy(true)
    try {
      await saveRoomItems(room, toSaveRows(rows))
      await reloadRooms()
      setEditing(false)
      toast(t('saved', lang))
    } catch (e) {
      setError(errorMessage(e, lang))
    } finally {
      setBusy(false)
    }
  }

  async function report() {
    setError('')
    if (!text.trim()) return setError(errorMessage('DESCRIPTION_REQUIRED', lang))
    setBusy(true)
    try {
      await reportRepair(room, itemId === OTHER ? null : itemId, text.trim())
      await reloadRooms()
      setText('')
      setPicked(null)
      toast(t('reportSent', lang))
    } catch (e) {
      setError(errorMessage(e, lang))
    } finally {
      setBusy(false)
    }
  }

  if (!r) return null
  return (
    <Modal open wide title={`${t('roomInfo', lang)} · ${roomName(r, lang)}`} onClose={onClose}>
      <section className="room-info">
        <div className="room-info-head">
          <h3>{t('equipment', lang)}</h3>
          {isAdmin && !editing && <button onClick={startEdit}>{t('editList', lang)}</button>}
        </div>

        {!editing && (list.length === 0 ? <p className="muted">{t('noEquipment', lang)}</p> : (
          <ul className="plain equipment">
            {list.map((i) => (
              <li key={i.id}>
                <span>{i.name}{i.quantity > 1 ? ` × ${i.quantity}` : ''}</span>
                {i.note && <span className="muted small"> · {i.note}</span>}
                {brokenItems.has(i.id) && <span className="pill rp-open">{t('needsRepair', lang)}</span>}
              </li>
            ))}
          </ul>
        ))}

        {editing && (
          <div className="form">
            <p className="muted small">{t('equipmentHint', lang)}</p>
            <div className="sheet-scroll">
              <table className="sheet">
                <thead><tr><th>{t('itemName', lang)}</th><th>{t('quantity', lang)}</th><th>{t('itemNote', lang)}</th><th aria-label={t('removeRow', lang)} /></tr></thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.key}>
                      <td>
                        <input aria-label={t('itemName', lang)} value={x.name} maxLength={80} onChange={(e) => edit(x.key, { name: e.target.value })} />
                        {errors[x.key] && <span className="cell-error">{errorMessage(errors[x.key], lang)}</span>}
                      </td>
                      <td><input aria-label={t('quantity', lang)} className="qty" type="number" min={1} max={999} value={x.quantity} onChange={(e) => edit(x.key, { quantity: e.target.value })} /></td>
                      <td><input aria-label={t('itemNote', lang)} value={x.note} maxLength={200} onChange={(e) => edit(x.key, { note: e.target.value })} /></td>
                      <td><button className="link danger-link" aria-label={t('removeRow', lang)} onClick={() => setRows((rs) => rs.filter((y) => y.key !== x.key))}>×</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="sheet-foot">
              <button onClick={() => setRows((rs) => [...rs, newItemRow()])}>{t('addRow', lang)}</button>
              <span className="muted" />
              <button onClick={() => { setEditing(false); setError('') }}>{t('discard', lang)}</button>
              <button className="primary" disabled={busy} onClick={saveList}>{t('saveChanges', lang)}</button>
            </div>
          </div>
        )}
      </section>

      <section className="room-info">
        <h3>{t('reportProblem', lang)}</h3>
        <form className="form" onSubmit={(e) => { e.preventDefault(); void report() }}>
          <label>{t('whatIsBroken', lang)}
            <select value={itemId} onChange={(e) => setPicked(e.target.value)}>
              {list.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              <option value={OTHER}>{t('somethingElse', lang)}</option>
            </select>
          </label>
          {repeat && <p className="warn small">{t('alreadyReported', lang)}</p>}
          <label>{t('whatIsWrong', lang)}
            <textarea rows={3} maxLength={500} placeholder={t('whatIsWrongHint', lang)} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="actions">
            <button className="primary" type="submit" disabled={busy}>{t('sendReport', lang)}</button>
          </div>
        </form>
      </section>
      {error && <p className="error" role="alert">{error}</p>}

      <section className="room-info">
        <h3>{t('unfinishedRepairs', lang)}</h3>
        {open.length === 0 ? <p className="muted">{t('noOpenRepairs', lang)}</p> : <RepairList repairs={open} onChanged={loadFinished} />}
        {finished.filter((x) => !isUnfinished(x)).length > 0 && (
          <>
            <h3>{t('finishedRepairsTitle', lang)}</h3>
            <RepairList repairs={finished} onChanged={loadFinished} />
          </>
        )}
      </section>
    </Modal>
  )
}
