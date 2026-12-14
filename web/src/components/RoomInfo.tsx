import { useEffect, useMemo, useState } from 'react'
import { finishedRepairs, reportRepair, type Repair } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { t, type StringKey } from '../lib/i18n'
import { isUnfinished, unfinishedIn } from '../lib/repairs'
import { roomName } from '../lib/search'
import { useData } from '../state/data'
import { useSession } from '../state/session'
import { Modal } from './Modal'
import { RepairList } from './RepairList'
import { useToast } from './Toast'

const OTHER = 'other'

/**
 * A room's equipment and repairs: what is in the room (from the master list), a form to report something broken,
 * and where each report stands. Admins (HR) change the lists with the Excel file in Admin → Equipment, and move
 * reports along here or in Admin → Repairs.
 */
export function RoomInfo({ room, onClose }: { room: string; onClose: () => void }) {
  const { lang, isAdmin } = useSession()
  const { rooms, equipment, items, repairs, reloadRooms } = useData()
  const toast = useToast()
  const r = rooms.find((x) => x.code === room)
  const names = useMemo(() => new Map(equipment.map((e) => [e.code, e.name])), [equipment])
  // Retired items have left the room; they stay in the database for old reports and the history.
  const list = useMemo(() => items.filter((i) => i.room_code === room && i.status !== 'retired')
    .map((i) => ({ ...i, name: names.get(i.item_code) ?? i.item_code }))
    .sort((a, b) => a.name.localeCompare(b.name)), [items, room, names])
  const open = useMemo(() => unfinishedIn(room, repairs), [room, repairs])
  const [finished, setFinished] = useState<Repair[]>([])
  // Which item the report is about: the first listed until someone picks; OTHER = something not on the list.
  const [picked, setPicked] = useState<string | null>(null)
  const itemId = picked ?? list[0]?.id ?? OTHER
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const loadFinished = () => { finishedRepairs(room).then(setFinished).catch(() => {}) }
  useEffect(loadFinished, [room])

  const brokenItems = new Set(open.map((x) => x.item_id).filter(Boolean))
  const repeat = itemId !== OTHER && brokenItems.has(itemId)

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
        <h3>{t('equipment', lang)}</h3>
        {list.length === 0 ? <p className="muted">{t('noEquipment', lang)}</p> : (
          <ul className="plain equipment">
            {list.map((i) => (
              <li key={i.id}>
                <span>{i.name}{i.quantity !== 1 ? ` × ${i.quantity}` : ''}</span>
                <span className="muted small"> · {i.item_code}{i.note ? ` · ${i.note}` : ''}</span>
                {i.status !== 'working' && <span className={`pill is-${i.status}`}>{t(`is_${i.status}` as StringKey, lang)}</span>}
                {i.status === 'working' && brokenItems.has(i.id) && <span className="pill rp-waiting">{t('needsRepair', lang)}</span>}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && <p className="muted small">{t('equipmentListHint', lang)}</p>}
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
