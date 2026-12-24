import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepositDemoModal } from './DepositDemoModal'

const api = vi.hoisted(() => ({
  openDepositReport: vi.fn(), getDepositReport: vi.fn(), openOverdueDepositReport: vi.fn(), captureDepositClosure: vi.fn(), addDepositReceipt: vi.fn(), allocateDepositReceipt: vi.fn(), declareNoDepositado: vi.fn(), submitDepositReport: vi.fn(),
  openSystemsDepositReport: vi.fn(), captureSystemsDepositClosure: vi.fn(), addSystemsDepositReceipt: vi.fn(), allocateSystemsDepositReceipt: vi.fn(), declareSystemsNoDepositado: vi.fn(), submitSystemsDepositReport: vi.fn(),
}))

vi.mock('../services/depositService', () => api)

const task = { id_sucursal_tarea: 44, tarea: { nombre: 'Depósito diario', modo_cumplimiento: 'deposit' } }
const report = (overrides = {}) => ({
  id: 'opaque-report-id', state: 'draft', optimistic_version: 1,
  occurrence: { execution_date: '2026-11-02', scheduled_shift: 'manana', branch_code: 'NORTE' },
  closures: [{ id: 71, closure_date: '2026-11-01', sales_captured: false, total_sales: null, cash_sales: null, card_sales: null, no_depositado_reason: null }],
  receipts: [], submission: null, ...overrides,
})
const capturedClosure = (overrides = {}) => ({ id: 71, closure_date: '2026-11-01', sales_captured: true, total_sales: '100.00', cash_sales: '70.00', card_sales: '30.00', no_depositado_reason: null, ...overrides })
const backendError = ({ status = 400, detail }) => Object.assign(new Error(detail), { status, detail })
const partiallyCoveredReport = (overrides = {}) => report({
  optimistic_version: 7,
  occurrence: { execution_date: '2026-12-17', branch_code: 'TEG-004' },
  closures: [capturedClosure({
    closure_date: '2026-12-16', total_sales: '4589.54', cash_sales: '4589.54',
    card_sales: '0.00', deposited_amount: '3868.00', outstanding_amount: '721.54',
  })],
  receipts: ['1202.00', '1434.00', '1232.00'].map((amount, index) => ({
    id: 81 + index, reference: `TEG-${index + 1}`, deposited_amount: amount,
    allocated_amount: amount, unallocated_amount: '0.00', deposited_on: '2026-12-17',
    allocations: [{ id: 91 + index, closure_entry_id: 71, allocated_amount: amount }],
  })),
  readiness: { ready_to_submit: true, blockers: [] },
  ...overrides,
})

function renderModal() {
  return render(<DepositDemoModal tarea={task} fecha="2026-11-02" sucursal="Sucursal Norte" onClose={vi.fn()} />)
}

