import { useState } from 'react'
import { updateRepair, type Repair, type RepairStatus } from '../lib/api'
import { bkkDate, formatDate } from '../lib/dates'
import { errorMessage } from '../lib/errors'
import { t, type StringKey } from '../lib/i18n'
import { roomName } from '../lib/search'
import { useData } from '../state/data'
import { useSession } from '../state/session'
import { useToast } from './Toast'

const STATUSES: RepairStatus[] = ['open', 'in_progress', 'fixed', 'closed']

/**
 * Repair reports, each with where it stands, who reported it and the handler's note. Admins (HR) also get a status
 * picker and a note for the reporter on every row. withRoom adds the room's name (for the all-rooms list).
 */
export function RepairList({ repairs, withRoom, onChanged }: { repairs: Repair[]; withRoom?: boolean; onChanged?: () => void }) {
  const { lang } = useSession()
  if (!repairs.length) return null
  return (
    <ul className="plain repair-list">
      {repairs.map((r) => <RepairRow key={`${r.id}-${r.updated_at}`} repair={r} withRoom={withRoom} onChanged={onChanged} lang={lang} />)}
    </ul>
  )
}

function RepairRow({ repair: r, withRoom, onChanged, lang }: { repair: Repair; withRoom?: boolean; onChanged?: () => void; lang: 'th' | 'en' }) {
  const { opts, isAdmin } = useSession()
  const { rooms, reloadRooms } = useData()
  const toast = useToast()
  const [status, setStatus] = useState<RepairStatus>(r.status)
  const [note, setNote] = useState(r.admin_note ?? '')
  const [busy, setBusy] = useState(false)
  const room = rooms.find((x) => x.code === r.room_code)
  const changed = status !== r.status || note.trim() !== (r.admin_note ?? '')

  async function save() {
    setBusy(true)
    try {
      await updateRepair(r.id, status, note.trim())
      await reloadRooms()
      onChanged?.()
      toast(t('saved', lang))
    } catch (e) {
      toast(errorMessage(e, lang), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="repair-row">
      <div className="repair-head">
        <strong>{withRoom && room ? `${roomName(room, lang)} · ` : ''}{r.item_name ?? t('somethingElse', lang)}</strong>
        <span className={`pill rp-${r.status}`}>{t(`rp_${r.status}` as StringKey, lang)}</span>
      </div>
      <p className="repair-text">{r.description}</p>
      <p className="muted small">
        {t('reportedBy', lang)} {r.reporter_name ?? '—'} · {formatDate(bkkDate(r.created_at), opts)}
        {r.handler_name ? ` · ${t('handledBy', lang)} ${r.handler_name}` : ''}
      </p>
      {!isAdmin && r.admin_note && <p className="repair-note">{r.admin_note}</p>}
      {isAdmin && (
        <div className="row repair-admin">
          <label>{t('status', lang)}
            <select value={status} onChange={(e) => setStatus(e.target.value as RepairStatus)}>
              {STATUSES.map((s) => <option key={s} value={s}>{t(`rp_${s}` as StringKey, lang)}</option>)}
            </select>
          </label>
          <label className="grow">{t('noteForReporter', lang)}
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !changed} onClick={save}>{t('updateRepair', lang)}</button>
        </div>
      )}
    </li>
  )
}
