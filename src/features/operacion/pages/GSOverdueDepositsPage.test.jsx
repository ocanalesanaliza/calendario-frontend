import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GSOverdueDepositsPage from './GSOverdueDepositsPage'
import { capturedClosure, overdueReport, signedToken } from '../components/depositTokenFixtures'

const service = vi.hoisted(() => ({ getDepositCompliance: vi.fn(), openOverdueDepositReport: vi.fn(), submitDepositReport: vi.fn() }))

vi.mock('../services/depositService', () => service)
vi.mock('../../auth/context/AuthContext', () => ({ useAuth: () => ({ perfil: { id: 5, type: 'gerente_sucursal' } }) }))

const obligation = (revision, id = 3) => signedToken({ obligation: id }, revision)
const item = (revision, overrides = {}) => ({
  id: obligation(revision), branch_name: 'Sucursal Norte', execution_date: '2026-11-02', can_prepare: true, ...overrides,
})
const listed = (...items) => ({ branches: [], gs_overdue_deposits: items })
const editable = { can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: 'late_gs' }
const readOnly = { can_read_draft: false, can_prepare_draft: false, can_submit: false, submission_mode: null }
const readyReport = (revision) => overdueReport(revision, {
  closures: [capturedClosure(revision, 0, { deposited_amount: '100.00', outstanding_amount: '0.00' })],
  readiness: { ready_to_submit: true, blockers: [] },
})
const prepare = () => screen.findByRole('button', { name: /^Preparar depósito vencido de Sucursal Norte/ })
const failure = (status, detail) => Object.assign(new Error(detail), { status, detail })

async function submitReport() {
  fireEvent.click(await prepare())
  fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))
}

// The modal has a close icon and a footer button with the same name.
const closeModal = () => fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' }).at(-1))

