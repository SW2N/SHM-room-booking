import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  reportRepair: vi.fn().mockResolvedValue({}),
  updateRepair: vi.fn().mockResolvedValue({}),
  finishedRepairs: vi.fn().mockResolvedValue([]),
}))
vi.mock('../lib/api', () => api)
const session = vi.hoisted(() => ({ isAdmin: false }))
vi.mock('../state/session', () => ({
  useSession: () => ({ lang: 'en', opts: { lang: 'en', year: 'CE', format: 'long' }, isAdmin: session.isAdmin }),
}))
const reloadRooms = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const item = (id: string, room_code: string, item_code: string, status = 'working', quantity = 1, note: string | null = null) =>
  ({ id, room_code, item_code, quantity, status, added_on: '2025-03-01', note })
vi.mock('../state/data', () => ({
  useData: () => ({
    rooms: [{ code: 'KT5-3', name_en: 'Champ', name_th: 'แชมป์', building: 'Korn Thong', floor: 5, seats_min: 10, seats_max: 15, size_class: 'XL', sort: 7 }],
    equipment: [{ code: 'TV-01', name: 'TV', note: null }, { code: 'PJT-01', name: 'Projector', note: null },
      { code: 'WB-01', name: 'Whiteboard', note: null }, { code: 'PEN-01', name: 'Red pen', note: null }, { code: 'FAX-01', name: 'Fax', note: null }],
    items: [
      item('tv', 'KT5-3', 'TV-01'),
      item('pj', 'KT5-3', 'PJT-01', 'under_repair', 1, 'HDMI only'),
      item('pen', 'KT5-3', 'PEN-01', 'lost', 10),
      item('fax', 'KT5-3', 'FAX-01', 'retired'),
      item('wb', 'AC2-1', 'WB-01'),
    ],
    repairs: [{
      id: 'r1', room_code: 'KT5-3', item_id: 'pj', item_code: 'PJT-01', item_name: 'Projector', description: 'No picture', status: 'under_repair',
      assigned_to: 'Somchai', admin_note: 'Technician on Friday', created_at: '2026-12-10T03:00:00Z', updated_at: '2026-12-11T03:00:00Z', resolved_at: null,
      reported_by: 'u', reporter_name: 'Nok', handler_name: 'HR Admin', room_name_en: 'Champ', room_name_th: 'แชมป์', building: 'Korn Thong',
    }],
    reloadRooms,
  }),
}))
vi.mock('./Toast', () => ({ useToast: () => () => {} }))
import { RoomInfo } from './RoomInfo'

afterEach(() => { cleanup(); vi.clearAllMocks(); session.isAdmin = false })

describe('RoomInfo', () => {
  it("lists this room's items by name from the master list, with their status, and leaves out retired ones", () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    const rows = [...document.querySelectorAll('ul.equipment li')].map((li) => li.textContent)
    expect(rows).toEqual(['Projector · PJT-01 · HDMI onlyUnder repair', 'Red pen × 10 · PEN-01Lost', 'TV · TV-01'])
  })

  it('reports a problem on the chosen item', async () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText("What's broken"), { target: { value: 'tv' } })
    fireEvent.change(screen.getByLabelText("What's wrong"), { target: { value: ' Remote missing ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(api.reportRepair).toHaveBeenCalledWith('KT5-3', 'tv', 'Remote missing'))
    expect(reloadRooms).toHaveBeenCalled()
  })

  it('reports something not on the list with no item', async () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText("What's broken"), { target: { value: 'other' } })
    fireEvent.change(screen.getByLabelText("What's wrong"), { target: { value: 'Air conditioner is loud' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }))
    await waitFor(() => expect(api.reportRepair).toHaveBeenCalledWith('KT5-3', null, 'Air conditioner is loud'))
  })

  it('says when the chosen item is already reported, and asks for a description', async () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText("What's broken"), { target: { value: 'pj' } })
    expect(document.body.textContent).toContain('already reported')
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }))
    expect(screen.getByRole('alert').textContent).toBe("Say what's wrong.")
    expect(api.reportRepair).not.toHaveBeenCalled()
  })

  it('shows the reporter where a repair stands, who is fixing it and the note, with no admin controls', () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    expect(document.querySelector('.repair-row .pill')!.textContent).toBe('Under repair')
    expect(document.body.textContent).toContain('Being fixed by Somchai')
    expect(document.body.textContent).toContain('Technician on Friday')
    expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
    expect(document.body.textContent).not.toContain('Admin → Equipment')
  })

  it('lets an admin move a repair along, with who is fixing it and a note', async () => {
    session.isAdmin = true
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    expect(document.body.textContent).toContain('Admin → Equipment')
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'fixed' } })
    fireEvent.change(screen.getByLabelText('Note for the reporter'), { target: { value: 'New lamp fitted' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(api.updateRepair).toHaveBeenCalledWith('r1', 'fixed', 'New lamp fitted', 'Somchai'))
  })
})
