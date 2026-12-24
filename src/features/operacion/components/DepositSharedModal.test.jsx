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

const ALREADY_SENT = 'The deposit was already sent by another authorized actor.'
const ANOTHER_PERSON = 'Otra persona autorizada ya envió este depósito. No se realizó otro envío y el reporte quedó de solo lectura.'
const SENT = 'Este depósito ya fue enviado y quedó de solo lectura.'
const NO_LONGER_EDITABLE = 'Este depósito ya fue enviado. Tu último cambio no se guardó y el reporte quedó de solo lectura.'
const conflict = (detail) => Object.assign(new Error(detail), { status: 409, detail })
const accessFor = (mode) => ({ can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: mode })
const ready = (revision, overrides = {}) => overdueReport(revision, {
  closures: [capturedClosure(revision, 0, { deposited_amount: '100.00', outstanding_amount: '0.00' })],
  readiness: { ready_to_submit: true, blockers: [] }, ...overrides,
})
const task = { id_sucursal_tarea: 44, jornada: 'manana' }

function openOverdue(report, mode, handlers = {}) {
  return render(<DepositDemoModal overdue={{ obligationId: signedToken({ obligation: 3 }, 1), report, access: accessFor(mode) }} onClose={vi.fn()} {...handlers} />)
}

async function submit() {
  const reason = screen.queryByLabelText('Motivo de envío sustituto *')
  if (reason) fireEvent.change(reason, { target: { value: 'Ausencia autorizada' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
}

beforeEach(() => {
  sessionStorage.clear()
  auth.perfil = { id: 5, type: 'gerente_sucursal' }
  Object.values(api).forEach((mock) => mock.mockReset())
})

// The modal has a close icon and a footer button with the same name.
const closeModal = () => fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' }).at(-1))

describe.each([
  ['GS', 'gerente_sucursal', 'late_gs', 'Depósito de tu sucursal'],
  ['GA', 'gerente_area', 'substitute_special_situation', 'Preparación sustitutiva autorizada'],
  ['Admin Master', 'admin_master', 'substitute_special_situation', 'Preparación sustitutiva autorizada'],
])('overdue deposit already sent, seen by %s', (_role, type, mode, subtitle) => {
  beforeEach(() => { auth.perfil = { id: 5, type } })

  // On a sent report the backend returns the mode of whoever sent it, not of the viewer.
  const senderMode = mode === 'late_gs' ? 'substitute_special_situation' : 'late_gs'

  it('names the other person, leaves the report read only and refreshes the page on close', async () => {
    const handlers = { onClose: vi.fn(), onSubmitted: vi.fn() }
    api.submitDepositReport.mockRejectedValue(conflict(ALREADY_SENT))
    api.openOverdueDepositReport.mockResolvedValue({ report: ready(2, { state: 'submitted' }), access: { can_read_draft: false, can_prepare_draft: false, can_submit: false, submission_mode: senderMode } })
    openOverdue(ready(1), mode, handlers)
    expect(screen.getByText(subtitle)).toBeInTheDocument()
    await submit()

    expect(await screen.findByText(ANOTHER_PERSON)).toBeInTheDocument()
    expect(screen.getByText(subtitle)).toBeInTheDocument()
    expect(screen.queryByText(/El reporte cambió|ya fue enviado y es de solo lectura/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
    expect(sessionStorage).toHaveLength(0)
    expect(handlers.onSubmitted).not.toHaveBeenCalled()
    closeModal()
    expect(handlers.onSubmitted).toHaveBeenCalledTimes(1)
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
  })

  it('says the report was sent when it changes while editing, without naming who sent it', async () => {
    api.captureDepositClosure.mockRejectedValue(conflict('Closure values may only be captured for draft reports.'))
    api.openOverdueDepositReport.mockResolvedValue({ report: overdueReport(2, { state: 'submitted' }), access: null })
    openOverdue(overdueReport(1), mode)
    const card = screen.getAllByRole('button', { name: 'Capturar ventas' })[0].closest('article')
    for (const label of ['Ventas totales *', 'Ventas en efectivo *']) fireEvent.change(within(card).getByLabelText(label), { target: { value: '100' } })
    fireEvent.change(within(card).getByLabelText('Ventas con tarjeta *'), { target: { value: '0' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))

    expect(await screen.findByText(NO_LONGER_EDITABLE)).toBeInTheDocument()
    expect(screen.queryByText(/Otra persona/)).not.toBeInTheDocument()
  })

  it('keeps the clear message when the report cannot be refreshed', async () => {
    api.submitDepositReport.mockRejectedValue(conflict(ALREADY_SENT))
    api.openOverdueDepositReport.mockRejectedValue(new Error('offline'))
    openOverdue(ready(1), mode)
    await submit()
    expect(await screen.findByText(ANOTHER_PERSON)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
    expect(sessionStorage).toHaveLength(0)
  })

  it.each([
    ['not_found', 404],
    ['A deposit report cannot be reopened or submitted again.', 409],
  ])('says the deposit was sent when the submission answers %s, without naming who sent it', async (detail, status) => {
    api.submitDepositReport.mockRejectedValue(Object.assign(new Error(detail), { status, detail }))
    api.openOverdueDepositReport.mockResolvedValue({ report: ready(2, { state: 'submitted' }), access: null })
    openOverdue(ready(1), mode)
    await submit()
    expect(await screen.findByText(SENT)).toBeInTheDocument()
    expect(screen.queryByText(/Otra persona|No se pudo completar|no se guardó/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('keeps the usual error when a missing resource does not mean the deposit was sent', async () => {
    api.submitDepositReport.mockRejectedValue(Object.assign(new Error('not_found'), { status: 404, detail: 'not_found' }))
    api.openOverdueDepositReport.mockRejectedValue(Object.assign(new Error('not_found'), { status: 404, detail: 'not_found' }))
    openOverdue(ready(1), mode)
    await submit()
    expect(await screen.findByText(/No se pudo completar la acción/)).toBeInTheDocument()
    expect(screen.queryByText(/ya fue enviado|ya envió/)).not.toBeInTheDocument()
  })

  it('keeps the usual message for a conflict on a report that is still a draft', async () => {
    const handlers = { onClose: vi.fn(), onSubmitted: vi.fn() }
    api.submitDepositReport.mockRejectedValue(conflict('Deposit report version is stale.'))
    api.openOverdueDepositReport.mockResolvedValue({ report: ready(2), access: accessFor(mode) })
    openOverdue(ready(1), mode, handlers)
    await submit()
    expect(await screen.findByText(/El reporte cambió o ya no admite esta acción/)).toBeInTheDocument()
    closeModal()
    expect(handlers.onSubmitted).not.toHaveBeenCalled()
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
  })
})

it('names the other person in the daily GS deposit', async () => {
  api.openDepositReport.mockResolvedValue({ report: ready(1) })
  api.getDepositReport.mockResolvedValue({ report: ready(2, { state: 'submitted' }) })
  api.submitDepositReport.mockRejectedValue(conflict(ALREADY_SENT))
  render(<DepositDemoModal tarea={task} fecha="2026-11-02" onClose={vi.fn()} />)
  await screen.findByRole('button', { name: 'Volver a Resolver depósitos' })
  await submit()
  expect(await screen.findByText(ANOTHER_PERSON)).toBeInTheDocument()
  expect(screen.queryByText('El reporte fue enviado correctamente.')).not.toBeInTheDocument()
})

it('leaves the Systems conflict message unchanged', async () => {
  const report = ready(1)
  api.openSystemsDepositReport.mockResolvedValue({ report: ready(2, { state: 'submitted' }) })
  api.submitSystemsDepositReport.mockRejectedValue(conflict('A deposit report cannot be reopened or submitted again.'))
  render(<DepositDemoModal systems={{ branchId: 8, report }} onClose={vi.fn()} />)
  await submit()
  expect(await screen.findByText(/El reporte cambió o ya no admite esta acción/)).toBeInTheDocument()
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
