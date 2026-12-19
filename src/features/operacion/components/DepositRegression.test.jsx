import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { DepositDemoModal } from './DepositDemoModal'

const api = vi.hoisted(() => Object.fromEntries([
  'openDepositReport', 'getDepositReport', 'openOverdueDepositReport',
  'captureDepositClosure', 'addDepositReceipt', 'allocateDepositReceipt',
  'declareNoDepositado', 'submitDepositReport', 'openSystemsDepositReport',
  'captureSystemsDepositClosure', 'addSystemsDepositReceipt',
  'allocateSystemsDepositReceipt', 'declareSystemsNoDepositado', 'submitSystemsDepositReport',
].map((name) => [name, vi.fn()])))

vi.mock('../services/depositService', () => api)

const modes = ['normal', 'systems', 'overdue']
const fixture = (available = 0, ready = true) => ({
  id: 'r', state: 'draft', optimistic_version: 7,
  occurrence: { execution_date: '2026-12-17', branch_code: 'TEG-004' },
  closures: [{
    id: 71, closure_date: '2026-12-16', sales_captured: true,
    total_sales: '4589.54', cash_sales: '4589.54', card_sales: '0.00',
    deposited_amount: '3868.00', outstanding_amount: '721.54',
  }],
  receipts: [1202, 1434, 1232].map((amount, index) => ({
    id: 81 + index, reference: `old-${index}`, deposited_amount: amount.toFixed(2),
    allocated_amount: amount.toFixed(2), unallocated_amount: '0.00',
    deposited_on: '2026-12-17', allocations: [],
  })).concat(available ? [{
    id: 90, reference: 'available', deposited_amount: available.toFixed(2),
    unallocated_amount: available.toFixed(2), deposited_on: '2026-12-17', allocations: [],
  }] : []),
  readiness: {
    ready_to_submit: ready,
    blockers: ready ? [] : [{ code: 'receipt_unallocated_amount' }],
  },
})

function mount(mode, report, access = { can_read_draft: true, can_prepare_draft: true, can_submit: true }) {
  api.openDepositReport.mockResolvedValue({ report })
  const context = mode === 'systems'
    ? { systems: { branchId: 'b', report } }
    : mode === 'overdue' ? { overdue: { obligationId: 'o', report, access } } : {}
  return render(<DepositDemoModal tarea={{ id_sucursal_tarea: 44 }} onClose={vi.fn()} {...context} />)
}

function fillReceipt(amount) {
  fireEvent.change(screen.getByLabelText('Monto depositado *'), { target: { value: amount } })
  fireEvent.change(screen.getByLabelText('Referencia *'), { target: { value: 'fourth' } })
  fireEvent.change(screen.getByLabelText('Fecha de depósito *'), { target: { value: '2026-12-17' } })
  fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
}

beforeEach(() => {
  sessionStorage.clear()
  Object.values(api).forEach((mock) => mock.mockReset())
})