describe('GSOverdueDepositsPage', () => {
  beforeEach(() => {
    sessionStorage.clear()
    Object.values(service).forEach((mock) => mock.mockReset())
    service.getDepositCompliance.mockResolvedValue(listed(item(1)))
  })

  it('lists only the covered overdue deposits sent for the GS', async () => {
    service.getDepositCompliance.mockResolvedValue({
      branches: [{ name: 'Sucursal Ordinaria', obligations: [{ id: 'ordinary', execution_date: '2026-11-05', can_prepare_substitute: true, substitute_eligibility: 'special_situation_applicable', special_situation: 'Incapacidad privada' }] }],
      gs_overdue_deposits: [item(1), item(1, { id: obligation(1, 4), execution_date: '2026-11-03' })],
    })
    render(<GSOverdueDepositsPage />)

    expect(await screen.findByText('Depósito del 2 de noviembre de 2026')).toBeInTheDocument()
    expect(screen.getByText('Depósito del 3 de noviembre de 2026')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Depósitos vencidos' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Preparar depósito vencido/ })).toHaveLength(2)
    expect(screen.queryByText('Sucursal Ordinaria')).not.toBeInTheDocument()
    expect(screen.queryByText(/Incapacidad privada|sustitut/i)).not.toBeInTheDocument()
  })

  it('shows the empty state only for an empty valid list', async () => {
    service.getDepositCompliance.mockResolvedValue(listed())
    render(<GSOverdueDepositsPage />)
    expect(await screen.findByText('No tienes depósitos vencidos para preparar.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['a request failure', () => Promise.reject(new Error('offline'))],
    ['a missing list', () => Promise.resolve({ branches: [] })],
    ['an item without can_prepare', () => Promise.resolve(listed(item(1, { can_prepare: undefined })))],
    ['an item without id', () => Promise.resolve(listed(item(1, { id: '' })))],
    ['an item with an invalid date', () => Promise.resolve(listed(item(1, { execution_date: null })))],
  ])('reports %s as an error and recovers with a retry', async (_case, response) => {
    service.getDepositCompliance.mockImplementationOnce(response)
    render(<GSOverdueDepositsPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible cargar los depósitos vencidos.')
    expect(screen.queryByText('No tienes depósitos vencidos para preparar.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await prepare()).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps a deposit visible without an action while the GS cannot prepare it', async () => {
    service.getDepositCompliance.mockResolvedValue(listed(item(1, { can_prepare: false })))
    render(<GSOverdueDepositsPage />)

    expect(await screen.findByText('Sucursal Norte')).toBeInTheDocument()
    expect(screen.getByText('No puedes prepararlo en este momento.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Preparar depósito/ })).not.toBeInTheDocument()
    expect(service.openOverdueDepositReport).not.toHaveBeenCalled()
  })

  it('opens the shared deposit form with the current token and a GS subtitle', async () => {
    service.openOverdueDepositReport.mockResolvedValue({ report: overdueReport(1), access: editable })
    render(<GSOverdueDepositsPage />)
    fireEvent.click(await prepare())

    const dialog = await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })
    expect(service.openOverdueDepositReport).toHaveBeenCalledWith(obligation(1))
    expect(dialog).toHaveTextContent('Depósito de tu sucursal')
    expect(dialog).not.toHaveTextContent(/sustitut/i)
  })

  it('explains that a deposit is no longer available and reloads the list on request', async () => {
    service.openOverdueDepositReport.mockRejectedValue(failure(404, 'not_found'))
    render(<GSOverdueDepositsPage />)
    fireEvent.click(await prepare())

    expect(await screen.findByRole('alert')).toHaveTextContent('Este depósito ya no está disponible para ti.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    service.getDepositCompliance.mockResolvedValue(listed())
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar lista' }))
    expect(await screen.findByText('No tienes depósitos vencidos para preparar.')).toBeInTheDocument()
  })

  it('opens an already sent deposit as read only without exposing the special situation', async () => {
    service.openOverdueDepositReport.mockResolvedValue({
      report: overdueReport(1, { state: 'submitted', submission: { resolution: { reason: 'Motivo privado', special_situation: { type: 'Incapacidad' } } } }),
      access: readOnly,
    })
    render(<GSOverdueDepositsPage />)
    fireEvent.click(await prepare())

    const dialog = await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })
    expect(dialog).toHaveTextContent('El reporte vencido ya fue enviado y es de solo lectura.')
    expect(dialog).not.toHaveTextContent(/Motivo privado|Incapacidad|sustitut/i)
    expect(screen.queryByRole('button', { name: 'Revisar y enviar reporte' })).not.toBeInTheDocument()
  })

  it('submits without a substitute reason and reloads the list on close', async () => {
    service.openOverdueDepositReport.mockResolvedValue({ report: readyReport(1), access: editable })
    service.submitDepositReport.mockResolvedValue({ report: overdueReport(2, { state: 'submitted' }) })
    render(<GSOverdueDepositsPage />)
    await submitReport()

    expect(await screen.findByText('El reporte vencido ya fue enviado y es de solo lectura.')).toBeInTheDocument()
    expect(service.submitDepositReport).toHaveBeenCalledWith(readyReport(1).id, { expected_version: 1, idempotency_key: expect.any(String) })
    service.getDepositCompliance.mockResolvedValue(listed())
    closeModal()
    expect(await screen.findByText('No tienes depósitos vencidos para preparar.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('refreshes the list when the submission finishes after closing the form', async () => {
    let finish
    service.openOverdueDepositReport.mockResolvedValue({ report: readyReport(1), access: editable })
    service.submitDepositReport.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    render(<GSOverdueDepositsPage />)
    await submitReport()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(service.getDepositCompliance).toHaveBeenCalledTimes(2))
    service.getDepositCompliance.mockResolvedValue(listed())
    finish({ report: overdueReport(2, { state: 'submitted' }) })
    expect(await screen.findByText('No tienes depósitos vencidos para preparar.')).toBeInTheDocument()
  })

  it('says that another person already sent the deposit and removes it on close', async () => {
    service.openOverdueDepositReport
      .mockResolvedValueOnce({ report: readyReport(1), access: editable })
      .mockResolvedValueOnce({ report: overdueReport(2, { state: 'submitted' }), access: readOnly })
    service.submitDepositReport.mockRejectedValue(failure(409, 'The deposit was already sent by another authorized actor.'))
    render(<GSOverdueDepositsPage />)
    await submitReport()

    expect(await screen.findByText(/^Otra persona autorizada ya envió este depósito\./)).toBeInTheDocument()
    service.getDepositCompliance.mockResolvedValue(listed())
    closeModal()
    await waitFor(() => expect(screen.queryByText('Sucursal Norte')).not.toBeInTheDocument())
  })

  it('keeps the list visible and offers a retry when the reload after closing fails', async () => {
    service.openOverdueDepositReport.mockResolvedValue({ report: overdueReport(1), access: editable })
    render(<GSOverdueDepositsPage />)
    fireEvent.click(await prepare())
    await screen.findByRole('dialog')
    service.getDepositCompliance.mockRejectedValueOnce(new Error('offline'))
    closeModal()

    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible cargar los depósitos vencidos.')
    expect(screen.getByText('Sucursal Norte')).toBeInTheDocument()
  })
})
