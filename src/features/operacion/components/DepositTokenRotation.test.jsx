import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepositDemoModal } from './DepositDemoModal'
import { capturedClosure, closure, overdueReport, receiptItem, signedToken } from './depositTokenFixtures'

const api = vi.hoisted(() => Object.fromEntries([
  'openDepositReport', 'getDepositReport', 'openOverdueDepositReport',
  'captureDepositClosure', 'addDepositReceipt', 'allocateDepositReceipt',
  'declareNoDepositado', 'submitDepositReport', 'openSystemsDepositReport',
  'captureSystemsDepositClosure', 'addSystemsDepositReceipt',
  'allocateSystemsDepositReceipt', 'declareSystemsNoDepositado', 'submitSystemsDepositReport',
].map((name) => [name, vi.fn()])))
const auth = vi.hoisted(() => ({ perfil: { id: 5 } }))

vi.mock('../services/depositService', () => api)
vi.mock('../../auth/context/AuthContext', () => ({ useAuth: () => auth }))

const obligation = (revision, id = 3) => signedToken({ obligation: id }, revision)
const accessFor = (mode) => ({ can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: mode })
const input = (prefix, index = 0) => document.querySelectorAll(`[name^="${prefix}"]`)[index]
const type = (element, value) => fireEvent.change(element, { target: { value } })
const conflict = () => Object.assign(new Error('stale'), { status: 409, detail: 'stale' })

function openOverdue(revision, report = overdueReport(revision), { id = 3, mode = 'late_gs' } = {}) {
  return render(<DepositDemoModal overdue={{ obligationId: obligation(revision, id), report, access: accessFor(mode) }} onClose={vi.fn()} />)
}

function fillSales(index, amount) {
  type(input('total-sales-', index), amount)
  type(input('cash-sales-', index), amount)
  type(input('card-sales-', index), '0')
}

async function captureFirst() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Capturar ventas' })[0])
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))
}

beforeEach(() => {
  sessionStorage.clear()
  auth.perfil = { id: 5 }
  Object.values(api).forEach((mock) => mock.mockReset())
})