describe('DepositDemoModal', () => {
  beforeEach(() => {
    sessionStorage.clear()
    Object.values(api).forEach((mock) => mock.mockReset())
    api.openDepositReport.mockResolvedValue({ report: report() })
  })

  it.each(['systems', 'overdue'])('clears a stale draft when %s opens a submitted report', async (mode) => {
    const key = mode === 'systems' ? 'deposit-draft:v1:systems:7:opaque-report-id' : 'deposit-draft:v1:overdue:77'
    sessionStorage.setItem(key, JSON.stringify({ sales: { 71: { total_sales: '999' } } }))
    const submitted = report({ state: 'submitted', closures: [capturedClosure()] })
    const props = mode === 'systems'
      ? { systems: { branchId: 7, report: submitted } }
      : { overdue: { obligationId: 77, report: submitted, access: { can_read_draft: true } } }
    render(<DepositDemoModal {...props} onClose={vi.fn()} />)
    await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull())
  })

  it('restores typed sales after closing without persisting validation or confirmation state', async () => {
    const first = renderModal()
    fireEvent.change(await screen.findByLabelText('Ventas totales *'), { target: { value: '125' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    expect(await screen.findByText('Ingresa las ventas en efectivo.')).toBeInTheDocument()
    const saved = JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02'))
    expect(saved.sales['71'].total_sales).toBe('125')
    expect(saved).not.toHaveProperty('fieldErrors')
    expect(saved).not.toHaveProperty('confirmation')
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' }).at(-1))
    first.unmount()
    renderModal()
    expect(await screen.findByLabelText('Ventas totales *')).toHaveValue(125)
    expect(screen.queryByText('Ingresa las ventas en efectivo.')).not.toBeInTheDocument()
  })

  it('does not mix normal, overdue and systems drafts', async () => {
    const first = renderModal()
    fireEvent.change(await screen.findByLabelText('Ventas totales *'), { target: { value: '125' } })
    first.unmount()
    const second = render(<DepositDemoModal overdue={{ obligationId: 44, report: report(), access: { can_read_draft: true, can_prepare_draft: true } }} onClose={vi.fn()} />)
    expect(screen.getByLabelText('Ventas totales *')).toHaveValue(null)
    second.unmount()
    render(<DepositDemoModal systems={{ branchId: 44, report: report() }} onClose={vi.fn()} />)
    expect(screen.getByLabelText('Ventas totales *')).toHaveValue(null)
  })

  it('prunes captured sales after the server confirms them', async () => {
    api.captureDepositClosure.mockResolvedValue({ report: report({ closures: [capturedClosure()] }) })
    renderModal()
    fireEvent.change(await screen.findByLabelText('Ventas totales *'), { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar captura' }))
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).sales).toEqual({}))
  })

  it('prunes a partially applied allocation confirmed by a 409 refresh', async () => {
    const initial = report({
      closures: [capturedClosure({ outstanding_amount: '100.00' })],
      receipts: [{ id: 81, reference: 'REF', deposited_amount: '100.00', unallocated_amount: '100.00', allocations: [] }],
    })
    api.openDepositReport.mockResolvedValue({ report: initial })
    api.allocateDepositReceipt.mockRejectedValue(backendError({ status: 409, detail: 'conflict' }))
    api.getDepositReport.mockResolvedValue({ report: {
      ...initial, receipts: [{ ...initial.receipts[0], unallocated_amount: '50.00', allocations: [{ id: 91, closure_entry_id: 71, allocated_amount: '50.00' }] }],
    } })
    renderModal()
    fireEvent.change(await screen.findByLabelText('Cierre capturado *'), { target: { value: '71' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Asignar comprobante' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar asignación' }))
    await waitFor(() => expect(api.getDepositReport).toHaveBeenCalled())
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).allocations).toEqual({}))
  })

  it('preserves an unconfirmed allocation after another allocation consumes the receipt', async () => {
    const initial = report({
      closures: [capturedClosure({ outstanding_amount: '100.00' })],
      receipts: [{ id: 81, reference: 'REF', deposited_amount: '100.00', unallocated_amount: '100.00', allocations: [] }],
    })
    api.openDepositReport.mockResolvedValue({ report: initial })
    api.allocateDepositReceipt.mockRejectedValue(backendError({ status: 409, detail: 'conflict' }))
    api.getDepositReport.mockResolvedValue({ report: {
      ...initial, receipts: [{ ...initial.receipts[0], unallocated_amount: '0.00', allocations: [{ id: 91, closure_entry_id: 72, allocated_amount: '100.00' }] }],
    } })
    const mounted = renderModal()
    fireEvent.change(await screen.findByLabelText('Cierre capturado *'), { target: { value: '71' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Asignar comprobante' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar asignación' }))
    await waitFor(() => expect(api.getDepositReport).toHaveBeenCalled())
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).allocations['81'])
      .toMatchObject({ closure_entry_id: '71', allocated_amount: '50' }))
    mounted.unmount()
    api.openDepositReport.mockResolvedValue(await api.getDepositReport.mock.results[0].value)
    renderModal()
    await waitFor(() => expect(api.openDepositReport).toHaveBeenCalledTimes(2))
    expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).allocations['81']).toMatchObject({ closure_entry_id: '71', allocated_amount: '50' })
  })

  it('returns to deposits without losing receipts and adds and assigns the fourth receipt before explicit review', async () => {
    const initial = partiallyCoveredReport()
    const fourth = { id: 84, reference: 'TEG-4', deposited_amount: '721.54', allocated_amount: '0.00', unallocated_amount: '721.54', deposited_on: '2026-12-17', allocations: [] }
    const withFourth = {
      ...initial, optimistic_version: 8, receipts: [...initial.receipts, fourth],
      readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount', reference: 'TEG-4', unallocated_amount: '721.54' }] },
    }
    const fullyCovered = {
      ...initial, optimistic_version: 9,
      closures: [{ ...initial.closures[0], deposited_amount: '4589.54', outstanding_amount: '0.00' }],
      receipts: [...initial.receipts, { ...fourth, allocated_amount: '721.54', unallocated_amount: '0.00', allocations: [{ closure_entry_id: 71, allocated_amount: '721.54' }] }],
    }
    api.openDepositReport.mockResolvedValue({ report: initial })
    api.addDepositReceipt.mockResolvedValue({ report: withFourth })
    api.allocateDepositReceipt.mockResolvedValue({ report: fullyCovered })
    renderModal()

    expect(await screen.findByRole('button', { name: 'Revisar y enviar reporte' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Resolver depósitos' }))
    expect(screen.getByText('Paso activo: Resolver depósitos')).toBeInTheDocument()
    initial.receipts.forEach((receipt) => expect(screen.getByText(`Comprobante ${receipt.reference}`)).toBeInTheDocument())
    expect(screen.getByText(/Ventas capturadas · Total: L 4,589.54/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveAttribute('max', '721.54')
    fireEvent.change(screen.getByLabelText('Monto depositado *'), { target: { value: '721.54' } })
    fireEvent.change(screen.getByLabelText('Referencia *'), { target: { value: 'TEG-4' } })
    fireEvent.change(screen.getByLabelText('Fecha de depósito *'), { target: { value: '2026-12-17' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
    await waitFor(() => expect(api.addDepositReceipt).toHaveBeenCalledWith(initial.id, expect.objectContaining({
      deposited_amount: '721.54', reference: 'TEG-4', deposited_on: '2026-12-17', expected_version: 7,
    })))
    const card = (await screen.findByText('Comprobante TEG-4')).closest('article')
    fireEvent.change(within(card).getByLabelText('Cierre capturado *'), { target: { value: '71' } })
    expect(within(card).getByLabelText('Monto asignado *')).toHaveValue(721.54)
    fireEvent.click(within(card).getByRole('button', { name: 'Asignar comprobante' }))
    expect(api.allocateDepositReceipt).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar asignación' }))
    await waitFor(() => expect(api.allocateDepositReceipt).toHaveBeenCalledWith(initial.id, 84, expect.objectContaining({
      closure_entry_id: 71, allocated_amount: '721.54', expected_version: 8,
    })))
    expect(await screen.findByRole('button', { name: 'Revisar y enviar reporte' })).toBeEnabled()
    expect(api.submitDepositReport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar y enviar reporte' }))
    const review = await screen.findByRole('dialog', { name: 'Revisar y enviar reporte' })
    expect(within(review).getByRole('article', { name: 'Comprobante TEG-4' })).toBeInTheDocument()
    expect(within(review).getAllByText('L 0.00').length).toBeGreaterThan(0)
    expect(api.submitDepositReport).not.toHaveBeenCalled()
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
    expect(api.declareNoDepositado).not.toHaveBeenCalled()
    expect(api.openDepositReport).toHaveBeenCalledTimes(1)
    expect(withFourth.receipts.slice(0, 3)).toEqual(initial.receipts)
    expect(fullyCovered.receipts.slice(0, 3)).toEqual(initial.receipts)
  })

  it.each([
    ['0.00', '721.54'],
    ['500.00', '221.54'],
  ])('limits new receipts using only unassigned balance %s, leaving capacity %s', async (available, capacity) => {
    const initial = partiallyCoveredReport()
    const receipts = [...initial.receipts, {
      id: 84, reference: 'PARTIAL', deposited_amount: '600.00', allocated_amount: '100.00',
      unallocated_amount: available, deposited_on: '2026-12-17', allocations: [],
    }]
    const draft = partiallyCoveredReport({
      receipts, readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount' }] },
    })
    api.openDepositReport.mockResolvedValue({ report: draft })
    api.addDepositReceipt.mockResolvedValue({ report: draft })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveAttribute('max', capacity)
    fireEvent.change(screen.getByLabelText('Monto depositado *'), { target: { value: (Number(capacity) + 0.01).toFixed(2) } })
    fireEvent.change(screen.getByLabelText('Referencia *'), { target: { value: 'NEW' } })
    fireEvent.change(screen.getByLabelText('Fecha de depósito *'), { target: { value: '2026-12-17' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
    expect(screen.getByText(`El monto no puede superar L ${capacity}, pendiente por cubrir.`)).toBeInTheDocument()
    expect(api.addDepositReceipt).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Monto depositado *'), { target: { value: capacity } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
    await waitFor(() => expect(api.addDepositReceipt).toHaveBeenCalledWith(draft.id, expect.objectContaining({ deposited_amount: capacity })))
    expect(api.submitDepositReport).not.toHaveBeenCalled()
  })

  it('preserves the explicit choice to review and send with an outstanding balance after returning', async () => {
    api.openDepositReport.mockResolvedValue({ report: partiallyCoveredReport() })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Volver a Resolver depósitos' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar a Revisar y enviar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Revisar y enviar reporte' }))
    const review = await screen.findByRole('dialog', { name: 'Revisar y enviar reporte' })
    expect(within(review).getByText('L 721.54')).toBeInTheDocument()
    expect(within(review).getByRole('button', { name: 'Enviar reporte completo' })).toBeEnabled()
    expect(api.submitDepositReport).not.toHaveBeenCalled()
  })

  it('does not allow extra receipts when returning to already covered closures', async () => {
    const initial = partiallyCoveredReport()
    api.openDepositReport.mockResolvedValue({ report: {
      ...initial, closures: [{ ...initial.closures[0], outstanding_amount: '0.00' }],
    } })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Volver a Resolver depósitos' }))
    expect(screen.getByRole('button', { name: 'Registrar depósito' })).toBeDisabled()
    expect(screen.queryByLabelText('Monto depositado *')).not.toBeInTheDocument()
    expect(api.addDepositReceipt).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Continuar a Revisar y enviar' }))
    expect(screen.getByRole('button', { name: 'Revisar y enviar reporte' })).toBeEnabled()
  })

  it.each([
    { state: 'submitted', canRead: true, canPrepare: true },
    { state: 'draft', canRead: true, canPrepare: false },
    { state: 'draft', canRead: false, canPrepare: true },
  ])('does not allow returning for state $state, read $canRead, prepare $canPrepare', async ({ state, canRead, canPrepare }) => {
    render(<DepositDemoModal overdue={{
      obligationId: 'obligation', report: partiallyCoveredReport({ state }),
      access: { can_read_draft: canRead, can_prepare_draft: canPrepare, can_submit: true },
    }} onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Volver a Resolver depósitos' })).not.toBeInTheDocument()
    expect(api.addDepositReceipt).not.toHaveBeenCalled()
  })

  it('keeps step one limited to sales capture actions', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', unallocated_amount: '70.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    expect(await screen.findByText('Paso activo: Capturar ventas')).toBeInTheDocument()
    expect(screen.queryAllByText('Comprobantes')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Agregar comprobante' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Cierre capturado *')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
  })

  it('captures a server-provided closure and advances to the returned report', async () => {
    api.captureDepositClosure.mockResolvedValue({ report: report({ optimistic_version: 2, closures: [capturedClosure()] }) })
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
    expect(await screen.findByText('Después de guardar, esta captura no podrá modificarse.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar captura' }))
    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({ total_sales: '100.00', cash_sales: '70.00', card_sales: '30.00', expected_version: 1 })))
    expect(await screen.findByText(/Ventas capturadas · Total: L/)).toBeInTheDocument()
  })

  it('uses the Systems capture endpoint instead of the GS endpoint', async () => {
    api.captureSystemsDepositClosure.mockResolvedValue({ report: report({ optimistic_version: 2, closures: [capturedClosure()] }) })
    render(<DepositDemoModal systems={{ branchId: 7, report: report() }} onClose={vi.fn()} />)
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))
    await waitFor(() => expect(api.captureSystemsDepositClosure).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({ expected_version: 1 })))
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
  })

  it('uses the bridge report and preserves its opaque closure identity during an overdue capture', async () => {
    const overdueReport = report({ id: 'opaque-overdue-report', closures: [{ ...report().closures[0], id: 'opaque-closure-entry' }] })
    api.captureDepositClosure.mockResolvedValue({ report: { ...overdueReport, optimistic_version: 2, closures: [capturedClosure({ id: 'opaque-closure-entry' })] } })
    render(<DepositDemoModal tarea={task} fecha="2026-11-02" overdue={{ obligationId: 'opaque-obligation', report: overdueReport, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true } }} onClose={vi.fn()} />)

    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    expect(api.openDepositReport).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))

    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenCalledWith('opaque-overdue-report', 'opaque-closure-entry', expect.objectContaining({ expected_version: 1 })))
  })

  it('renders a submitted overdue report as read-only and gates draft actions by access', async () => {
    render(<DepositDemoModal tarea={task} fecha="2026-11-02" overdue={{ obligationId: 'opaque-obligation', report: report({ state: 'submitted', closures: [capturedClosure()] }), access: { can_read_draft: false, can_prepare_draft: false, can_submit: false } }} onClose={vi.fn()} />)

    expect(await screen.findByText('El reporte vencido ya fue enviado y es de solo lectura.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
  })

  it('uses each overdue access capability as the sole action gate', async () => {
    const draft = report({ closures: [report().closures[0]], readiness: { ready_to_submit: true, blockers: [] } })
    const first = render(<DepositDemoModal overdue={{ obligationId: 'opaque-obligation', report: draft, access: { can_read_draft: true, can_prepare_draft: false, can_submit: true } }} onClose={vi.fn()} />)

    expect(await screen.findByRole('button', { name: 'Capturar ventas' })).toBeDisabled()
    first.unmount()
    render(<DepositDemoModal overdue={{ obligationId: 'opaque-obligation', report: draft, access: { can_read_draft: true, can_prepare_draft: true, can_submit: false } }} onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('supports an operational overdue context without a GS task and refreshes conflicts through its opaque obligation bridge', async () => {
    const ready = report({ id: 'opaque-overdue-report', closures: [capturedClosure({ id: 'opaque-closure-entry', no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } })
    api.submitDepositReport.mockRejectedValue(backendError({ status: 409, detail: 'stale_report' }))
    api.openOverdueDepositReport.mockResolvedValue({ report: ready, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true } })
    render(<DepositDemoModal overdue={{ obligationId: 'opaque-obligation-id', report: ready, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true } }} onClose={vi.fn()} />)

    expect(await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))

    await waitFor(() => expect(api.openOverdueDepositReport).toHaveBeenCalledWith('opaque-obligation-id'))
  })

  it('captures balanced sales without requiring a discrepancy explanation', async () => {
    api.captureDepositClosure.mockResolvedValue({ report: report({ optimistic_version: 2, closures: [capturedClosure()] }) })
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })

    expect(screen.queryByLabelText('Explicación del descuadre')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))

    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({
      total_sales: '100.00', cash_sales: '70.00', card_sales: '30.00', sales_discrepancy_reason: '',
    })))
  })

  it('captures other payment sales with a required detail while keeping the sales discrepancy independent', async () => {
    api.captureDepositClosure.mockResolvedValue({ report: report({ optimistic_version: 2, closures: [capturedClosure({ other_sales: '10.00', other_sales_reason: 'Convenio empresarial' })] }) })
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '20.00' } })
    fireEvent.change(screen.getByLabelText('Otros *'), { target: { value: '10.00' } })

    expect(screen.queryByTestId('sales-discrepancy-panel')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    expect(await screen.findByText('Explica los otros medios de pago.')).toBeInTheDocument()
    expect(api.captureDepositClosure).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Detalle de otros medios *'), { target: { value: '  Convenio empresarial  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))

    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({
      total_sales: '100.00', cash_sales: '70.00', card_sales: '20.00', other_sales: '10.00', other_sales_reason: 'Convenio empresarial', sales_discrepancy_reason: '',
    })))
  })

  it('rejects a negative other payment amount', async () => {
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })
    fireEvent.change(screen.getByLabelText('Otros *'), { target: { value: '-1.00' } })
    fireEvent.change(screen.getByLabelText('Explicación del descuadre *'), { target: { value: 'Prueba' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))

    expect(screen.queryByRole('button', { name: 'Confirmar captura' })).not.toBeInTheDocument()
    expect(await screen.findByText('Ingresa un monto no negativo para otros medios.')).toBeInTheDocument()
  })

  it('shows a localized sales discrepancy warning and requires a focused explanation before capture', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ readiness: { ready_to_submit: false, blockers: [] } }) })
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '20.00' } })

    expect(await screen.findByText(/Descuadre de ventas: L 10\.00/)).toBeInTheDocument()
    expect(screen.queryByText('Resuelto según validación del reporte.')).not.toBeInTheDocument()
    expect(screen.getByText(/Las ventas totales no coinciden con efectivo, tarjeta y otros medios/)).toBeInTheDocument()
    const discrepancyPanel = screen.getByTestId('sales-discrepancy-panel')
    expect(discrepancyPanel).toHaveTextContent('L 100.00 − L 70.00 − L 20.00 − L 0.00 = L 10.00 por justificar')
    expect(within(discrepancyPanel).getByLabelText('Explicación del descuadre *')).toBeInTheDocument()
    const explanation = screen.getByLabelText('Explicación del descuadre *')
    fireEvent.change(explanation, { target: { value: ' \n ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capturar ventas' }))

    expect(await screen.findByText('Explica el descuadre de ventas.')).toBeInTheDocument()
    expect(explanation).toHaveFocus()
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
  })

  it('presents captured sales as a pending deposit and focuses the receipt form from the reconciliation panel', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ deposited_amount: '0.00', outstanding_amount: '4000.00', sales_discrepancy_amount: '0.00' })],
    }) })
    renderModal()

    const card = (await screen.findByText('Cierre del domingo 01 de noviembre de 2026')).closest('article')
    expect(within(card).getByText('L 4,000.00')).toBeInTheDocument()
    expect(within(card).queryByText(/Pendiente de depositar/)).not.toBeInTheDocument()
    expect(screen.queryByText('Descuadre de ventas: L 0.00')).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Registrar comprobante' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveFocus()
  })

  it('shows progress counters for the capture and resolution steps', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [
        capturedClosure({ outstanding_amount: '4000.00' }),
        { ...capturedClosure({ id: 72, closure_date: '2026-11-02' }), sales_captured: false, total_sales: null, cash_sales: null, card_sales: null },
      ],
    }) })
    renderModal()

    const stepList = await screen.findByRole('list', { name: 'Pasos para preparar el depósito' })
    const [captureStep, resolveStep] = within(stepList).getAllByRole('listitem')
    expect(within(captureStep).getByText(/1 de 2/)).toBeInTheDocument()
    expect(within(resolveStep).getByText(/0 de 2/)).toBeInTheDocument()
  })

  it('summarizes pending deposits and available receipt balance in the reconciliation panel', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ outstanding_amount: '4000.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '2000.00', allocated_amount: '0.00', unallocated_amount: '2000.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    const panel = (await screen.findByText('Pendiente por depositar')).closest('fieldset')
    expect(within(panel).getByText('Pendiente por depositar')).toBeInTheDocument()
    expect(within(panel).getByText('L 4,000.00')).toBeInTheDocument()
    expect(within(panel).getByText('Saldo disponible en comprobantes')).toBeInTheDocument()
    expect(within(panel).getByText('L 2,000.00')).toBeInTheDocument()
  })

  it('opens the receipt form from the reconciliation panel and focuses the amount', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ outstanding_amount: '4000.00' })],
    }) })
    renderModal()

    fireEvent.click(await screen.findByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveFocus()
    expect(screen.getByText('Pendiente por cubrir: L 4,000.00')).toBeInTheDocument()
  })

  it('applies a deposit from a closure card by preselection and prefilling the allocation', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [
        capturedClosure({ outstanding_amount: '500.00' }),
        capturedClosure({ id: 72, closure_date: '2026-11-02', outstanding_amount: '4000.00' }),
      ],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '1000.00', allocated_amount: '0.00', unallocated_amount: '1000.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    const secondCard = (await screen.findByText('Cierre del lunes 02 de noviembre de 2026')).closest('article')
    fireEvent.click(within(secondCard).getByRole('button', { name: 'Aplicar depósito' }))

    expect(screen.getByLabelText('Cierre capturado *')).toHaveValue('72')
    expect(screen.getByLabelText('Monto asignado *')).toHaveValue(1000)
    expect(screen.getByLabelText('Monto asignado *')).toHaveFocus()
  })

  it('reveals the receipt form on demand and lets a declaration return to the available actions', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ deposited_amount: '0.00', outstanding_amount: '4000.00' })],
    }) })
    renderModal()

    await screen.findByRole('button', { name: 'Registrar depósito' })
    expect(screen.queryByText('Comprobantes')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByLabelText('Monto depositado *')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar depósito' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Declarar no depositado' }))
    expect(screen.getByRole('button', { name: 'Cancelar declaración' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar declaración' }))
    expect(screen.getByRole('button', { name: 'Registrar depósito' })).toBeInTheDocument()
  })

  it('prioritizes an existing receipt that fully covers the pending closure instead of offering conflicting actions', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ deposited_amount: '0.00', outstanding_amount: '4000.00' })],
      receipts: [{ id: 81, reference: '27637263', deposited_amount: '4000.00', allocated_amount: '0.00', unallocated_amount: '4000.00', deposited_on: '2026-11-25', allocations: [] }],
    }) })
    renderModal()

    expect(await screen.findByText('Comprobante 27637263')).toBeInTheDocument()
    expect(screen.getByText('Disponible para asignar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar comprobante' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Asignar comprobante' })).toBeInTheDocument()
  })

  it('hides no-deposit declarations after any receipt while preserving the remaining receipt capacity', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ deposited_amount: '0.00', outstanding_amount: '3500.00' })],
      receipts: [{ id: 81, reference: 'PARTIAL-1', deposited_amount: '2000.00', allocated_amount: '0.00', unallocated_amount: '2000.00', deposited_on: '2026-11-25', allocations: [] }],
    }) })
    renderModal()

    expect(await screen.findByRole('button', { name: 'Registrar depósito' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar depósito' }))
    expect(screen.getByLabelText('Monto depositado *')).toHaveAttribute('max', '1500.00')
  })

  it('declares a zero-cash closure even though its outstanding amount is zero', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
      closures: [capturedClosure({ total_sales: '8000.00', cash_sales: '0.00', card_sales: '8000.00', deposited_amount: '0.00', outstanding_amount: '0.00' })],
    }) })
    api.declareNoDepositado.mockResolvedValue({ report: report({ optimistic_version: 2, closures: [capturedClosure({ no_depositado_reason: 'Sin ventas en efectivo' })], readiness: { ready_to_submit: true, blockers: [] } }) })
    renderModal()

    fireEvent.click(await screen.findByRole('button', { name: 'Declarar no depositado' }))
    fireEvent.change(screen.getByLabelText('Motivo de no depositado *'), { target: { value: 'Sin ventas en efectivo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar declaración' }))

    await waitFor(() => expect(api.declareNoDepositado).toHaveBeenCalledTimes(1))
    expect(api.declareNoDepositado).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({
      reason: 'Sin ventas en efectivo', expected_version: 1, idempotency_key: expect.any(String),
    }))
  })

  it('keeps the no-deposit action for a zero-cash closure when another receipt exists', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [
        { code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' },
        { code: 'closure_resolution_missing', closure_entry_id: 72, closure_date: '2026-11-02' },
      ] },
      closures: [
        capturedClosure({ total_sales: '0.00', cash_sales: '0.00', card_sales: '0.00', deposited_amount: '0.00', outstanding_amount: '0.00' }),
        capturedClosure({ id: 72, closure_date: '2026-11-02', total_sales: '200.00', cash_sales: '100.00', card_sales: '100.00', deposited_amount: '0.00', outstanding_amount: '100.00' }),
      ],
      receipts: [{ id: 81, reference: 'PARTIAL-1', deposited_amount: '50.00', allocated_amount: '0.00', unallocated_amount: '50.00', deposited_on: '2026-11-25', allocations: [] }],
    }) })
    renderModal()

    const declarations = await screen.findAllByRole('button', { name: 'Declarar no depositado' })
    expect(declarations).toHaveLength(1)
    fireEvent.click(declarations[0])
    fireEvent.change(screen.getByLabelText('Motivo de no depositado *'), { target: { value: 'Cierre sin ventas' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar declaración' }))

    await waitFor(() => expect(api.declareNoDepositado).toHaveBeenCalledTimes(1))
    expect(api.declareNoDepositado).toHaveBeenCalledWith('opaque-report-id', 71, expect.objectContaining({ reason: 'Cierre sin ventas' }))
  })

  it('shows the resolved zero-sales status without deposit actions for a zero-cash closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: true, blockers: [] },
      closures: [capturedClosure({ total_sales: '0.00', cash_sales: '0.00', card_sales: '0.00', deposited_amount: '0.00', outstanding_amount: '0.00' })],
    }) })
    renderModal()

    expect(await screen.findByText('Sin ventas del día.')).toBeInTheDocument()
    expect(screen.queryByText('Declarar no depositado')).not.toBeInTheDocument()
    expect(screen.queryByText('Aplicar depósito')).not.toBeInTheDocument()
  })

  it('shows the resolved no-cash-to-deposit status for a card-only closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: true, blockers: [] },
      closures: [capturedClosure({ total_sales: '8000.00', cash_sales: '0.00', card_sales: '8000.00', deposited_amount: '0.00', outstanding_amount: '0.00' })],
    }) })
    renderModal()

    expect(await screen.findByText('Sin efectivo por depositar.')).toBeInTheDocument()
    expect(screen.queryByText('Declarar no depositado')).not.toBeInTheDocument()
    expect(screen.queryByText('Aplicar depósito')).not.toBeInTheDocument()
  })

  it('sends a per-closure discrepancy explanation without applying it to another closure', async () => {
    const firstClosure = report().closures[0]
    const secondClosure = { ...firstClosure, id: 72, closure_date: '2026-11-02' }
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [firstClosure, secondClosure] }) })
    api.captureDepositClosure
      .mockResolvedValueOnce({ report: report({ optimistic_version: 2, closures: [capturedClosure(), secondClosure] }) })
      .mockResolvedValueOnce({ report: report({ optimistic_version: 3, closures: [capturedClosure(), capturedClosure({ id: 72, closure_date: '2026-11-02' })] }) })
    renderModal()
    const cards = await screen.findAllByRole('article')
    const firstCard = cards.find((card) => card.textContent.includes('domingo 01 de noviembre de 2026'))
    const initialSecondCard = cards.find((card) => card.textContent.includes('lunes 02 de noviembre de 2026'))

    for (const [card, values] of [[firstCard, ['100.00', '70.00', '20.00']], [initialSecondCard, ['100.00', '70.00', '30.00']]]) {
      const inputs = card.querySelectorAll('input[type="number"]')
      fireEvent.change(inputs[0], { target: { value: values[0] } })
      fireEvent.change(inputs[1], { target: { value: values[1] } })
      fireEvent.change(inputs[2], { target: { value: values[2] } })
    }
    fireEvent.change(within(firstCard).getByLabelText('Explicación del descuadre *'), { target: { value: 'El POS no registró una venta.' } })
    fireEvent.click(within(firstCard).getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))

    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenNthCalledWith(1, 'opaque-report-id', 71, expect.objectContaining({ sales_discrepancy_reason: 'El POS no registró una venta.' })))
    const updatedCards = await screen.findAllByRole('article')
    const updatedSecondCard = updatedCards.find((card) => card.textContent.includes('lunes 02 de noviembre de 2026'))
    expect(within(updatedSecondCard).queryByLabelText('Explicación del descuadre *')).not.toBeInTheDocument()
    fireEvent.click(within(updatedSecondCard).getByRole('button', { name: 'Capturar ventas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar captura' }))
    await waitFor(() => expect(api.captureDepositClosure).toHaveBeenNthCalledWith(2, 'opaque-report-id', 72, expect.objectContaining({ sales_discrepancy_reason: '' })))
  })

  it('renders the complete themed Tuvet dialog shell', async () => {
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')

    const backdrop = document.querySelector('.tuvet-modal-backdrop')
    const dialog = screen.getByRole('dialog', { name: 'Registrar depósito' })
    expect(backdrop).toBeInTheDocument()
    expect(document.querySelectorAll('.tuvet-modal')).toHaveLength(1)
    expect(dialog).toHaveClass('tuvet-modal', 'tuvet-modal-wide', 'tema-analiza')
    expect(dialog.querySelector('.tuvet-modal-header .tuvet-icon-btn[aria-label="Cerrar"]')).toBeInTheDocument()
    expect(dialog.querySelector('.deposit-flow')).toBeInTheDocument()
    expect(dialog.querySelector('.tuvet-modal-footer button')).toHaveTextContent('Cerrar')
  })

  it('shows field errors, focuses the first missing sales control, and does not capture incomplete sales', async () => {
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Capturar ventas' }))
    expect(await screen.findByText('Ingresa las ventas totales.')).toBeInTheDocument()
    expect(screen.getByLabelText('Ventas totales *')).toHaveFocus()
    expect(screen.getByLabelText('Ventas totales *')).toHaveAttribute('aria-invalid', 'true')
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
  })

  it('keeps a captured closure sales summary visible and offers no-deposit declaration', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure()] }) })
    renderModal()
    expect(await screen.findByText(/Ventas capturadas · Total: L/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Declarar no depositado' })).toBeEnabled()
  })

  it('does not enable no-deposit declarations until every closure has captured sales', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure(), { ...report().closures[0], id: 72, closure_date: '2026-11-02' }] }) })
    renderModal()
    expect(await screen.findByRole('button', { name: 'Capturar ventas' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
  })

  it('offers a declaration action for every eligible closure after all sales are captured', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure(), capturedClosure({ id: 72, closure_date: '2026-11-02' })] }) })
    renderModal()
    const actions = await screen.findAllByRole('button', { name: 'Declarar no depositado' })
    expect(actions).toHaveLength(2)
    actions.forEach((action) => expect(action).toBeEnabled())
  })

  it('requires a nonblank reason after selecting no-deposit declaration', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure()] }) })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Declarar no depositado' }))
    const reasonField = await screen.findByLabelText('Motivo de no depositado *')
    expect(reasonField).toBeRequired()
    fireEvent.click(screen.getByRole('button', { name: 'Guardar declaración' }))
    expect(api.declareNoDepositado).not.toHaveBeenCalled()
    expect(await screen.findByText('Explica el motivo de no depositado.')).toBeInTheDocument()
    expect(reasonField).toHaveFocus()
  })

  it('sends opaque ids, current version, and an idempotency key, then renders the saved declaration', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ optimistic_version: 9, closures: [capturedClosure({ id: 'opaque-closure-entry' })] }) })
    api.declareNoDepositado.mockResolvedValue({ report: report({ optimistic_version: 10, closures: [capturedClosure({ id: 'opaque-closure-entry', no_depositado_reason: 'Bank service unavailable' })] }) })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Declarar no depositado' }))
    fireEvent.change(screen.getByLabelText('Motivo de no depositado *'), { target: { value: 'Bank service unavailable' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar declaración' }))
    await waitFor(() => expect(api.declareNoDepositado).toHaveBeenCalledWith('opaque-report-id', 'opaque-closure-entry', expect.objectContaining({ reason: 'Bank service unavailable', expected_version: 9, idempotency_key: expect.any(String) })))
    expect(await screen.findByText('No depositado: Bank service unavailable')).toBeInTheDocument()
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).reasons).toEqual({}))
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
  })

  it('adds and assigns a receipt using only server-returned report and closure ids', async () => {
    const captured = report({ optimistic_version: 2, closures: [capturedClosure()] })
    api.openDepositReport.mockResolvedValue({ report: captured })
    api.addDepositReceipt.mockResolvedValue({ report: { ...captured, optimistic_version: 3, receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', unallocated_amount: '70.00', deposited_on: '2026-11-02', allocations: [] }] } })
    api.allocateDepositReceipt.mockResolvedValue({ report: { ...captured, optimistic_version: 4, receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', unallocated_amount: '0.00', deposited_on: '2026-11-02', allocations: [{ id: 91, closure_entry_id: 71, allocated_amount: '70.00' }] }] } })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar depósito' }))
    await screen.findByLabelText('Monto depositado *')
    fireEvent.change(screen.getByLabelText('Monto depositado *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Referencia *'), { target: { value: 'REF-1' } })
    fireEvent.change(screen.getByLabelText('Fecha de depósito *'), { target: { value: '2026-11-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar comprobante' }))
    await screen.findByText('Comprobante REF-1')
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).receipt).toEqual({ deposited_amount: '', reference: '', deposited_on: '' }))
    fireEvent.change(screen.getByLabelText('Cierre capturado *'), { target: { value: '71' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '70.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Asignar comprobante' }))
    expect(api.allocateDepositReceipt).not.toHaveBeenCalled()
    expect(await screen.findByText('Esta asignación no podrá modificarse.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar asignación' }))
    await waitFor(() => expect(api.allocateDepositReceipt).toHaveBeenCalledWith('opaque-report-id', 81, expect.objectContaining({ closure_entry_id: 71, allocated_amount: '70.00', expected_version: 3 })))
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).allocations).toEqual({}))
  })

  it('prefills the assigned amount with the smallest balance when a closure is selected', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ outstanding_amount: '3500.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '2000.00', unallocated_amount: '2000.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    fireEvent.change(await screen.findByLabelText('Cierre capturado *'), { target: { value: '71' } })

    expect(screen.getByLabelText('Monto asignado *')).toHaveValue(2000)
  })

  it('renders historical pending closures as a separate reconciliation section', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      historical_pending_closures: [{ id: 'signed-historical-closure', closure_date: '2026-10-30', total_sales: '90.00', cash_sales: '70.00', card_sales: '20.00', deposited_amount: '40.00', outstanding_amount: '50.00' }],
    }) })
    renderModal()

    const reconciliation = await screen.findByRole('region', { name: 'Conciliación de cierres pendientes' })
    expect(within(reconciliation).getByText('Cierre del viernes 30 de octubre de 2026')).toBeInTheDocument()
    expect(within(reconciliation).getByText('Efectivo del cierre').parentElement).toHaveTextContent('L 70.00')
    expect(within(reconciliation).getByText('Monto ya aplicado').parentElement).toHaveTextContent('L 40.00')
    expect(within(reconciliation).getByText('Pendiente por aplicar').parentElement).toHaveTextContent('L 50.00')
    expect(screen.getByText('Paso activo: Resolver depósitos')).toBeInTheDocument()
    expect(within(reconciliation).getByTestId('pending-closure-metrics')).toHaveAttribute('data-responsive-breakpoints', '375 768 1024 1440')
    expect(within(reconciliation).getByText('Efectivo del cierre').parentElement).toHaveClass('deposit-pending-closure-metric')
  })

  it('assigns a receipt to a historical closure with its opaque selector only', async () => {
    const initial = report({
      optimistic_version: 2,
      closures: [capturedClosure()],
      historical_pending_closures: [{ id: 'signed-historical-closure', closure_date: '2026-10-30', deposited_amount: '40.00', outstanding_amount: '50.00' }],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '50.00', unallocated_amount: '50.00', deposited_on: '2026-11-02', allocations: [] }],
    })
    api.openDepositReport.mockResolvedValue({ report: initial })
    api.allocateDepositReceipt.mockResolvedValue({ report: initial })
    renderModal()

    fireEvent.change(await screen.findByLabelText('Cierre capturado *'), { target: { value: 'historical:signed-historical-closure' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '50.00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Asignar comprobante' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar asignación' }))

    await waitFor(() => expect(api.allocateDepositReceipt).toHaveBeenCalledWith('opaque-report-id', 81, expect.objectContaining({ historical_closure_id: 'signed-historical-closure', allocated_amount: '50.00', expected_version: 2, idempotency_key: expect.any(String) })))
    expect(api.allocateDepositReceipt.mock.calls[0][2]).not.toHaveProperty('closure_entry_id')
  })

  it('offers only historical closures whose backend-projected balance remains positive', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      historical_pending_closures: [
        { id: 'covered-historical-closure', closure_date: '2026-10-29', deposited_amount: '90.00', outstanding_amount: '0.00' },
        { id: 'available-historical-closure', closure_date: '2026-10-30', deposited_amount: '40.00', outstanding_amount: '50.00' },
      ],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '50.00', unallocated_amount: '50.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    const selector = await screen.findByLabelText('Cierre capturado *')
    expect(within(selector).queryByRole('option', { name: 'jueves 29 de octubre de 2026' })).not.toBeInTheDocument()
    expect(within(selector).getByRole('option', { name: 'viernes 30 de octubre de 2026 — pendiente L 50.00' })).toBeInTheDocument()
  })

  it('does not offer allocation or no-deposit actions after a receipt fully resolves its closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ outstanding_amount: '0.00', deposited_amount: '70.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', allocated_amount: '70.00', unallocated_amount: '0.00', deposited_on: '2026-11-02', allocations: [{ id: 91, closure_entry_id: 71, allocated_amount: '70.00' }] }],
    }) })
    renderModal()

    expect(await screen.findByText('Resuelto / Depósito conciliado.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Cierre capturado *')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Monto asignado *')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Asignar comprobante' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agregar comprobante' })).not.toBeInTheDocument()
  })

  it('does not offer a receipt form when the server returns no eligible closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ outstanding_amount: '0.00', deposited_amount: '70.00' })],
      readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount' }] },
    }) })
    renderModal()

    expect(await screen.findByText('Paso activo: Revisar y enviar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agregar comprobante' })).not.toBeInTheDocument()
    expect(screen.getByText('Asigna el monto disponible del comprobante antes de enviar el reporte.')).toBeInTheDocument()
  })

  it('hides receipt allocation when the server omits its available amount', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      receipts: [{ id: 81, reference: 'REF-SIN-SALDO', deposited_amount: '70.00', deposited_on: '2026-11-02', allocations: [] }],
    }) })
    renderModal()

    expect(await screen.findByText('Comprobante REF-SIN-SALDO')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Asignar comprobante' })).not.toBeInTheDocument()
  })

  it('renders allocations returned for a historical closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      historical_pending_closures: [{ id: 'signed-historical-closure', closure_date: '2026-10-30', deposited_amount: '90.00', outstanding_amount: '0.00' }],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '90.00', deposited_on: '2026-11-02', allocations: [{ id: 91, closure_entry_id: null, historical_closure_id: 'signed-historical-closure', allocated_amount: '90.00' }] }],
    }) })
    renderModal()

    expect(await screen.findByText(/Asignado al cierre viernes 30 de octubre de 2026:/)).toBeInTheDocument()
  })

  it('keeps the daily report experience unchanged when there are no historical closures', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure()], historical_pending_closures: [], receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '50.00', unallocated_amount: '50.00', deposited_on: '2026-11-02', allocations: [] }] }) })
    renderModal()

    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    expect(screen.queryByRole('region', { name: 'Conciliación de cierres pendientes' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'domingo 01 de noviembre de 2026' })).toBeInTheDocument()
  })

  it('validates incomplete receipt and allocation forms before sending a request', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure()] }) })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar depósito' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar comprobante' }))
    expect(await screen.findByText('Ingresa el monto depositado.')).toBeInTheDocument()
    expect(screen.getByLabelText('Monto depositado *')).toHaveFocus()
    expect(api.addDepositReceipt).not.toHaveBeenCalled()
  })

  it('validates incomplete allocation before sending a request', async () => {
    const captured = report({ optimistic_version: 2, closures: [capturedClosure()], receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', unallocated_amount: '70.00', deposited_on: '2026-11-02', allocations: [] }] })
    api.openDepositReport.mockResolvedValue({ report: captured })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Asignar comprobante' }))
    expect(await screen.findByText('Selecciona un cierre capturado.')).toBeInTheDocument()
    expect(screen.getByLabelText('Cierre capturado *')).toHaveFocus()
    expect(api.allocateDepositReceipt).not.toHaveBeenCalled()
  })

  it('submits with the current version and renders the server-submitted state', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure({ no_depositado_reason: 'El banco estaba cerrado.' })], readiness: { ready_to_submit: true, blockers: [] } }) })
    api.submitDepositReport.mockResolvedValue({ report: report({ state: 'submitted', optimistic_version: 2, submission: { state: 'submitted', closures: [], receipts: [] } }) })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
    await waitFor(() => expect(api.submitDepositReport).toHaveBeenCalledWith('opaque-report-id', expect.objectContaining({ expected_version: 1 })))
    expect(await screen.findByText('El reporte fue enviado correctamente.')).toBeInTheDocument()
    expect(sessionStorage.getItem('deposit-draft:v1:normal:44:2026-11-02')).toBeNull()
  })

  it('requires and trims a substitute submission reason before a GA can submit an overdue report', async () => {
    const ready = report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } })
    api.submitDepositReport.mockResolvedValue({ report: report({ state: 'submitted', optimistic_version: 2 }) })
    render(<DepositDemoModal overdue={{ obligationId: 'opaque-obligation', report: ready, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: 'substitute_special_situation' } }} onClose={vi.fn()} />)

    const reason = await screen.findByLabelText('Motivo de envío sustituto *')
    const review = screen.getByRole('button', { name: 'Revisar y enviar reporte' })
    expect(reason).toBeRequired()
    expect(review).toBeDisabled()
    fireEvent.change(reason, { target: { value: '   ' } })
    fireEvent.blur(reason)
    expect(await screen.findByText('Explica el motivo del envío sustituto.')).toBeInTheDocument()
    expect(review).toBeDisabled()

    fireEvent.change(reason, { target: { value: '  Cobertura autorizada por ausencia del GS.  ' } })
    expect(review).toBeEnabled()
    fireEvent.click(review)
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))

    await waitFor(() => expect(api.submitDepositReport).toHaveBeenCalledWith('opaque-report-id', expect.objectContaining({
      expected_version: 1,
      idempotency_key: expect.any(String),
      substitute_reason: 'Cobertura autorizada por ausencia del GS.',
    })))
  })

  it('keeps the ordinary GS submission free of substitute reason fields and payload', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } }) })
    api.submitDepositReport.mockResolvedValue({ report: report({ state: 'submitted', optimistic_version: 2 }) })
    renderModal()

    expect(await screen.findByRole('button', { name: 'Revisar y enviar reporte' })).toBeEnabled()
    expect(screen.getByText('Listo para revisión y envío.')).toBeInTheDocument()
    expect(screen.getByText(/lunes 02 de noviembre de 2026/i)).toBeInTheDocument()
    expect(screen.queryByLabelText('Motivo de envío sustituto *')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
    await waitFor(() => expect(api.submitDepositReport).toHaveBeenCalled())
    expect(api.submitDepositReport.mock.calls[0][1]).not.toHaveProperty('substitute_reason')
  })

  it('exposes an operational conflict without losing the recoverable report', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } }) })
    api.submitDepositReport.mockRejectedValue(Object.assign(new Error('deposit_api_disabled'), { status: 409, detail: 'deposit_api_disabled' }))
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
    await waitFor(() => expect(api.submitDepositReport).toHaveBeenCalledWith('opaque-report-id', expect.objectContaining({ expected_version: 1 })))
    expect(await screen.findByText(/no está habilitado actualmente/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revisar y enviar reporte' })).toBeInTheDocument()
  })

  it('explains why a saved draft cannot be sent while its holder covers another branch', async () => {
    const ready = report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } })
    api.openDepositReport.mockResolvedValue({ report: ready })
    api.getDepositReport.mockResolvedValue({ report: ready })
    api.submitDepositReport.mockRejectedValue(backendError({ status: 409, detail: 'holder_covering_another_branch' }))
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
    expect(await screen.findByText('El titular está cubriendo otra sucursal. El borrador se conserva y no se envió.')).toBeInTheDocument()
  })

  it('translates the uncaptured-closure backend detail to the approved Spanish message', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure()] }) })
    api.declareNoDepositado.mockRejectedValue(backendError({ detail: 'All presented closures require captured sales before financial declarations or allocations.' }))
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Declarar no depositado' }))
    fireEvent.change(screen.getByLabelText('Motivo de no depositado *'), { target: { value: 'Banco cerrado' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar declaración' }))
    expect(await screen.findByText('Captura las ventas de todos los cierres presentados antes de declarar un cierre como no depositado o asignar comprobantes.')).toBeInTheDocument()
  })

  it('translates known conflicts to the Spanish recoverable-conflict message', async () => {
    const ready = report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } })
    api.openDepositReport.mockResolvedValue({ report: ready })
    api.submitDepositReport.mockRejectedValue(backendError({ status: 409, detail: 'stale_report' }))
    api.getDepositReport.mockResolvedValue({ report: ready })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
    expect(await screen.findByText('El reporte cambió o ya no admite esta acción. Actualizamos la información para que puedas continuar.')).toBeInTheDocument()
  })

  it('uses a neutral Spanish fallback for unknown backend details', async () => {
    api.openDepositReport.mockRejectedValue(backendError({ detail: 'Unexpected English backend detail.' }))
    renderModal()
    expect(await screen.findByText('No se pudo completar la acción. Revisa los datos e inténtalo de nuevo.')).toBeInTheDocument()
    expect(screen.queryByText('Unexpected English backend detail.')).not.toBeInTheDocument()
  })

  it('shows actionable readiness progress and each closure status without financial balances', async () => {
    const closures = [
      report().closures[0],
      capturedClosure({ id: 72, closure_date: '2026-11-02' }),
      capturedClosure({ id: 73, closure_date: '2026-11-03', no_depositado_reason: 'Banco cerrado' }),
      capturedClosure({ id: 74, closure_date: '2026-11-04' }),
    ]
    api.openDepositReport.mockResolvedValue({ report: report({ closures, receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '50.00', deposited_on: '2026-11-04', allocations: [{ closure_entry_id: 74, allocated_amount: '50.00' }] }], readiness: { ready_to_submit: false, blockers: [{ code: 'closure_sales_missing', closure_entry_id: 71, closure_date: '2026-11-01' }, { code: 'closure_resolution_missing', closure_entry_id: 72, closure_date: '2026-11-02' }] } }) })
    renderModal()

    expect(await screen.findByText('Paso activo: Capturar ventas')).toBeInTheDocument()
    expect(screen.getByText('Paso activo: Capturar ventas')).toBeInTheDocument()
    expect(screen.getByText('Captura las ventas del cierre domingo 01 de noviembre de 2026.')).toBeInTheDocument()
    expect(screen.getByText('Resolver depósitos')).toBeInTheDocument()
    expect(screen.getByText('Revisar y enviar')).toBeInTheDocument()
    expect(screen.getByText('Captura las ventas del cierre domingo 01 de noviembre de 2026.')).toBeInTheDocument()
    expect(screen.getByText('Asigna un comprobante o declara que no hubo depósito para el cierre lunes 02 de noviembre de 2026.')).toBeInTheDocument()
    expect(screen.queryByText('Pendiente de capturar ventas.')).not.toBeInTheDocument()
    expect(screen.queryByText('Ventas capturadas; pendiente de resolver depósito.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('does not offer additional resolution actions for a fully reconciled closure', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ deposited_amount: '100.00', outstanding_amount: '0.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '10.00', allocated_amount: '0.00', unallocated_amount: '10.00', deposited_on: '2026-11-02', allocations: [] }],
      readiness: { ready_to_submit: false, blockers: [] },
    }) })
    renderModal()

    expect(await screen.findByText('Resuelto / Depósito conciliado.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Cierre capturado *')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Monto asignado *')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Asignar comprobante' })).not.toBeInTheDocument()
  })

  it('prioritizes assigning an existing receipt that already covers a pending balance', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ deposited_amount: '70.00', outstanding_amount: '30.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '30.00', allocated_amount: '0.00', unallocated_amount: '30.00', deposited_on: '2026-11-02', allocations: [] }],
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    expect(await screen.findByRole('button', { name: 'Asignar comprobante' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Registrar comprobante' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Declarar no depositado' })).not.toBeInTheDocument()
    expect(within(screen.getByLabelText('Cierre capturado *')).getByRole('option', { name: 'domingo 01 de noviembre de 2026 — pendiente L 30.00' })).toBeInTheDocument()
  })

  it('keeps sales values and trigger focus when capture confirmation is cancelled or closed with Escape', async () => {
    renderModal()
    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    fireEvent.change(screen.getByLabelText('Ventas totales *'), { target: { value: '100.00' } })
    fireEvent.change(screen.getByLabelText('Ventas en efectivo *'), { target: { value: '70.00' } })
    fireEvent.change(screen.getByLabelText('Ventas con tarjeta *'), { target: { value: '30.00' } })
    const trigger = screen.getByRole('button', { name: 'Capturar ventas' })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }))
    expect(api.captureDepositClosure).not.toHaveBeenCalled()
    expect(trigger).toHaveFocus()
    expect(screen.getByLabelText('Ventas totales *')).toHaveValue(100)
    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger).toHaveFocus()
  })

  it('keeps allocation values and trigger focus when allocation confirmation is cancelled', async () => {
    const captured = report({ closures: [capturedClosure()], receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', unallocated_amount: '70.00', deposited_on: '2026-11-02', allocations: [] }] })
    api.openDepositReport.mockResolvedValue({ report: captured })
    renderModal()
    const closureSelect = await screen.findByLabelText('Cierre capturado *')
    fireEvent.change(closureSelect, { target: { value: '71' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '70.00' } })
    const trigger = screen.getByRole('button', { name: 'Asignar comprobante' })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }))
    expect(api.allocateDepositReceipt).not.toHaveBeenCalled()
    expect(trigger).toHaveFocus()
    expect(closureSelect).toHaveValue('71')
    expect(screen.getByLabelText('Monto asignado *')).toHaveValue(70)
  })

  it('opens review only for a ready report and does not submit when review is cancelled', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })], readiness: { ready_to_submit: true, blockers: [] } }) })
    renderModal()
    const review = await screen.findByRole('button', { name: 'Revisar y enviar reporte' })
    expect(screen.getByText('Listo para revisión y envío.')).toBeInTheDocument()
    fireEvent.click(review)
    expect(await screen.findByText('El envío del reporte es definitivo.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(api.submitDepositReport).not.toHaveBeenCalled()
    expect(review).toHaveFocus()
    fireEvent.click(review)
    expect(await screen.findByRole('dialog', { name: 'Revisar y enviar reporte' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(review).toHaveFocus()
  })

  it('renders the final review as separate closure and receipt blocks using exact backend amounts', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ deposited_amount: '100.00', outstanding_amount: '0.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '100.00', allocated_amount: '100.00', unallocated_amount: '0.00', deposited_on: '2026-11-02', allocations: [{ closure_entry_id: 71, allocated_amount: '100.00' }] }],
      readiness: { ready_to_submit: true, blockers: [] },
    }) })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))

    const confirmation = await screen.findByRole('dialog', { name: 'Revisar y enviar reporte' })
    expect(within(confirmation).getByText('Listo para enviar')).toBeInTheDocument()
    expect(within(confirmation).getByText('Todos los comprobantes registrados fueron asignados.')).toBeInTheDocument()
    const closure = within(confirmation).getByRole('article', { name: 'Cierre del domingo 01 de noviembre de 2026' })
    expect(within(closure).getByText('Monto aplicado/depositado')).toBeInTheDocument()
    expect(within(closure).getByText('L 100.00')).toBeInTheDocument()
    expect(within(closure).getByText('Diferencia pendiente de depósito')).toBeInTheDocument()
    expect(within(closure).getByText('L 0.00')).toBeInTheDocument()
    const receipt = within(confirmation).getByRole('article', { name: 'Comprobante REF-1' })
    expect(within(receipt).getByText('Monto depositado')).toBeInTheDocument()
    expect(within(receipt).getByText('Monto asignado')).toBeInTheDocument()
    expect(within(receipt).getByText('Monto disponible')).toBeInTheDocument()
    expect(within(receipt).getAllByText('L 100.00')).toHaveLength(2)
    expect(within(receipt).getByText('L 0.00')).toBeInTheDocument()
    expect(within(confirmation).getByText('El envío del reporte es definitivo.')).toBeInTheDocument()
  })

  it('shows backend financial context without recalculating the closure outstanding amount', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({
        total_sales: '130.00', cash_sales: '100.00', card_sales: '20.00',
        deposited_amount: '40.00', outstanding_amount: '987.65',
        sales_discrepancy_amount: '10.00', sales_discrepancy_reason: 'Ajuste de caja',
      })],
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    expect(await screen.findByText('Efectivo esperado')).toBeInTheDocument()
    expect(screen.getByText('Monto aplicado')).toBeInTheDocument()
    expect(screen.getByText('Pendiente de depósito')).toBeInTheDocument()
    const closureCard = screen.getByText('Cierre del domingo 01 de noviembre de 2026').closest('article')
    expect(within(closureCard).getByText('L 987.65')).toBeInTheDocument()
    expect(screen.getByText(/Descuadre de ventas: L 10\.00/)).toBeInTheDocument()
    expect(screen.getByText('Explicación del descuadre: Ajuste de caja')).toBeInTheDocument()
    expect(screen.queryByText('L 60.00')).not.toBeInTheDocument()
  })

  it('does not invent financial amounts for a closure without captured sales', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_sales_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    await screen.findByText('Cierre del domingo 01 de noviembre de 2026')
    expect(screen.queryByText(/Monto aplicado\/depositado/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Diferencia pendiente de depósito/)).not.toBeInTheDocument()
  })

  it('shows receipt backend amounts and resolved allocation dates without calculating availability', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ outstanding_amount: '31.00', deposited_amount: '69.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', allocated_amount: '7.00', unallocated_amount: '456.78', deposited_on: '2026-11-02', allocations: [{ closure_entry_id: 71, allocated_amount: '7.00' }] }],
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    expect(await screen.findByText('Monto depositado')).toBeInTheDocument()
    expect(screen.getAllByText('Monto asignado')).toHaveLength(2)
    expect(screen.getByText('Disponible para asignar')).toBeInTheDocument()
    const receiptCard = screen.getByText('Comprobante REF-1').closest('article')
    expect(within(receiptCard).getByText('L 456.78')).toBeInTheDocument()
    expect(screen.getByText(/Asignado al cierre domingo 01 de noviembre de 2026:/)).toBeInTheDocument()
    expect(screen.queryByText('L 63.00')).not.toBeInTheDocument()
  })

  it('keeps backend-blocked zero-balance closures in the allocation step', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ id: 'opaque-overdue-closure', closure_date: '2026-12-01', outstanding_amount: '0.00', deposited_amount: '21000.00' })],
      receipts: [{ id: 81, reference: '4232423', deposited_amount: '21000.00', allocated_amount: '0.00', unallocated_amount: '21000.00', deposited_on: '2026-12-02', allocations: [] }],
      readiness: { ready_to_submit: false, blockers: [
        { code: 'closure_resolution_missing', closure_entry_id: 'backend-closure-entry', closure_date: '2026-12-01' },
        { code: 'receipt_unallocated_amount', reference: '4232423', unallocated_amount: '21000.00' },
      ] },
    }) })
    renderModal()

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Paso activo: Resolver depósitos'))
    expect(screen.getByText('Pendiente: el servidor requiere asignar un comprobante.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aplicar depósito' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'martes 01 de diciembre de 2026 — pendiente L 0.00' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('uses backend amounts in allocation confirmation while preserving cancellation and payload', async () => {
    const captured = report({
      closures: [capturedClosure({ outstanding_amount: '333.33', deposited_amount: '70.00' })],
      receipts: [{ id: 81, reference: 'REF-1', deposited_amount: '70.00', allocated_amount: '10.00', unallocated_amount: '222.22', deposited_on: '2026-11-02', allocations: [] }],
      readiness: { ready_to_submit: false, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    })
    api.openDepositReport.mockResolvedValue({ report: captured })
    renderModal()
    const closureSelect = await screen.findByLabelText('Cierre capturado *')
    fireEvent.change(closureSelect, { target: { value: '71' } })
    fireEvent.change(screen.getByLabelText('Monto asignado *'), { target: { value: '12.00' } })
    const trigger = screen.getByRole('button', { name: 'Asignar comprobante' })
    fireEvent.click(trigger)

    expect(await screen.findByText(/Monto disponible del comprobante: L 222\.22/)).toBeInTheDocument()
    expect(screen.getByText(/Pendiente del cierre seleccionado: L 333\.33/)).toBeInTheDocument()
    expect(screen.getByText(/Monto a asignar: L 12\.00/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(trigger).toHaveFocus()
    expect(api.allocateDepositReceipt).not.toHaveBeenCalled()
  })

  it.each([
    ['closure_sales_missing', 'Captura las ventas del cierre domingo 01 de noviembre de 2026.'],
    ['closure_resolution_missing', 'Asigna un comprobante o declara que no hubo depósito para el cierre domingo 01 de noviembre de 2026.'],
    ['report_receipt_missing', 'Agrega al menos un comprobante para poder enviar el reporte.'],
    ['receipt_unallocated_amount', 'Asigna el monto disponible del comprobante antes de enviar el reporte.'],
    ['unexpected_code', 'El reporte tiene una validación pendiente. Actualiza e inténtalo nuevamente.'],
  ])('uses authoritative readiness blocker %s and keeps submission blocked', async (code, message) => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      readiness: { ready_to_submit: false, blockers: [{ code, closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('shows the backend receipt blocker details and never opens final review', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure()],
      receipts: [{ id: 81, reference: 'REF-PENDIENTE', deposited_amount: '100.00', allocated_amount: '75.00', unallocated_amount: '25.50', deposited_on: '2026-11-02', allocations: [] }],
      readiness: { ready_to_submit: false, blockers: [{ code: 'receipt_unallocated_amount', receipt_id: 81, reference: 'REF-PENDIENTE', unallocated_amount: '25.50' }] },
    }) })
    renderModal()

    expect(await screen.findByText('Comprobante REF-PENDIENTE: monto disponible L 25.50. Asigna el monto restante antes de enviar.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('blocks submission when readiness is missing or invalid and opens final review only when backend marks it ready', async () => {
    api.openDepositReport.mockResolvedValueOnce({ report: report({ closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })] }) })
    const first = renderModal()
    expect(await screen.findByText('El reporte tiene una validación pendiente. Actualiza e inténtalo nuevamente.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revisar y enviar reporte' })).toBeDisabled()
    first.unmount()

    api.openDepositReport.mockResolvedValueOnce({ report: report({
      closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })],
      readiness: { ready_to_submit: 'true', blockers: [] },
    }) })
    const second = renderModal()
    expect(await screen.findByRole('button', { name: 'Revisar y enviar reporte' })).toBeDisabled()
    second.unmount()

    api.openDepositReport.mockResolvedValueOnce({ report: report({
      closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })],
      readiness: { ready_to_submit: true, blockers: [] },
    }) })
    renderModal()
    const review = await screen.findByRole('button', { name: 'Revisar y enviar reporte' })
    expect(review).toBeEnabled()
    fireEvent.click(review)
    expect(await screen.findByText('El envío del reporte es definitivo.')).toBeInTheDocument()
  })

  it('blocks contradictory readiness payloads', async () => {
    api.openDepositReport.mockResolvedValue({ report: report({
      closures: [capturedClosure({ no_depositado_reason: 'Banco cerrado' })],
      readiness: { ready_to_submit: true, blockers: [{ code: 'closure_resolution_missing', closure_entry_id: 71, closure_date: '2026-11-01' }] },
    }) })
    renderModal()

    expect(await screen.findByText('Asigna un comprobante o declara que no hubo depósito para el cierre domingo 01 de noviembre de 2026.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revisar y enviar reporte' })).toBeDisabled()
  })
})
