import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepositDemoModal } from './DepositDemoModal'
import { capturedClosure, overdueReport, receiptItem, signedToken } from './depositTokenFixtures'

const api = vi.hoisted(() => Object.fromEntries([
  'openDepositReport', 'getDepositReport', 'openOverdueDepositReport',
  'captureDepositClosure', 'addDepositReceipt', 'allocateDepositReceipt',
  'declareNoDepositado', 'submitDepositReport', 'openSystemsDepositReport',
  'captureSystemsDepositClosure', 'addSystemsDepositReceipt',
  'allocateSystemsDepositReceipt', 'declareSystemsNoDepositado', 'submitSystemsDepositReport',
].map((name) => [name, vi.fn()])))
const auth = vi.hoisted(() => ({ perfil: null }))

vi.mock('../services/depositService', () => api)
vi.mock('../../auth/context/AuthContext', () => ({ useAuth: () => auth }))

const accessFor = (mode) => ({ can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: mode })
const ready = (revision, overrides = {}) => overdueReport(revision, {
  closures: [capturedClosure(revision, 0, { deposited_amount: '100.00', outstanding_amount: '0.00' })],
  readiness: { ready_to_submit: true, blockers: [] }, ...overrides,
})
const task = { id_sucursal_tarea: 44, jornada: 'manana' }

function openOverdue(report, mode) {
  return render(<DepositDemoModal overdue={{ obligationId: signedToken({ obligation: 3 }, 1), report, access: accessFor(mode) }} onClose={vi.fn()} />)
}

beforeEach(() => {
  sessionStorage.clear()
  auth.perfil = { id: 5, type: 'gerente_sucursal' }
  Object.values(api).forEach((mock) => mock.mockReset())
})

describe.each(['daily', 'overdue', 'Systems'])('receipt balance in the %s deposit', (mode) => {
  const open = async (report) => {
    api.openDepositReport.mockResolvedValue({ report })
    if (mode === 'daily') render(<DepositDemoModal tarea={task} fecha="2026-11-02" onClose={vi.fn()} />)
    else if (mode === 'overdue') openOverdue(report, 'late_gs')
    else render(<DepositDemoModal systems={{ branchId: 8, report }} onClose={vi.fn()} />)
    await screen.findByText('Comprobante REF-81')
  }
  const card = (reference) => screen.getByText(`Comprobante ${reference}`).closest('article')
  const report = (revision, receipts) => overdueReport(revision, {
    closures: [
      capturedClosure(revision, 0, { deposited_amount: '60.00', outstanding_amount: '40.00' }),
      capturedClosure(revision, 1),
    ],
    receipts, readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount' }] },
  })
  const full = (revision, id) => receiptItem(revision, id, {
    allocated_amount: '60.00', unallocated_amount: '0.00',
    allocations: [{ id: signedToken({ allocation: id }, revision), closure_entry_id: capturedClosure(revision, 0).id, allocated_amount: '60.00' }],
  })

  it('marks a fully assigned receipt, keeps its detail and hides only its controls', async () => {
    await open(report(1, [full(1, 81), receiptItem(1, 82, { deposited_amount: '50.00', unallocated_amount: '20.00', allocated_amount: '30.00' })]))

    const assigned = within(card('REF-81'))
    expect(assigned.getByText('Completamente asignado')).toBeInTheDocument()
    expect(assigned.getByText(/Asignado al cierre .*31 de octubre de 2026/)).toHaveTextContent('L 60.00')
    expect(assigned.getByText('Monto asignado')).toBeInTheDocument()
    expect(assigned.queryByLabelText('Cierre capturado *')).not.toBeInTheDocument()
    expect(assigned.queryByLabelText('Monto asignado *')).not.toBeInTheDocument()
    expect(assigned.queryByRole('button', { name: 'Asignar comprobante' })).not.toBeInTheDocument()

    const available = within(card('REF-82'))
    expect(available.queryByText('Completamente asignado')).not.toBeInTheDocument()
    expect(available.getByLabelText('Cierre capturado *')).toBeEnabled()
    expect(available.getByLabelText('Monto asignado *')).toBeEnabled()
    expect(available.getByRole('button', { name: 'Asignar comprobante' })).toBeEnabled()
  })

  it('changes to the assigned state after assigning the whole balance', async () => {
    const allocate = mode === 'Systems' ? api.allocateSystemsDepositReceipt : api.allocateDepositReceipt
    allocate.mockResolvedValue({ report: report(2, [full(2, 81)]) })
    await open(report(1, [receiptItem(1, 81)]))
    const select = within(card('REF-81')).getByLabelText('Cierre capturado *')
    fireEvent.change(select, { target: { value: [...select.options].find((option) => option.text.includes('01 de noviembre')).value } })
    fireEvent.click(within(card('REF-81')).getByRole('button', { name: 'Asignar comprobante' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar asignación' }))

    await waitFor(() => expect(within(card('REF-81')).getByText('Completamente asignado')).toBeInTheDocument())
    expect(allocate).toHaveBeenCalledTimes(1)
    expect(within(card('REF-81')).queryByRole('button', { name: 'Asignar comprobante' })).not.toBeInTheDocument()
  })

  it('shows the assigned state in the final step too', async () => {
    await open(ready(1, { receipts: [full(1, 81)] }))
    expect(screen.getByRole('button', { name: 'Revisar y enviar reporte' })).toBeEnabled()
    expect(within(card('REF-81')).getByText('Completamente asignado')).toBeInTheDocument()
  })

  it('does not claim a receipt is assigned when the server omits its balance', async () => {
    await open(report(1, [receiptItem(1, 81, { unallocated_amount: null })]))
    expect(screen.queryByText('Completamente asignado')).not.toBeInTheDocument()
  })
})