describe.each([
  ['GS', 'late_gs'],
  ['GA or Admin Master', 'substitute_special_situation'],
])('unsaved deposit text for %s when tokens are renewed', (_role, mode) => {
  const captured = (revision, overrides = {}) => overdueReport(revision, {
    closures: [capturedClosure(revision, 0), capturedClosure(revision, 1)],
    readiness: { ready_to_submit: false, blockers: [{ code: 'report_receipt_missing' }] }, ...overrides,
  })

  it('recovers typed sales after a new query and reopening', () => {
    const first = openOverdue(1, undefined, { mode })
    type(input('total-sales-', 0), '125')
    type(input('total-sales-', 1), '777')
    first.unmount()
    openOverdue(2, undefined, { mode })
    expect(input('total-sales-', 0)).toHaveValue(125)
    expect(input('total-sales-', 1)).toHaveValue(777)
  })

  it('keeps the sales typed in another closure and uses the renewed tokens after saving one', async () => {
    api.captureDepositClosure
      .mockResolvedValueOnce({ report: overdueReport(2, { closures: [capturedClosure(2, 0), closure(2, 1)] }) })
      .mockResolvedValueOnce({ report: captured(3) })
    openOverdue(1, undefined, { mode })
    fillSales(0, '100')
    fillSales(1, '777')
    await captureFirst()
    await waitFor(() => expect(document.querySelectorAll('[name^="total-sales-"]')).toHaveLength(1))
    expect(input('total-sales-')).toHaveValue(777)
    expect(input('cash-sales-')).toHaveValue(777)

    await captureFirst()
    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenCalledTimes(2))
    expect(api.captureDepositClosure).toHaveBeenLastCalledWith(
      signedToken({ report: 9 }, 2), signedToken({ entry: 71 }, 2), expect.objectContaining({ total_sales: '777', expected_version: 2 }),
    )
  })

  it('keeps an unsaved declaration reason after saving another one and after reopening', async () => {
    api.declareNoDepositado.mockResolvedValue({ report: captured(2, {
      closures: [capturedClosure(2, 0, { no_depositado_reason: 'Banco cerrado' }), capturedClosure(2, 1)],
    }) })
    const first = openOverdue(1, captured(1), { mode })
    screen.getAllByRole('button', { name: 'Declarar no depositado' }).forEach((button) => fireEvent.click(button))
    type(input('no-deposit-reason-', 0), 'Banco cerrado')
    type(input('no-deposit-reason-', 1), 'Pendiente')
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar declaración' })[0])
    await screen.findByText('No depositado: Banco cerrado')
    expect(input('no-deposit-reason-')).toHaveValue('Pendiente')
    first.unmount()

    openOverdue(3, captured(3, { closures: [capturedClosure(3, 0, { no_depositado_reason: 'Banco cerrado' }), capturedClosure(3, 1)] }), { mode })
    fireEvent.click(screen.getByRole('button', { name: 'Declarar no depositado' }))
    expect(input('no-deposit-reason-')).toHaveValue('Pendiente')
  })

  it('recovers an unsaved receipt after a new query', () => {
    const first = openOverdue(1, captured(1), { mode })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    type(input('deposited-amount'), '50')
    type(input('deposit-reference'), 'REF-NEW')
    type(input('deposited-on'), '2026-11-03')
    first.unmount()
    openOverdue(2, captured(2), { mode })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    expect(input('deposited-amount')).toHaveValue(50)
    expect(input('deposit-reference')).toHaveValue('REF-NEW')
    expect(input('deposited-on')).toHaveValue('2026-11-03')
  })

  it.each(['current', 'historical'])('recovers a %s receipt allocation and sends the renewed tokens', async (target) => {
    const historical = (revision) => ({ ...capturedClosure(revision, 0), id: signedToken({ closure: 40 }, revision), closure_date: '2026-10-20' })
    const report = (revision) => captured(revision, { receipts: [receiptItem(revision, 81), receiptItem(revision, 82)], historical_pending_closures: [historical(revision)] })
    const first = openOverdue(1, report(1), { mode })
    const select = input('closure-', 0)
    type(select, [...select.options].find((option) => option.text.includes(target === 'current' ? '01 de noviembre' : '20 de octubre')).value)
    type(input('allocated-', 0), '33')
    type(input('allocated-', 1), '44')
    first.unmount()

    api.allocateDepositReceipt.mockResolvedValue({ report: report(3) })
    openOverdue(2, report(2), { mode })
    expect(input('allocated-', 0)).toHaveValue(33)
    fireEvent.click(screen.getAllByRole('button', { name: 'Asignar comprobante' })[0])
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar asignación' }))
    await waitFor(() => expect(api.allocateDepositReceipt).toHaveBeenCalledTimes(1))
    const [reportId, receiptId, body] = api.allocateDepositReceipt.mock.calls[0]
    expect([reportId, receiptId]).toEqual([signedToken({ report: 9 }, 2), signedToken({ receipt: 81 }, 2)])
    expect(body).toMatchObject({ allocated_amount: '33', ...(target === 'current'
      ? { closure_entry_id: signedToken({ entry: 71 }, 2) } : { historical_closure_id: signedToken({ closure: 40 }, 2) }) })
    await waitFor(() => expect(input('allocated-', 0)).toHaveValue(null))
    expect(input('allocated-', 1)).toHaveValue(44)
  })

  it('keeps an unconfirmed receipt after a conflict renews the tokens of an identical saved one', async () => {
    const saved = { reference: 'REF-NEW', deposited_on: '2026-11-03', deposited_amount: '50.00', unallocated_amount: '50.00' }
    const report = (revision) => captured(revision, { receipts: [receiptItem(revision, 81, saved)] })
    api.addDepositReceipt.mockRejectedValue(conflict())
    api.openOverdueDepositReport.mockResolvedValue({ report: report(2), access: accessFor(mode) })
    openOverdue(1, report(1), { mode })
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    type(input('deposited-amount'), '50')
    type(input('deposit-reference'), 'REF-NEW')
    type(input('deposited-on'), '2026-11-03')
    fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
    await screen.findByText(/El reporte cambió/)
    await waitFor(() => expect(input('deposit-reference')).toHaveValue('REF-NEW'))
  })

  it('discards the draft once the deposit is submitted', () => {
    const first = openOverdue(1, undefined, { mode })
    type(input('total-sales-', 0), '125')
    first.unmount()
    openOverdue(2, overdueReport(2, { state: 'submitted' }), { mode })
    expect(JSON.stringify(sessionStorage)).not.toContain('125')
  })
})

