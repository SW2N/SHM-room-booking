import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  reportRepair: vi.fn().mockResolvedValue({}),
  saveRoomItems: vi.fn().mockResolvedValue(2),
  updateRepair: vi.fn().mockResolvedValue({}),
  finishedRepairs: vi.fn().mockResolvedValue([]),
}))
vi.mock('../lib/api', () => api)
const session = vi.hoisted(() => ({ isAdmin: false }))
vi.mock('../state/session', () => ({
  useSession: () => ({ lang: 'en', opts: { lang: 'en', year: 'CE', format: 'long' }, isAdmin: session.isAdmin }),
}))
const reloadRooms = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('../state/data', () => ({
  useData: () => ({
    rooms: [{ code: 'KT5-3', name_en: 'Champ', name_th: 'แชมป์', building: 'Korn Thong', floor: 5, seats_min: 10, seats_max: 15, size_class: 'XL', sort: 7 }],
    items: [
      { id: 'tv', room_code: 'KT5-3', name: 'TV', quantity: 1, note: null, sort: 1 },
      { id: 'pj', room_code: 'KT5-3', name: 'Projector', quantity: 1, note: 'HDMI only', sort: 2 },
      { id: 'wb', room_code: 'AC2-1', name: 'Whiteboard', quantity: 1, note: null, sort: 1 },
    ],
    repairs: [{
      id: 'r1', room_code: 'KT5-3', item_id: 'pj', item_name: 'Projector', description: 'No picture', status: 'in_progress',
      admin_note: 'Technician on Friday', created_at: '2026-12-10T03:00:00Z', updated_at: '2026-12-11T03:00:00Z', resolved_at: null,
      reported_by: 'u', reporter_name: 'Nok', handler_name: 'HR Admin', room_name_en: 'Champ', room_name_th: 'แชมป์', building: 'Korn Thong',
    }],
    reloadRooms,
  }),
}))
vi.mock('./Toast', () => ({ useToast: () => () => {} }))
import { RoomInfo } from './RoomInfo'

afterEach(() => { cleanup(); vi.clearAllMocks(); session.isAdmin = false })

describe('RoomInfo', () => {
  it("lists only this room's equipment and marks the item with an open repair", () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    const list = document.querySelector('ul.equipment')!
    expect(list.textContent).toContain('TV')
    expect(list.textContent).toContain('Projector')
    expect(list.textContent).not.toContain('Whiteboard')
    expect(list.querySelectorAll('li')[1].textContent).toContain('Repair reported')
  })

  it('reports a problem on the chosen item', async () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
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

  it("shows the reporter where a repair stands and the handler's note, with no admin controls", () => {
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    expect(document.body.textContent).toContain('Being repaired')
    expect(document.body.textContent).toContain('Technician on Friday')
    expect(screen.queryByRole('button', { name: 'Edit list' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
  })

  it('lets an admin edit the list and saves it in order', async () => {
    session.isAdmin = true
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit list' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove row' })[0])
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }))
    const names = screen.getAllByLabelText('Item')
    fireEvent.change(names[names.length - 1], { target: { value: 'Chairs' } })
    const qty = screen.getAllByLabelText('Qty')
    fireEvent.change(qty[qty.length - 1], { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(api.saveRoomItems).toHaveBeenCalledWith('KT5-3', [
      { id: 'pj', name: 'Projector', quantity: 1, note: 'HDMI only' },
      { name: 'Chairs', quantity: 15, note: null },
    ]))
  })

  it('lets an admin move a repair along with a note', async () => {
    session.isAdmin = true
    render(<RoomInfo room="KT5-3" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'fixed' } })
    fireEvent.change(screen.getByLabelText('Note for the reporter'), { target: { value: 'New lamp fitted' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(api.updateRepair).toHaveBeenCalledWith('r1', 'fixed', 'New lamp fitted'))
  })
})