it.each(modes)('%s return preserves unsaved form and explicit pending review', async (mode) => {
  const report = fixture()
  const before = JSON.stringify(report)
  mount(mode, report)
  fireEvent.click(await screen.findByRole('button', { name: 'Volver a Resolver depósitos' }))
  expect(screen.getByText('Paso activo: Resolver depósitos')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
  fireEvent.change(screen.getByLabelText('Referencia *'), { target: { value: 'kept' } })
  fireEvent.click(screen.getByRole('button', { name: 'Continuar a Revisar y enviar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Revisar y enviar reporte' }))
  const review = screen.getByRole('dialog', { name: 'Revisar y enviar reporte' })
  expect(within(review).getByText('L 721.54')).toBeInTheDocument()
  fireEvent.click(within(review).getByRole('button', { name: 'Cancelar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Volver a Resolver depósitos' }))
  expect(screen.getByLabelText('Referencia *')).toHaveValue('kept')
  expect(JSON.stringify(report)).toBe(before)
  expect(api.submitDepositReport).not.toHaveBeenCalled()
  expect(api.submitSystemsDepositReport).not.toHaveBeenCalled()
})

it.each(modes.flatMap((mode) => [0, 500, 721.54, 800].map((available) => [mode, available])))(
  '%s limits additional receipts with available balance %s without mutating rejected data',
  async (mode, available) => {
    const report = fixture(available, false)
    const before = JSON.stringify(report)
    mount(mode, report)
    const register = await screen.findByRole('button', { name: 'Registrar depósito' })
    if (available >= 721.54) {
      expect(register).toBeDisabled()
      return
    }
    fireEvent.click(register)
    const capacity = (721.54 - available).toFixed(2)
    expect(screen.getByLabelText('Monto depositado *')).toHaveAttribute('max', capacity)
    fillReceipt((Number(capacity) + 0.01).toFixed(2))
    expect(screen.getByText(`El monto no puede superar L ${capacity}, pendiente por cubrir.`)).toBeInTheDocument()
    expect(api.addDepositReceipt).not.toHaveBeenCalled()
    expect(api.addSystemsDepositReceipt).not.toHaveBeenCalled()
    expect(JSON.stringify(report)).toBe(before)
    const add = mode === 'systems' ? api.addSystemsDepositReceipt : api.addDepositReceipt
    add.mockResolvedValue({ report })
    fillReceipt(capacity)
    await waitFor(() => expect(add).toHaveBeenCalledWith('r', expect.objectContaining({
      deposited_amount: capacity, expected_version: 7,
    })))
  },
)

it.each(modes)('%s failure preserves input and saving locks navigation', async (mode) => {
  const report = fixture()
  const before = JSON.stringify(report)
  let reject
  const add = mode === 'systems' ? api.addSystemsDepositReceipt : api.addDepositReceipt
  add.mockImplementation(() => new Promise((_, rejectRequest) => { reject = rejectRequest }))
  mount(mode, report)
  fireEvent.click(await screen.findByRole('button', { name: 'Volver a Resolver depósitos' }))
  fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
  fillReceipt('721.54')
  expect(screen.getByRole('button', { name: 'Continuar a Revisar y enviar' })).toBeDisabled()
  reject(new Error('failed'))
  expect(await screen.findByText(/No se pudo completar la acción/)).toBeInTheDocument()
  expect(screen.getByLabelText('Referencia *')).toHaveValue('fourth')
  expect(JSON.stringify(report)).toBe(before)
  expect(screen.getByRole('button', { name: 'Continuar a Revisar y enviar' })).toBeEnabled()
})

it.each([
  { can_read_draft: false, can_prepare_draft: true },
  { can_read_draft: true, can_prepare_draft: false },
])('preserves overdue permission gates %j', (access) => {
  mount('overdue', fixture(), access)
  expect(screen.queryByRole('button', { name: 'Volver a Resolver depósitos' })).not.toBeInTheDocument()
})

it.each(modes)('%s routes fourth receipt allocation correctly and sends only on confirmation', async (mode) => {
  const report = fixture()
  const before = JSON.stringify(report)
  const fourth = {
    id: 94, reference: 'fourth', deposited_amount: '721.54', allocated_amount: '0.00',
    unallocated_amount: '721.54', deposited_on: '2026-12-17', allocations: [],
  }
  const added = {
    ...report, optimistic_version: 8, receipts: [...report.receipts, fourth],
    readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount' }] },
  }
  const final = {
    ...report, optimistic_version: 9,
    closures: [{ ...report.closures[0], outstanding_amount: '0.00', deposited_amount: '4589.54' }],
    receipts: [...report.receipts, { ...fourth, allocated_amount: '721.54', unallocated_amount: '0.00' }],
  }
  const add = mode === 'systems' ? api.addSystemsDepositReceipt : api.addDepositReceipt
  const allocate = mode === 'systems' ? api.allocateSystemsDepositReceipt : api.allocateDepositReceipt
  const submit = mode === 'systems' ? api.submitSystemsDepositReport : api.submitDepositReport
  add.mockResolvedValue({ report: added })
  allocate.mockResolvedValue({ report: final })
  submit.mockResolvedValue({ report: { ...final, state: 'submitted' } })
  mount(mode, report)
  fireEvent.click(await screen.findByRole('button', { name: 'Volver a Resolver depósitos' }))
  fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
  fillReceipt('721.54')
  const card = (await screen.findByText('Comprobante fourth')).closest('article')
  fireEvent.change(within(card).getByLabelText('Cierre capturado *'), { target: { value: '71' } })
  expect(within(card).getByLabelText('Monto asignado *')).toHaveValue(721.54)
  fireEvent.click(within(card).getByRole('button', { name: 'Asignar comprobante' }))
  expect(allocate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar asignación' }))
  await waitFor(() => expect(allocate).toHaveBeenCalledWith('r', 94, expect.objectContaining({
    closure_entry_id: mode === 'normal' ? 71 : '71', allocated_amount: '721.54', expected_version: 8,
  })))
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
  expect(submit).not.toHaveBeenCalled()
  expect(within(screen.getByRole('dialog', { name: 'Revisar y enviar reporte' }))
    .getByRole('article', { name: 'Comprobante fourth' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Enviar reporte completo' }))
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  expect(JSON.stringify(report)).toBe(before)
})