describe('draft isolation', () => {
  it('recovers the substitute reason after a new query', () => {
    const ready = (revision) => overdueReport(revision, {
      closures: [0, 1].map((index) => capturedClosure(revision, index, { no_depositado_reason: 'Banco cerrado' })),
      readiness: { ready_to_submit: true, blockers: [] },
    })
    const options = { mode: 'substitute_special_situation' }
    const first = openOverdue(1, ready(1), options)
    type(input('substitute-reason'), 'Ausencia')
    first.unmount()
    openOverdue(2, ready(2), options)
    expect(input('substitute-reason')).toHaveValue('Ausencia')
  })

  it('never shares text between two deposits of the same branch, date and shift', () => {
    const other = (revision) => overdueReport(revision, {
      id: signedToken({ report: 10 }, revision),
      closures: [0, 1].map((index) => closure(revision, index, { id: signedToken({ entry: 90 + index }, revision) })),
    })
    const first = openOverdue(1)
    type(input('total-sales-', 0), '125')
    first.unmount()
    const second = openOverdue(2, other(2), { id: 4 })
    expect(input('total-sales-', 0)).toHaveValue(null)
    second.unmount()
    openOverdue(3)
    expect(input('total-sales-', 0)).toHaveValue(125)
  })

  it('never shows one user the text of another in the same tab', () => {
    const first = openOverdue(1)
    type(input('total-sales-', 0), '125')
    first.unmount()
    auth.perfil = { id: 6 }
    const second = openOverdue(2)
    expect(input('total-sales-', 0)).toHaveValue(null)
    second.unmount()
    auth.perfil = { id: 5 }
    openOverdue(3)
    expect(input('total-sales-', 0)).toHaveValue(125)
  })

  it.each([
    ['date', { fecha: '2026-11-03', jornada: 'manana' }],
    ['shift', { fecha: '2026-11-02', jornada: 'tarde' }],
  ])('separates daily GS drafts of the same task by %s', async (_name, next) => {
    const captured = { ...capturedClosure(1, 0), id: 71 }
    api.openDepositReport.mockResolvedValue({ report: overdueReport(1, { closures: [captured] }) })
    const open = async ({ fecha, jornada }) => {
      const view = render(<DepositDemoModal tarea={{ id_sucursal_tarea: 44, jornada }} fecha={fecha} onClose={vi.fn()} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Registrar depósito' }))
      return view
    }
    const today = { fecha: '2026-11-02', jornada: 'manana' }
    const first = await open(today)
    type(input('deposit-reference'), 'REF-DAILY')
    first.unmount()
    const second = await open(next)
    expect(input('deposit-reference')).toHaveValue('')
    second.unmount()
    await open(today)
    expect(input('deposit-reference')).toHaveValue('REF-DAILY')
  })

  it('recovers a Systems draft when the report token is renewed', () => {
    const report = (revision) => overdueReport(revision, { closures: [{ ...closure(revision, 0), id: 71 }] })
    const first = render(<DepositDemoModal systems={{ branchId: 7, report: report(1) }} onClose={vi.fn()} />)
    type(input('total-sales-'), '125')
    first.unmount()
    render(<DepositDemoModal systems={{ branchId: 7, report: report(2) }} onClose={vi.fn()} />)
    expect(input('total-sales-')).toHaveValue(125)
  })
})

describe('allocation to a closure that is no longer available', () => {
  // The daily deposit uses integer ids; an overdue one renews its signed tokens on every response.
  const withIds = (mode, report) => mode === 'overdue' ? report : {
    ...report,
    closures: report.closures.map((item, index) => ({ ...item, id: 70 + index })),
    receipts: report.receipts.map((item, index) => ({ ...item, id: 81 + index })),
  }

  it.each(['daily', 'overdue'])('asks for another closure in the %s deposit after a second receipt covered it', async (mode) => {
    const receipt = (revision, id, overrides) => receiptItem(revision, id, { deposited_amount: '100.00', unallocated_amount: '100.00', ...overrides })
    const report = (revision, first, firstReceipt) => withIds(mode, overdueReport(revision, {
      closures: [capturedClosure(revision, 0, first), capturedClosure(revision, 1)],
      receipts: [receipt(revision, 81, firstReceipt), receipt(revision, 82)],
      readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount' }] },
    }))
    api.openDepositReport.mockResolvedValue({ report: report(1) })
    api.allocateDepositReceipt.mockResolvedValue({ report: report(2,
      { deposited_amount: '100.00', outstanding_amount: '0.00' }, { allocated_amount: '100.00', unallocated_amount: '0.00' }) })
    if (mode === 'overdue') openOverdue(1, report(1))
    else render(<DepositDemoModal tarea={{ id_sucursal_tarea: 44, jornada: 'manana' }} fecha="2026-11-02" onClose={vi.fn()} />)

    await screen.findAllByRole('button', { name: 'Asignar comprobante' })
    const choose = (index, date) => {
      const select = input('closure-', index)
      type(select, [...select.options].find((option) => option.text.includes(date)).value)
    }
    choose(1, '31 de octubre')
    choose(0, '31 de octubre')
    fireEvent.click(screen.getAllByRole('button', { name: 'Asignar comprobante' })[0])
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar asignación' }))
    // The first receipt is fully assigned and no longer has controls.
    await waitFor(() => expect(document.querySelectorAll('[name^="closure-"]')).toHaveLength(1))
    expect([...input('closure-', 0).options].some((option) => option.text.includes('31 de octubre'))).toBe(false)

    fireEvent.click(screen.getAllByRole('button', { name: 'Asignar comprobante' })[0])
    expect(await screen.findByText('Selecciona un cierre capturado.')).toBeInTheDocument()
    expect(input('closure-', 0)).toHaveFocus()
    expect(input('allocated-', 0)).toHaveValue(100)
    expect(screen.queryByRole('button', { name: 'Confirmar asignación' })).not.toBeInTheDocument()
    expect(api.allocateDepositReceipt).toHaveBeenCalledTimes(1)

    choose(0, '01 de noviembre')
    expect(screen.queryByText('Selecciona un cierre capturado.')).not.toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Asignar comprobante' })[0])
    expect(await screen.findByRole('button', { name: 'Confirmar asignación' })).toBeInTheDocument()
  })
})
