import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MisTareasPage from './MisTareasPage'
import MisTareasV2Page from './MisTareasV2Page'
import { MisTareasRoute } from '../../../App'
import { overdueReport, signedToken } from '../components/depositTokenFixtures'

const { getMisTareas, registrarTarea, registrarTareasLote, getTrabajosCampo, aceptarTrabajoCampo, rechazarTrabajoCampo, getRevisionGuardia, guardarRevisionGuardia, openDepositReport, getDepositCompliance, openOverdueDepositReport, submitDepositReport } = vi.hoisted(() => ({ getMisTareas: vi.fn(), registrarTarea: vi.fn(), registrarTareasLote: vi.fn(), getTrabajosCampo: vi.fn(), aceptarTrabajoCampo: vi.fn(), rechazarTrabajoCampo: vi.fn(), getRevisionGuardia: vi.fn(), guardarRevisionGuardia: vi.fn(), openDepositReport: vi.fn(), getDepositCompliance: vi.fn(), openOverdueDepositReport: vi.fn(), submitDepositReport: vi.fn() }))
let perfil = { type: 'gerente_sucursal', sucursal: { nombre: 'Sucursal Norte' } }
const revokeMyTasksAccess = vi.fn()

vi.mock('../services/operacionService', () => ({ getMisTareas, registrarTarea, registrarTareasLote }))
vi.mock('../../trabajosCampo/services/trabajosCampoService', () => ({ getTrabajosCampo, aceptarTrabajoCampo, rechazarTrabajoCampo }))
vi.mock('../services/revisionesGuardiaService', () => ({ getRevisionGuardia, guardarRevisionGuardia }))
vi.mock('../services/depositService', () => ({ openDepositReport, getDepositCompliance, openOverdueDepositReport, submitDepositReport }))
vi.mock('../../auth/context/AuthContext', () => ({ useAuth: () => ({ perfil, revokeMyTasksAccess }) }))

const taskResponse = { meta: { fecha_consultada: '2026-09-05', fecha_servidor: '2026-09-05', hora_servidor: '10:00', jornada_servidor: 'manana' }, resumen: { total: 1, disponibles: 1, registradas: 0, cerradas: 0, bloqueadas: 0, manana: { total: 1 }, tarde: { total: 0 } }, results: [{ id_sucursal_tarea: 44, jornada: 'manana', hora: '09:00', hora_fin_registro: '18:00', disponible_para_registro: true, estado_ui: 'disponible', estado_ui_label: 'Disponible', tarea: { id_tarea: 18, nombre: 'Envio de deposito de Sucursal.' } }] }

function RouteState() {
  const location = useLocation()
  return <output data-testid="route-state">{location.pathname}{location.search}</output>
}

function HistoryControls() {
  const navigate = useNavigate()
  return <><button onClick={() => navigate(-1)}>Atrás</button><button onClick={() => navigate(1)}>Adelante</button></>
}

function renderProtectedMisTareasRoutes(entries = ['/mis-tareas'], initialIndex) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={initialIndex}>
      <HistoryControls />
      <RouteState />
      <Routes>
        <Route path="/" element={<p>Inicio</p>} />
        <Route path="/mis-tareas" element={<MisTareasRoute><MisTareasPage /></MisTareasRoute>} />
        <Route path="/mis-tareas-v2" element={<MisTareasRoute><MisTareasPage className="mis-tareas-page mis-tareas-v2-page" groupByStartTime selectionUxVariant scanabilityVariant availableFilterVariant priorityVariant /></MisTareasRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('MisTareasPage deposit demonstrations', () => {
  beforeEach(() => { perfil = { type: 'gerente_sucursal', can_access_my_tasks: true, sucursal: { nombre: 'Sucursal Norte' } }; getMisTareas.mockReset().mockResolvedValue(taskResponse); getTrabajosCampo.mockReset().mockResolvedValue({ results: [] }); registrarTarea.mockReset(); registrarTareasLote.mockReset(); aceptarTrabajoCampo.mockReset(); rechazarTrabajoCampo.mockReset(); getRevisionGuardia.mockReset(); guardarRevisionGuardia.mockReset(); openDepositReport.mockReset().mockResolvedValue({ report: { id: 'opaque-report-id', state: 'draft', optimistic_version: 1, occurrence: { execution_date: '2026-09-05', scheduled_shift: 'manana', branch_code: 'NORTE' }, closures: [], receipts: [], submission: null } }); getDepositCompliance.mockReset().mockResolvedValue({ branches: [] }); openOverdueDepositReport.mockReset(); submitDepositReport.mockReset(); revokeMyTasksAccess.mockReset() })

  it('shows only uncovered obligations in the GS alert', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [
      { id: 'covered', execution_date: '2026-12-08', is_submitted: false, show_in_gs_overdue_alert: false },
      { id: 'uncovered', execution_date: '2026-12-07', is_submitted: false, show_in_gs_overdue_alert: true },
      { id: 'submitted', execution_date: '2026-12-06', is_submitted: true, show_in_gs_overdue_alert: true },
    ] }] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    expect(screen.getByText(/7 de diciembre de 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/8 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.queryByText(/6 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.getByText(/1 depósito vencido/)).toBeInTheDocument()
  })

  it('shows confirmed GS obligations alongside a partial verification warning', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [
      { id: 'visible', execution_date: '2026-12-11', is_submitted: false, show_in_gs_overdue_alert: true },
      { id: 'hidden', execution_date: '2026-12-12', is_submitted: false, show_in_gs_overdue_alert: false },
      { id: 'unknown', execution_date: '2026-12-13', is_submitted: false, show_in_gs_overdue_alert: null },
      { id: 'submitted', execution_date: '2026-12-14', is_submitted: true, show_in_gs_overdue_alert: true },
    ] }] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    expect(await screen.findByText(/Verificación parcial de depósitos vencidos/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalle' }))
    expect(screen.getByText(/11 de diciembre de 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/12 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.queryByText(/13 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.queryByText(/14 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.getByText(/1 depósito vencido/)).toBeInTheDocument()
  })

  it.each([{}, { show_in_gs_overdue_alert: 'true' }])('keeps an absent or invalid GS signal indeterminate: %j', async (signal) => {
    getDepositCompliance.mockResolvedValue({ branches: [{ obligations: [{ id: 'pending', is_submitted: false, ...signal }] }] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    expect(await screen.findByText(/Verificación parcial de depósitos vencidos/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Depósitos vencidos' })).not.toBeInTheDocument()
  })

  it('clears stale obligations after a failed request and recovers on retry', async () => {
    const response = { branches: [{ name: 'Sucursal Norte', obligations: [
      { id: 'pending', is_submitted: false, show_in_gs_overdue_alert: true },
    ] }] }
    getDepositCompliance.mockResolvedValueOnce(response).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(response)
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Depósitos vencidos' })).toBeInTheDocument()
    fireEvent.focus(window)
    expect(await screen.findByText('No se pudo verificar los depósitos vencidos')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Depósitos vencidos' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('heading', { name: 'Depósitos vencidos' })).toBeInTheDocument()
    expect(screen.queryByText('No se pudo verificar los depósitos vencidos')).not.toBeInTheDocument()
  })

  it('does not retry a stale bridge after a partial refresh', async () => {
    getDepositCompliance
      .mockResolvedValueOnce({ branches: [{ name: 'Old branch', obligations: [
        { id: 'old', is_submitted: false, show_in_gs_overdue_alert: true },
      ] }] })
      .mockResolvedValueOnce({ branches: [{ name: 'New branch', obligations: [
        { id: 'new', is_submitted: false, show_in_gs_overdue_alert: true },
        { id: 'unknown', is_submitted: false },
      ] }] })
    openOverdueDepositReport.mockRejectedValueOnce(new Error('old bridge error'))
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Old branch' }))
    expect(await screen.findByText('old bridge error')).toBeInTheDocument()
    fireEvent.focus(window)
    expect(await screen.findByText(/Verificación parcial/)).toBeInTheDocument()
    expect(screen.queryByText('old bridge error')).not.toBeInTheDocument()
    expect(openOverdueDepositReport).toHaveBeenCalledTimes(1)
  })

  it('treats an invalid response structure as a retryable error', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ obligations: null }] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    expect(await screen.findByText('No se pudo verificar los depósitos vencidos')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
  })

  it.each(['gerente_area', 'admin_master'])('preserves %s visibility without a GS signal', async (type) => {
    perfil = { type, can_access_my_tasks: true }
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [
      { id: 'pending', execution_date: '2026-12-11', is_submitted: false },
      { id: 'submitted', execution_date: '2026-12-12', is_submitted: true },
    ] }] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    expect(screen.getByText(/11 de diciembre de 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/12 de diciembre de 2026/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Verificación parcial de depósitos vencidos/)).not.toBeInTheDocument()
  })

  it('refreshes on focus and ignores an older response', async () => {
    let resolveOlder
    getDepositCompliance.mockReturnValueOnce(new Promise((resolve) => { resolveOlder = resolve }))
      .mockResolvedValueOnce({ branches: [] })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    await waitFor(() => expect(getDepositCompliance).toHaveBeenCalledTimes(1))
    fireEvent.focus(window)
    await waitFor(() => expect(getDepositCompliance).toHaveBeenCalledTimes(2))
    await act(async () => resolveOlder({ branches: [{ name: 'Old', obligations: [
      { id: 'old', is_submitted: false, show_in_gs_overdue_alert: true },
    ] }] }))
    expect(screen.queryByRole('heading', { name: 'Depósitos vencidos' })).not.toBeInTheDocument()
  })

  it('treats an unresolved profile as unavailable', async () => {
    perfil = null
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    expect(await screen.findByText('No se pudo verificar los depósitos vencidos')).toBeInTheDocument()
  })

  it('keeps the open report and its unsaved text when a focus refresh renews the tokens', async () => {
    const listed = (revision, overrides = {}) => ({ branches: [{ name: 'Sucursal Norte', obligations: [{
      id: signedToken({ obligation: 3 }, revision), execution_date: '2026-11-02', is_submitted: false, show_in_gs_overdue_alert: true, ...overrides,
    }] }] })
    getDepositCompliance.mockResolvedValueOnce(listed(1)).mockResolvedValueOnce(listed(2)).mockResolvedValueOnce(listed(3, { is_submitted: true }))
    openOverdueDepositReport.mockResolvedValue({ report: overdueReport(1), access: { can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: 'late_gs' } })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' }))
    await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })
    fireEvent.change(document.querySelector('[name^="total-sales-"]'), { target: { value: '125' } })

    await act(async () => { fireEvent.focus(window) })
    expect(getDepositCompliance).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('dialog', { name: 'Registrar depósito vencido' })).toBeInTheDocument()
    expect(document.querySelector('[name^="total-sales-"]')).toHaveValue(125)

    await act(async () => { fireEvent.focus(window) })
    expect(screen.queryByRole('dialog', { name: 'Registrar depósito vencido' })).not.toBeInTheDocument()
  })

  it('does not open an outdated report after a focus refresh hides its obligation', async () => {
    let resolveBridge
    const obligation = { id: 'pending', execution_date: '2026-12-08', is_submitted: false }
    getDepositCompliance
      .mockResolvedValueOnce({ branches: [{ name: 'Sucursal Norte', obligations: [{ ...obligation, show_in_gs_overdue_alert: true }] }] })
      .mockResolvedValueOnce({ branches: [{ name: 'Sucursal Norte', obligations: [{ ...obligation, show_in_gs_overdue_alert: false }] }] })
    openOverdueDepositReport.mockReturnValueOnce(new Promise((resolve) => { resolveBridge = resolve }))
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' }))
    fireEvent.focus(window)
    await waitFor(() => expect(getDepositCompliance).toHaveBeenCalledTimes(2))
    await act(async () => resolveBridge({ report: { id: 'old', state: 'draft' }, access: {} }))
    expect(screen.queryByRole('dialog', { name: 'Registrar depósito vencido' })).not.toBeInTheDocument()
  })

  it('maps pending compliance objects to the opaque bridge and opens the returned late GS report', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'opaque-overdue-obligation', execution_date: '2026-09-04', is_submitted: false, show_in_gs_overdue_alert: true }] }] })
    openOverdueDepositReport.mockResolvedValue({ report: { id: 'opaque-overdue-report', state: 'draft', optimistic_version: 1, closures: [{ id: 'closure-1', closure_date: '2026-09-04', sales_captured: true }], receipts: [], readiness: { ready_to_submit: true, blockers: [] } }, access: { can_read_draft: false, can_prepare_draft: true, can_submit: true, submission_mode: 'late_gs' } })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    const overdueToggle = await screen.findByRole('button', { name: 'Ver detalle' })
    expect(screen.queryByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' })).not.toBeInTheDocument()
    fireEvent.click(overdueToggle)
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' }))

    await waitFor(() => expect(openOverdueDepositReport).toHaveBeenCalledWith('opaque-overdue-obligation'))
    expect(screen.getByRole('heading', { name: 'Depósitos vencidos' })).toBeInTheDocument()
    expect(screen.queryByText('Obligación: regularizar el depósito pendiente.')).not.toBeInTheDocument()
    expect(openDepositReport).not.toHaveBeenCalled()
    expect(await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })).toBeInTheDocument()
    expect(screen.getByText('No tienes permiso para preparar este reporte vencido.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Motivo de envío sustituto')).not.toBeInTheDocument()
  })

  it('keeps the V1 overdue deposit detail collapsed until it is expanded', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'opaque-overdue-obligation', execution_date: '2026-09-04', is_submitted: false, show_in_gs_overdue_alert: true }] }] })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    const toggle = await screen.findByRole('button', { name: 'Ver detalle' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' })).not.toBeInTheDocument()

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' })).toBeInTheDocument()
  })

  it('keeps the V2 overdue deposit detail collapsed until it is expanded', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'opaque-overdue-obligation', execution_date: '2026-09-04', is_submitted: false, show_in_gs_overdue_alert: true }] }] })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    const toggle = await screen.findByRole('button', { name: 'Ver detalle' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Obligación: regularizar el depósito pendiente.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' })).not.toBeInTheDocument()

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' })).toBeInTheDocument()
  })

  it('submits a late GS regularization without a substitute reason', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'opaque-overdue-obligation', execution_date: '2026-09-04', is_submitted: false, show_in_gs_overdue_alert: true }] }] })
    openOverdueDepositReport.mockResolvedValue({ report: { id: 'opaque-overdue-report', state: 'draft', optimistic_version: 1, closures: [{ id: 'closure-1', closure_date: '2026-09-04', sales_captured: true }], receipts: [], readiness: { ready_to_submit: true, blockers: [] } }, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: 'late_gs' } })
    submitDepositReport.mockResolvedValue({ report: { id: 'opaque-overdue-report', state: 'submitted' } })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar y enviar reporte' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte completo' }))

    await waitFor(() => expect(submitDepositReport).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(getDepositCompliance).toHaveBeenCalledTimes(2))
    expect(submitDepositReport.mock.calls[0][1]).not.toHaveProperty('substitute_reason')
  })

  it('hides submitted overdue obligations', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'submitted-obligation', execution_date: '2026-09-04', is_submitted: true }] }] })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(screen.queryByRole('heading', { name: 'Depósitos vencidos' })).not.toBeInTheDocument()
  })

  it('shows a retryable bridge error', async () => {
    getDepositCompliance.mockResolvedValue({ branches: [{ name: 'Sucursal Norte', obligations: [{ id: 'opaque-overdue-obligation', execution_date: '2026-09-04', is_submitted: false, show_in_gs_overdue_alert: true }] }] })
    openOverdueDepositReport.mockRejectedValueOnce(new Error('No fue posible preparar el reporte vencido.')).mockResolvedValueOnce({ report: { id: 'opaque-overdue-report', state: 'draft', optimistic_version: 1, closures: [], receipts: [] }, access: { can_read_draft: true, can_prepare_draft: true, can_submit: true, submission_mode: 'late_gs' } })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regularizar depósito vencido de Sucursal Norte' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible preparar el reporte vencido.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(openOverdueDepositReport).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('dialog', { name: 'Registrar depósito vencido' })).toBeInTheDocument()
  })

  it('opens the real deposit report flow directly without rendering a selection checkbox or action bar', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { ...taskResponse.results[0].tarea, modo_cumplimiento: 'deposit' } }],
    })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    const taskCard = await screen.findByText('Envio de deposito de Sucursal.')
    expect(screen.queryByRole('checkbox', { name: /Seleccionar Envio de deposito/i })).not.toBeInTheDocument()
    fireEvent.click(taskCard)
    expect(await screen.findByRole('dialog', { name: 'Registrar depósito' })).toBeInTheDocument()
    expect(openDepositReport).toHaveBeenCalledWith({ sucursal_tarea_id: 44 })
    expect(registrarTarea).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Registrar 1 tarea/i })).not.toBeInTheDocument()
  })

  it('renders a V2 deposit task as a semantic direct-open button', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { ...taskResponse.results[0].tarea, modo_cumplimiento: 'deposit' } }],
    })
    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const taskButton = await screen.findByRole('button', { name: 'Abrir registro de depósito: Envio de deposito de Sucursal.' })
    expect(screen.queryByRole('checkbox', { name: /Seleccionar Envio de deposito/i })).not.toBeInTheDocument()
    fireEvent.click(taskButton)

    expect(await screen.findByRole('dialog', { name: 'Registrar depósito' })).toBeInTheDocument()
    expect(registrarTareasLote).not.toHaveBeenCalled()
    expect(registrarTarea).not.toHaveBeenCalled()
  })

  it('does not open an unavailable deposit task', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], disponible_para_registro: false, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', tarea: { ...taskResponse.results[0].tarea, modo_cumplimiento: 'deposit' } }],
    })
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByText('Envio de deposito de Sucursal.'))
    expect(screen.queryByRole('dialog', { name: 'Registrar depósito' })).not.toBeInTheDocument()
    expect(openDepositReport).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
  })

  it('keeps simple task selection and generic registration available', async () => {
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    const checkbox = await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i })
    fireEvent.click(checkbox)
    expect(checkbox).toBeChecked()
    expect(screen.getByRole('button', { name: /Registrar 1 tarea/i })).toBeInTheDocument()
  })

  it('routes an available branch inventory task to its dedicated flow without generic selection or registration', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { ...taskResponse.results[0].tarea, nombre: 'Inventario de sucursal', modo_cumplimiento: 'inventory_branch' } }],
    })

    render(<MemoryRouter initialEntries={['/mis-tareas?fecha=2026-09-05']}><RouteState /><Routes>
      <Route path="/mis-tareas" element={<MisTareasPage />} />
      <Route path="/mis-tareas/inventario/:idSucursalTarea" element={<p>Flujo de inventario</p>} />
    </Routes></MemoryRouter>)

    const task = await screen.findByText('Inventario de sucursal')
    expect(screen.queryByRole('checkbox', { name: /Seleccionar Inventario de sucursal/i })).not.toBeInTheDocument()
    expect(task.closest('.tarea-card')).toHaveClass('tarea-card--direct-action')
    fireEvent.click(task)

    expect(await screen.findByText('Flujo de inventario')).toBeInTheDocument()
    expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas/inventario/44?fecha=2026-09-05')
    expect(registrarTarea).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument()
  })

  it('uses the loaded task date when an inventory task starts without a fecha query', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-07' },
      results: [{ ...taskResponse.results[0], tarea: { ...taskResponse.results[0].tarea, nombre: 'Inventario sin fecha', modo_cumplimiento: 'inventory_branch' } }],
    })

    render(<MemoryRouter initialEntries={['/mis-tareas']}><RouteState /><Routes>
      <Route path="/mis-tareas" element={<MisTareasPage />} />
      <Route path="/mis-tareas/inventario/:idSucursalTarea" element={<p>Flujo de inventario</p>} />
    </Routes></MemoryRouter>)

    fireEvent.click(await screen.findByText('Inventario sin fecha'))
    expect(await screen.findByText('Flujo de inventario')).toBeInTheDocument()
    expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas/inventario/44?fecha=2026-09-07')
  })

  it('keeps an unavailable branch inventory task outside every registration flow', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], disponible_para_registro: false, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', tarea: { ...taskResponse.results[0].tarea, nombre: 'Inventario no disponible', modo_cumplimiento: 'inventory_branch' } }],
    })

    render(<MemoryRouter initialEntries={['/mis-tareas?fecha=2026-09-05']}><RouteState /><Routes>
      <Route path="/mis-tareas" element={<MisTareasPage />} />
      <Route path="/mis-tareas/inventario/:idSucursalTarea" element={<p>Flujo de inventario</p>} />
    </Routes></MemoryRouter>)

    fireEvent.click(await screen.findByText('Inventario no disponible'))
    expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-05')
    expect(screen.queryByRole('checkbox', { name: /Inventario no disponible/i })).not.toBeInTheDocument()
    expect(registrarTarea).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
  })

  it('renders the compact task overview with the active jornada in the tabs', async () => {
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    expect(await screen.findByText('Disponibles')).toBeInTheDocument()
    expect(screen.queryByText('Jornada de mañana')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-05')
    expect(screen.getByRole('button', { name: 'Mañana1 tareas en la mañana' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Tarde0 tareas en la tarde' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps V2 task titles compact and gives closed tasks one primary status', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{
        ...taskResponse.results[0],
        disponible_para_registro: false,
        estado_ui: 'cerrada',
        estado_ui_label: 'Cerrada',
        hora_fin_registro: '09:30',
        motivo_no_disponible: 'Jornada cerrada',
        tarea: { ...taskResponse.results[0].tarea, nombre: 'Tarea con un título deliberadamente largo para validar el truncado visual de dos líneas en la tarjeta' },
      }],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    const title = await screen.findByText(/Tarea con un título deliberadamente largo/i)
    expect(title).toHaveClass('tarea-card-title')
    expect(screen.getByText('Cerrada')).toBeInTheDocument()
    expect(screen.queryByText('Registro vencido')).not.toBeInTheDocument()
    expect(screen.queryByText('Jornada cerrada')).not.toBeInTheDocument()
  })

  it('renders the authorized V1 route with the switcher', async () => {
    renderProtectedMisTareasRoutes()

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(screen.getByRole('link', { name: 'V1' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'V2' })).toHaveAttribute('href', '/mis-tareas-v2')
    expect(document.querySelector('.mis-tareas-v2-page')).not.toBeInTheDocument()
  })

  it('uses a valid initial date query for both data sources', async () => {
    renderProtectedMisTareasRoutes(['/mis-tareas?fecha=2026-09-06'])

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-06')
    expect(getMisTareas).toHaveBeenCalledWith({ fecha: '2026-09-06' })
    expect(getTrabajosCampo).toHaveBeenCalledWith({ estado: 'pendiente', fecha: '2026-09-06' })
  })

  it.each(['', '?fecha=2026-02-30', '?fecha=2026-2-3'])('keeps the fallback loaders for a missing or invalid date query', async (query) => {
    renderProtectedMisTareasRoutes([`/mis-tareas${query}`])

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(getMisTareas).toHaveBeenCalledWith({})
    expect(getTrabajosCampo).toHaveBeenCalledWith({ estado: 'pendiente' })
  })

  it('replaces the current history entry when changing the date', async () => {
    renderProtectedMisTareasRoutes(['/mis-tareas?fecha=2026-09-05', '/mis-tareas'], 1)

    await screen.findByText('Envio de deposito de Sucursal.')
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-09-06' } })
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-06'))

    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-05'))
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-05')
  })

  it('keeps the selected date across view switches and browser history', async () => {
    renderProtectedMisTareasRoutes(['/mis-tareas?fecha=2026-09-06'])

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('link', { name: 'V2' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas-v2?fecha=2026-09-06'))
    expect(document.querySelector('.mis-tareas-v2-page')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'V1' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-06'))

    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas-v2?fecha=2026-09-06'))
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-06')

    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-06'))
    fireEvent.click(screen.getByRole('button', { name: 'Adelante' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas-v2?fecha=2026-09-06'))
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)
  })

  it('preserves loaded content and selection without refetching when switching variants for the same date', async () => {
    renderProtectedMisTareasRoutes(['/mis-tareas?fecha=2026-09-06'])

    const checkbox = await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i })
    fireEvent.click(checkbox)
    expect(screen.getByRole('button', { name: /Registrar 1 tarea/i })).toBeInTheDocument()
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('link', { name: 'V2' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas-v2?fecha=2026-09-06'))
    expect(screen.getByText('Envio de deposito de Sucursal.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Seleccionar Envio de deposito/i })).toBeChecked()
    expect(screen.queryByText('Cargando...')).not.toBeInTheDocument()
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('link', { name: 'V1' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas?fecha=2026-09-06'))
    expect(screen.getByRole('checkbox', { name: /Seleccionar Envio de deposito/i })).toBeChecked()
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)
  })

  it('keeps an in-flight request valid when only the variant changes', async () => {
    let resolveRequest
    const pendingRequest = new Promise((resolve) => { resolveRequest = resolve })
    getMisTareas.mockReturnValueOnce(pendingRequest)

    renderProtectedMisTareasRoutes(['/mis-tareas?fecha=2026-09-06'])
    await waitFor(() => expect(getMisTareas).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('link', { name: 'V2' }))
    await waitFor(() => expect(screen.getByTestId('route-state')).toHaveTextContent('/mis-tareas-v2?fecha=2026-09-06'))
    expect(getMisTareas).toHaveBeenCalledTimes(1)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(1)

    resolveRequest(taskResponse)
    expect(await screen.findByText('Envio de deposito de Sucursal.')).toBeInTheDocument()
    expect(document.querySelector('.mis-tareas-v2-page')).toBeInTheDocument()
  })

  it('renders V2 from a direct valid-date route after fresh initialization', async () => {
    const view = renderProtectedMisTareasRoutes(['/mis-tareas-v2?fecha=2026-09-06'])

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(document.querySelector('.mis-tareas-v2-page')).toBeInTheDocument()
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-06')
    view.unmount()

    renderProtectedMisTareasRoutes(['/mis-tareas-v2?fecha=2026-09-06'])
    await screen.findByText('Envio de deposito de Sucursal.')
    expect(document.querySelector('.mis-tareas-v2-page')).toBeInTheDocument()
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-09-06')
  })

  it('groups only the V2 view by valid start time and leaves invalid times last', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 4, disponibles: 4, manana: { total: 4 } },
      results: [
        { ...taskResponse.results[0], id_sucursal_tarea: 1, hora: '11:00', tarea: { id_tarea: 1, nombre: 'Once' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 2, hora: '09:00', tarea: { id_tarea: 2, nombre: 'Nueve' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 3, hora: '09:00:30', tarea: { id_tarea: 3, nombre: 'Nueve y media' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 4, hora: 'not-a-time', tarea: { id_tarea: 4, nombre: 'Sin horario' } },
      ],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    const headings = await screen.findAllByRole('heading', { level: 2 })
    expect(headings.map((heading) => heading.textContent)).toEqual(['09:00', '11:00', 'Horario no disponible'])
    const nineOClockGroup = screen.getByRole('heading', { name: '09:00' }).closest('section')
    expect(within(nineOClockGroup).getByText('Nueve').closest('.tareas-cards')).toBeInTheDocument()
    expect(within(nineOClockGroup).getAllByText(/Nueve/).map((task) => task.textContent)).toEqual(['Nueve', 'Nueve y media'])
    const unscheduledGroup = screen.getByRole('heading', { name: 'Horario no disponible' }).closest('section')
    expect(within(unscheduledGroup).getByText('Sin horario')).toBeInTheDocument()
  })

  it('keeps the original view as an ungrouped task grid', async () => {
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    await screen.findByText('Envio de deposito de Sucursal.')
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument()
    expect(document.querySelector('.mis-tareas-v2-page')).not.toBeInTheDocument()
    expect(document.querySelector('.tareas-cards > .tarea-card')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Disponibles/i })).not.toBeInTheDocument()
  })

  it('filters and restores only available tasks in V2 without loading data again', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 2, disponibles: 1, manana: { total: 2 } },
      results: [
        { ...taskResponse.results[0], tarea: { id_tarea: 1, nombre: 'Disponible mañana' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 45, disponible_para_registro: false, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', tarea: { id_tarea: 2, nombre: 'No disponible mañana' } },
      ],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    await screen.findByText('No disponible mañana')
    fireEvent.click(screen.getByRole('button', { name: /Disponibles/i }))

    expect(screen.getByRole('status')).toHaveTextContent('Filtro activo: solo tareas disponibles de esta jornada.')
    expect(screen.getByText('Disponible mañana')).toBeInTheDocument()
    expect(screen.queryByText('No disponible mañana')).not.toBeInTheDocument()
    expect(getMisTareas).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtro' }))

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByText('No disponible mañana')).toBeInTheDocument()
    expect(getMisTareas).toHaveBeenCalledTimes(1)
  })

  it('keeps the V2 available filter active across jornadas and clears hidden selections', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 4, disponibles: 2, manana: { total: 2 }, tarde: { total: 2 } },
      results: [
        { ...taskResponse.results[0], id_sucursal_tarea: 1, tarea: { id_tarea: 1, nombre: 'Disponible mañana' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 2, disponible_para_registro: false, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', tarea: { id_tarea: 2, nombre: 'No disponible mañana' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 3, jornada: 'tarde', tarea: { id_tarea: 3, nombre: 'Disponible tarde' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 4, jornada: 'tarde', disponible_para_registro: false, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', tarea: { id_tarea: 4, nombre: 'No disponible tarde' } },
      ],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('checkbox', { name: /Seleccionar Disponible mañana/i }))
    expect(screen.getByRole('button', { name: /Registrar 1 tarea/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Disponibles/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Tarde2 tareas en la tarde' }))

    expect(screen.getByRole('status')).toHaveTextContent('Filtro activo: solo tareas disponibles de esta jornada.')
    expect(screen.getByText('Disponible tarde')).toBeInTheDocument()
    expect(screen.queryByText('No disponible tarde')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Registrar 1 tarea/i })).not.toBeInTheDocument()
  })

  it('adds the selection emphasis only in the V2 view', async () => {
    const { unmount } = render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    const v2Checkbox = await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i })
    const v2Card = v2Checkbox.closest('.tarea-card')
    expect(v2Card).toHaveClass('tarea-card--selection-emphasis')
    expect(within(v2Card).queryByText('Seleccionable')).not.toBeInTheDocument()

    fireEvent.click(v2Card)

    expect(v2Checkbox).toBeChecked()
    expect(v2Card).toHaveClass('tarea-card--selection-confirmed')
    expect(within(v2Card).getByText('Seleccionada')).toBeInTheDocument()
    expect(document.querySelector('.mis-tareas-v2-page')).toHaveClass('mis-tareas-page--selection-active')
    expect(document.querySelector('.seleccion-bar')).toHaveClass('seleccion-bar--v2-active', 'seleccion-bar--v2-fixed')
    expect(screen.getByRole('button', { name: /Registrar 1 tarea/i })).toBeEnabled()

    unmount()
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    const originalCheckbox = await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i })
    const originalCard = originalCheckbox.closest('.tarea-card')
    expect(originalCard).not.toHaveClass('tarea-card--selection-emphasis', 'tarea-card--selection-confirmed')
    expect(within(originalCard).queryByText('Seleccionable')).not.toBeInTheDocument()

    fireEvent.click(originalCheckbox)

    expect(document.querySelector('.mis-tareas-page')).not.toHaveClass('mis-tareas-page--selection-active')
    expect(document.querySelector('.seleccion-bar')).not.toHaveClass('seleccion-bar--v2-active', 'seleccion-bar--v2-fixed')
  })

  it('toggles V2 card selection with the keyboard through its native checkbox', async () => {
    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)

    const checkbox = await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i })
    const card = checkbox.closest('.tarea-card')

    checkbox.focus()
    fireEvent.keyDown(checkbox, { key: ' ' })
    expect(checkbox).toBeChecked()
    expect(card).toHaveClass('tarea-card--selection-confirmed')

    fireEvent.keyDown(checkbox, { key: ' ' })
    expect(checkbox).not.toBeChecked()
    expect(card).not.toHaveClass('tarea-card--selection-confirmed')
  })

  it('keeps the full V2 task name available while using the scanable card structure', async () => {
    const longTaskName = 'Verificar el inventario, confirmar las diferencias y registrar las observaciones pendientes de la sucursal'
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 18, nombre: longTaskName } }],
    })

    const { unmount } = render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const v2Card = (await screen.findByRole('checkbox', { name: new RegExp(`Seleccionar ${longTaskName}`) })).closest('.tarea-card')

    expect(v2Card).toHaveClass('tarea-card--scanable')
    expect(within(v2Card).getByText(longTaskName)).toHaveClass('tarea-card-nombre--clamped')
    expect(within(v2Card).getByText(longTaskName)).toHaveAttribute('title', longTaskName)
    expect(v2Card.querySelector('.tarea-card-metadata .tarea-card-hora')).toHaveTextContent('09:00 - 18:00')
    expect(v2Card.querySelector('.tarea-card-metadata .badge')).not.toBeInTheDocument()

    unmount()
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)

    const originalCard = (await screen.findByRole('checkbox', { name: new RegExp(`Seleccionar ${longTaskName}`) })).closest('.tarea-card')
    expect(originalCard).not.toHaveClass('tarea-card--scanable')
    expect(originalCard.querySelector('.tarea-card-metadata')).not.toBeInTheDocument()
    expect(originalCard.querySelector('.tarea-card-meta')).toBeInTheDocument()
    expect(within(originalCard).getByText(longTaskName)).toHaveAttribute('title', longTaskName)
    expect(within(originalCard).queryByText('Disponible', { selector: '.badge' })).not.toBeInTheDocument()
  })

  it('prioritizes available urgent and expired tasks without adding urgency to registered V2 tasks', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 3, disponibles: 2, registradas: 1, manana: { total: 3 } },
      meta: { ...taskResponse.meta, hora_servidor: '10:00' },
      results: [
        { ...taskResponse.results[0], id_sucursal_tarea: 1, hora_fin_registro: '10:20', tarea: { id_tarea: 1, nombre: 'Urgente' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 2, hora_fin_registro: '09:59', tarea: { id_tarea: 2, nombre: 'Vencida' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 3, disponible_para_registro: false, estado_ui: 'registrada', estado_ui_label: 'Registrada', hora_fin_registro: '10:20', tarea: { id_tarea: 3, nombre: 'Registrada' } },
      ],
    })

    const { unmount } = render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const urgentCard = (await screen.findByText('Urgente')).closest('.tarea-card')
    const expiredCard = screen.getByText('Vencida').closest('.tarea-card')
    const registeredCard = screen.getByTitle('Registrada').closest('.tarea-card')

    expect(within(urgentCard).getByRole('status')).toHaveTextContent('Quedan 20 min')
    expect(urgentCard).toHaveClass('tarea-card--priority-urgent')
    expect(within(expiredCard).getByRole('status')).toHaveTextContent('Registro vencido')
    expect(expiredCard).toHaveClass('tarea-card--priority-expired')
    const registeredBadge = within(registeredCard).getByText('Registrada', { selector: '.badge' })
    expect(registeredBadge).toHaveClass('badge')
    expect(registeredBadge.querySelector('svg')).not.toBeInTheDocument()
    expect(within(registeredCard).queryByText('Quedan 20 min')).not.toBeInTheDocument()

    unmount()
    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    await screen.findByText('Urgente')
    expect(document.querySelector('.tarea-card--priority-urgent, .tarea-card--priority-expired')).not.toBeInTheDocument()
    expect(screen.queryByText('Quedan 20 min')).not.toBeInTheDocument()
    expect(screen.queryByText('Registro vencido')).not.toBeInTheDocument()
  })

  it('keeps unavailable and blocked tasks neutral even when their deadline has passed', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 2, disponibles: 0, bloqueadas: 1, manana: { total: 2 } },
      meta: { ...taskResponse.meta, hora_servidor: '10:00' },
      results: [
        { ...taskResponse.results[0], id_sucursal_tarea: 1, estado_ui: 'no_disponible', estado_ui_label: 'No disponible', disponible_para_registro: false, hora_fin_registro: '09:00', tarea: { id_tarea: 1, nombre: 'No disponible' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 2, estado_ui: 'bloqueada', estado_ui_label: 'Bloqueada', disponible_para_registro: false, hora_fin_registro: '09:00', tarea: { id_tarea: 2, nombre: 'Bloqueada' } },
      ],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const unavailableCard = (await screen.findByTitle('No disponible')).closest('.tarea-card')
    const blockedCard = screen.getByTitle('Bloqueada').closest('.tarea-card')

    expect(unavailableCard).toHaveClass('tarea-card--priority-neutral')
    expect(blockedCard).toHaveClass('tarea-card--priority-neutral')
    expect(screen.queryByText(/Quedan \d+ min|Registro vencido/)).not.toBeInTheDocument()
  })

  it('does not calculate priority for a non-current server date or an invalid deadline', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 2, disponibles: 2, manana: { total: 2 } },
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-04', hora_servidor: '10:00' },
      results: [
        { ...taskResponse.results[0], id_sucursal_tarea: 1, hora_fin_registro: '10:20', tarea: { id_tarea: 1, nombre: 'Fecha consultada' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 2, hora_fin_registro: 'sin hora', tarea: { id_tarea: 2, nombre: 'Hora inválida' } },
      ],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const queriedDateCard = (await screen.findByText('Fecha consultada')).closest('.tarea-card')
    const invalidTimeCard = screen.getByText('Hora inválida').closest('.tarea-card')

    expect(queriedDateCard).not.toHaveClass('tarea-card--priority-urgent', 'tarea-card--priority-expired')
    expect(invalidTimeCard).not.toHaveClass('tarea-card--priority-urgent', 'tarea-card--priority-expired')
    expect(screen.queryByText(/Quedan \d+ min|Registro vencido/)).not.toBeInTheDocument()
  })

  it('renders the switcher only inside the protected Mis tareas flow', async () => {
    perfil = { type: 'gerente_sucursal', can_access_my_tasks: false }

    renderProtectedMisTareasRoutes()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Versión de Mis tareas' })).not.toBeInTheDocument()
    expect(getMisTareas).not.toHaveBeenCalled()
    expect(getTrabajosCampo).not.toHaveBeenCalled()
  })

  it('redirects when access is revoked after an authorized render without changing Hook order', async () => {
    const view = renderProtectedMisTareasRoutes()

    await screen.findByText('Envio de deposito de Sucursal.')
    perfil = { type: 'gerente_sucursal', can_access_my_tasks: false }

    expect(() => view.rerender(
      <MemoryRouter initialEntries={['/mis-tareas']}>
        <HistoryControls />
        <RouteState />
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/mis-tareas" element={<MisTareasRoute><MisTareasPage /></MisTareasRoute>} />
          <Route path="/mis-tareas-v2" element={<MisTareasRoute><MisTareasV2Page /></MisTareasRoute>} />
        </Routes>
      </MemoryRouter>,
    )).not.toThrow()
    expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })

  it('revokes visual access and redirects when Mis tareas receives a 403', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 })
    getMisTareas.mockRejectedValueOnce(forbidden)

    render(
      <MemoryRouter initialEntries={['/mis-tareas']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/mis-tareas" element={<MisTareasPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(revokeMyTasksAccess).toHaveBeenCalledTimes(1)
  })

  it('revokes visual access and redirects when field-work requests receive a 403', async () => {
    getTrabajosCampo.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))

    render(<MemoryRouter initialEntries={['/mis-tareas']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/mis-tareas" element={<MisTareasPage />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(revokeMyTasksAccess).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['aceptar', aceptarTrabajoCampo, 'Aceptar'],
    ['rechazar', rechazarTrabajoCampo, 'Rechazar'],
  ])('revokes visual access and redirects when %s field work receives a 403', async (_action, request, buttonName) => {
    perfil = { type: 'gerente_area', can_access_my_tasks: true }
    getTrabajosCampo.mockResolvedValue({ results: [{ id_trabajo_campo: 9, fecha: '2026-09-05', jornada: 'manana' }] })
    request.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))

    render(<MemoryRouter initialEntries={['/mis-tareas']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/mis-tareas" element={<MisTareasPage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: buttonName }))

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(revokeMyTasksAccess).toHaveBeenCalledTimes(1)
  })

  it('revokes visual access and redirects when individual registration receives a 403', async () => {
    getMisTareas.mockResolvedValue({ ...taskResponse, results: [{ ...taskResponse.results[0], tarea: { id_tarea: 1, nombre: 'Apertura' } }] })
    registrarTarea.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))

    render(<MemoryRouter initialEntries={['/mis-tareas']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/mis-tareas" element={<MisTareasPage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Seleccionar Apertura/i }))
    fireEvent.click(screen.getByRole('button', { name: /Registrar 1 tarea/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(revokeMyTasksAccess).toHaveBeenCalledTimes(1)
  })

  it('revokes visual access and redirects when batch registration receives a 403', async () => {
    getMisTareas.mockResolvedValue({ ...taskResponse, resumen: { ...taskResponse.resumen, total: 2, disponibles: 2, manana: { total: 2 } }, results: [
      { ...taskResponse.results[0], tarea: { id_tarea: 1, nombre: 'Apertura' } },
      { ...taskResponse.results[0], id_sucursal_tarea: 45, tarea: { id_tarea: 2, nombre: 'Cierre' } },
    ] })
    registrarTareasLote.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))

    render(<MemoryRouter initialEntries={['/mis-tareas']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/mis-tareas" element={<MisTareasPage />} /></Routes></MemoryRouter>)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Seleccionar Apertura/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Seleccionar Cierre/i }))
    fireEvent.click(screen.getByRole('button', { name: /Registrar 2 tareas/i }))

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(revokeMyTasksAccess).toHaveBeenCalledTimes(1)
  })

  it('opens Revisión de Guardia without selecting or registering the task and saves every configured guard', async () => {
    const revisionTask = {
      id_sucursal_tarea: 15,
      jornada: 'manana',
      hora: '09:00',
      disponible_para_registro: true,
      estado_ui: 'disponible',
      estado_ui_label: 'Disponible',
      tarea: { id_tarea: 30, nombre: 'Revisión de Guardia', es_revision_guardia: true },
      revision_guardia: { requiere_formulario: true, numero_guardias: 2, id_sucursal_tarea: 15 },
    }
    getMisTareas.mockResolvedValue({ ...taskResponse, meta: { ...taskResponse.meta, fecha_consultada: '2026-09-09' }, results: [revisionTask] })
    getRevisionGuardia.mockResolvedValue({ fecha: '2026-09-09', numero_guardias: 2, guardias_requeridos: [1, 2], puede_guardar: true, motivo_no_disponible: null, revision: null })
    guardarRevisionGuardia.mockResolvedValue({ revision: { id: 9 } })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    const taskName = await screen.findByText('Revisión de Guardia')
    expect(screen.queryByRole('checkbox', { name: /Revisión de Guardia/i })).not.toBeInTheDocument()
    fireEvent.click(taskName)

    expect(await screen.findByRole('dialog', { name: 'Revisión de Guardia' })).toBeInTheDocument()
    expect(getRevisionGuardia).toHaveBeenCalledWith(15, '2026-09-09')
    expect(screen.getByRole('group', { name: 'Guardia 1' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Guardia 2' })).toBeInTheDocument()
    const primerosNombres = screen.getAllByLabelText(/Primer nombre/)
    const primerosApellidos = screen.getAllByLabelText(/Primer apellido/)
    const identidades = screen.getAllByLabelText(/Identidad/)
    fireEvent.change(primerosNombres[0], { target: { value: 'Ana' } })
    fireEvent.change(primerosApellidos[0], { target: { value: 'López' } })
    fireEvent.change(identidades[0], { target: { value: '0801-2000-12345' } })
    fireEvent.change(primerosNombres[1], { target: { value: 'Beto' } })
    fireEvent.change(primerosApellidos[1], { target: { value: 'Pérez' } })
    fireEvent.change(identidades[1], { target: { value: '0801-2000-1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('debe contener 13 dígitos')

    fireEvent.change(identidades[1], { target: { value: '0801-2000-12345' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No se permiten identidades repetidas')

    fireEvent.change(identidades[1], { target: { value: '0801-2001-54321' } })
    fireEvent.click(screen.getAllByLabelText('Botas')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }))

    expect(guardarRevisionGuardia).toHaveBeenCalledWith(expect.objectContaining({
      id_sucursal_tarea: 15,
      fecha: '2026-09-09',
      guardias: [
        expect.objectContaining({ numero_guardia: 1, primer_nombre: 'Ana', identidad: '0801-2000-12345', uniforme: expect.objectContaining({ botas: true }) }),
        expect.objectContaining({ numero_guardia: 2, primer_nombre: 'Beto', identidad: '0801-2001-54321' }),
      ],
    }))
    expect(registrarTarea).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
  })

  it('keeps an unavailable guard review visible without opening its modal by card click', async () => {
    const revisionTask = {
      id_sucursal_tarea: 15,
      jornada: 'manana',
      hora: '09:00',
      disponible_para_registro: false,
      motivo_no_disponible: 'No disponible los domingos',
      estado_ui: 'no_disponible',
      estado_ui_label: 'No disponible',
      tarea: { id_tarea: 30, nombre: 'Revisión dominical de Guardia', es_revision_guardia: true },
    }
    getMisTareas.mockResolvedValue({ ...taskResponse, results: [revisionTask] })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByText('Revisión dominical de Guardia'))

    expect(screen.getByText('No disponible los domingos')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Revisión de Guardia' })).not.toBeInTheDocument()
    expect(getRevisionGuardia).not.toHaveBeenCalled()
  })

  it('does not expose an unavailable guard review as a keyboard-activatable V2 card', async () => {
    const revisionTask = {
      id_sucursal_tarea: 15,
      jornada: 'manana',
      hora: '09:00',
      disponible_para_registro: false,
      motivo_no_disponible: 'No disponible los domingos',
      estado_ui: 'no_disponible',
      estado_ui_label: 'No disponible',
      tarea: { id_tarea: 30, nombre: 'Revisión dominical de Guardia', es_revision_guardia: true },
    }
    getMisTareas.mockResolvedValue({ ...taskResponse, results: [revisionTask] })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    const taskName = await screen.findByTitle('Revisión dominical de Guardia')
    fireEvent.keyDown(taskName.closest('.tarea-card'), { key: 'Enter' })

    expect(screen.queryByRole('button', { name: 'Abrir revisión de guardia: Revisión dominical de Guardia' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Revisión de Guardia' })).not.toBeInTheDocument()
    expect(getRevisionGuardia).not.toHaveBeenCalled()
  })

  it('keeps an available guard review opening from its V2 task card', async () => {
    const revisionTask = {
      id_sucursal_tarea: 15,
      jornada: 'manana',
      hora: '09:00',
      disponible_para_registro: true,
      estado_ui: 'disponible',
      estado_ui_label: 'Disponible',
      tarea: { id_tarea: 30, nombre: 'Revisión de Guardia V2', es_revision_guardia: true },
    }
    getMisTareas.mockResolvedValue({ ...taskResponse, results: [revisionTask] })
    getRevisionGuardia.mockResolvedValue({ fecha: '2026-09-05', numero_guardias: 1, puede_guardar: true, revision: null })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir revisión de guardia: Revisión de Guardia V2' }))

    expect(await screen.findByRole('dialog', { name: 'Revisión de Guardia' })).toBeInTheDocument()
    expect(getRevisionGuardia).toHaveBeenCalledWith(15, '2026-09-05')
  })

  it('keeps an unavailable normal task blocked', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], disponible_para_registro: false, motivo_no_disponible: 'Fuera de horario', estado_ui: 'no_disponible', estado_ui_label: 'No disponible', tarea: { id_tarea: 18, nombre: 'Tarea normal bloqueada' } }],
    })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByText('Tarea normal bloqueada'))

    expect(screen.getByText('Fuera de horario')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Tarea normal bloqueada/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Registrar 1 tarea/i })).not.toBeInTheDocument()
  })

  it('keeps an available deposit task opening its existing V2 flow', async () => {
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { ...taskResponse.results[0].tarea, nombre: 'Depósito disponible V2', modo_cumplimiento: 'deposit' } }],
    })

    render(<MemoryRouter><MisTareasV2Page /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir registro de depósito: Depósito disponible V2' }))

    expect(await screen.findByRole('dialog', { name: 'Registrar depósito' })).toBeInTheDocument()
    expect(openDepositReport).toHaveBeenCalledWith({ sucursal_tarea_id: 44 })
  })

  it('registra que el guardia no se presentó solamente cuando se escribe una nota', async () => {
    const revisionTask = {
      id_sucursal_tarea: 15,
      jornada: 'manana',
      hora: '09:00',
      disponible_para_registro: true,
      estado_ui: 'disponible',
      estado_ui_label: 'Disponible',
      tarea: { id_tarea: 30, nombre: 'Registro de Guardia', es_revision_guardia: true },
      revision_guardia: { requiere_formulario: true, numero_guardias: 2, id_sucursal_tarea: 15 },
    }
    getMisTareas.mockResolvedValue({
      ...taskResponse,
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-09' },
      results: [revisionTask],
    })
    getRevisionGuardia.mockResolvedValue({
      fecha: '2026-09-09',
      numero_guardias: 2,
      guardias_requeridos: [1, 2],
      puede_guardar: true,
      motivo_no_disponible: null,
      revision: null,
    })
    guardarRevisionGuardia.mockResolvedValue({ revision: { id_revision_guardia: 9 } })

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByText('Registro de Guardia'))
    fireEvent.click(await screen.findByRole('button', { name: 'No se presentó guardia' }))
    expect(screen.getByText(/sumará su peso completo/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Guardar ausencia' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('La nota es requerida')

    fireEvent.change(screen.getByLabelText('Nota *'), {
      target: { value: 'El guardia asignado no se presentó al turno.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ausencia' }))

    expect(guardarRevisionGuardia).toHaveBeenCalledWith({
      id_sucursal_tarea: 15,
      fecha: '2026-09-09',
      no_se_presento_guardia: true,
      notas: 'El guardia asignado no se presentó al turno.',
    })
    expect(registrarTarea).not.toHaveBeenCalled()
    expect(registrarTareasLote).not.toHaveBeenCalled()
  })

  it('ignores an older task-list response that resolves after the selected-date response', async () => {
    let resolveInitialRequest
    let resolveSelectedDateRequest
    const initialRequest = new Promise((resolve) => { resolveInitialRequest = resolve })
    const selectedDateRequest = new Promise((resolve) => { resolveSelectedDateRequest = resolve })
    const initialResponse = {
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 1, nombre: 'Previous date task' } }],
    }
    const selectedDateResponse = {
      ...taskResponse,
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-06' },
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 2, nombre: 'Selected date task' } }],
    }
    getMisTareas.mockImplementationOnce(() => initialRequest).mockImplementationOnce(() => selectedDateRequest)

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    await waitFor(() => expect(getMisTareas).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-09-06' } })
    await waitFor(() => expect(getMisTareas).toHaveBeenCalledTimes(2))

    resolveSelectedDateRequest(selectedDateResponse)
    expect(await screen.findByText('Selected date task')).toBeInTheDocument()

    resolveInitialRequest(initialResponse)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText('Previous date task')).not.toBeInTheDocument()
  })

  it('posts the selected response fecha when completing a task after changing the date', async () => {
    const selectedDateResponse = {
      ...taskResponse,
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-06' },
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 19, nombre: 'Selected date completion' } }],
    }
    getMisTareas.mockResolvedValueOnce(taskResponse).mockResolvedValueOnce(selectedDateResponse).mockResolvedValueOnce(selectedDateResponse)
    registrarTarea.mockResolvedValue({})

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    await screen.findByText('Envio de deposito de Sucursal.')

    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-09-06' } })
    const checkbox = await screen.findByRole('checkbox', { name: /Seleccionar Selected date completion/i })
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: /Registrar 1 tarea/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }))

    await waitFor(() => expect(registrarTarea).toHaveBeenCalledWith({
      id_tarea: 19,
      fecha: '2026-09-06',
      notas: undefined,
    }))
  })

  it('does not let an accepted field-work action refresh its original date after switching dates', async () => {
    let resolveAcceptance
    const acceptance = new Promise((resolve) => { resolveAcceptance = resolve })
    perfil = { type: 'gerente_area', can_access_my_tasks: true }
    const selectedDateResponse = {
      ...taskResponse,
      meta: { ...taskResponse.meta, fecha_consultada: '2026-09-06' },
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 2, nombre: 'Selected date task' } }],
    }
    getMisTareas.mockResolvedValueOnce(taskResponse).mockResolvedValueOnce(selectedDateResponse)
    getTrabajosCampo
      .mockResolvedValueOnce({ results: [{ id_trabajo_campo: 9, fecha: '2026-09-05', jornada: 'manana' }] })
      .mockResolvedValueOnce({ results: [{ id_trabajo_campo: 10, fecha: '2026-09-06', jornada: 'manana' }] })
    aceptarTrabajoCampo.mockReturnValueOnce(acceptance)

    render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Aceptar' }))
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-09-06' } })

    expect(await screen.findByText('Selected date task')).toBeInTheDocument()
    resolveAcceptance({})
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(getMisTareas).toHaveBeenCalledTimes(2)
    expect(getTrabajosCampo).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Selected date task')).toBeInTheDocument()
  })

  it.each([
    ['accept', aceptarTrabajoCampo, 'Aceptar'],
    ['reject', rechazarTrabajoCampo, 'Rechazar'],
  ])('does not warn after unmounting during a pending field-work %s action', async (_action, request, buttonName) => {
    let resolveRequest
    const pendingRequest = new Promise((resolve) => { resolveRequest = resolve })
    perfil = { type: 'gerente_area', can_access_my_tasks: true }
    getTrabajosCampo.mockResolvedValue({ results: [{ id_trabajo_campo: 9, fecha: '2026-09-05', jornada: 'manana' }] })
    request.mockReturnValueOnce(pendingRequest)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { unmount } = render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: buttonName }))
    unmount()
    resolveRequest({})
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('does not warn after unmounting during pending individual or batch registration', async () => {
    let resolveIndividual
    let resolveBatch
    const individualRequest = new Promise((resolve) => { resolveIndividual = resolve })
    const batchRequest = new Promise((resolve) => { resolveBatch = resolve })
    registrarTarea.mockReturnValueOnce(individualRequest)
    registrarTareasLote.mockReturnValueOnce(batchRequest)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const individualView = render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Seleccionar Envio de deposito/i }))
    fireEvent.click(screen.getByRole('button', { name: /Registrar 1 tarea/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    individualView.unmount()
    resolveIndividual({})

    getMisTareas.mockResolvedValue({
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 2, disponibles: 2, manana: { total: 2 } },
      results: [
        { ...taskResponse.results[0], tarea: { id_tarea: 18, nombre: 'First task' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 45, tarea: { id_tarea: 19, nombre: 'Second task' } },
      ],
    })
    const batchView = render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Seleccionar First task/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Seleccionar Second task/i }))
    fireEvent.click(screen.getByRole('button', { name: /Registrar 2 tareas/i }))
    batchView.unmount()
    resolveBatch({ errores: [] })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('does not render a prior-session task after identity changes while its request is in flight', async () => {
    let resolvePriorSessionRequest
    const priorSessionRequest = new Promise((resolve) => { resolvePriorSessionRequest = resolve })
    getMisTareas.mockImplementationOnce(() => priorSessionRequest)
    const renderPage = () => <MemoryRouter><MisTareasPage /></MemoryRouter>

    const view = render(renderPage())
    await waitFor(() => expect(getMisTareas).toHaveBeenCalledTimes(1))

    perfil = { type: 'gerente_sucursal', can_access_my_tasks: true, sucursal: { nombre: 'Sucursal Sur' } }
    view.rerender(renderPage())

    resolvePriorSessionRequest({
      ...taskResponse,
      results: [{ ...taskResponse.results[0], tarea: { id_tarea: 3, nombre: 'Prior-session task' } }],
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText('Prior-session task')).not.toBeInTheDocument()
  })

  describe('partial batch outcomes', () => {
    const batchTasks = {
      ...taskResponse,
      resumen: { ...taskResponse.resumen, total: 2, disponibles: 2, manana: { total: 2 } },
      results: [
        { ...taskResponse.results[0], tarea: { id_tarea: 18, nombre: 'Apertura' } },
        { ...taskResponse.results[0], id_sucursal_tarea: 45, tarea: { id_tarea: 19, nombre: 'Cierre' } },
      ],
    }

    async function submitSelectedBatch() {
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar Apertura' }))
      fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Cierre' }))
      fireEvent.click(screen.getByRole('button', { name: 'Registrar 2 tareas' }))
    }

    it('shows an accessible partial outcome after selection clears and tasks reloads', async () => {
      getMisTareas.mockResolvedValue(batchTasks)
      registrarTareasLote.mockResolvedValue({
        detail: 'Registro parcial',
        registros: [{ id_registro_tarea: 91 }],
        errores: [{ id_tarea: 19, detail: { registro: ['La tarea ya fue registrada.'] } }],
      })

      render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
      await submitSelectedBatch()

      const outcome = await screen.findByRole('status')
      expect(outcome).toHaveAttribute('aria-live', 'polite')
      expect(within(outcome).getByRole('heading', { name: 'Resultado del registro por lote' })).toBeInTheDocument()
      expect(outcome).toHaveTextContent('1 tarea registrada y 1 tarea no registrada.')
      expect(within(outcome).getByRole('list')).toHaveTextContent('Cierre')
      expect(within(outcome).getByRole('list')).toHaveTextContent('La tarea ya fue registrada.')
      expect(screen.queryByRole('button', { name: 'Registrar 2 tareas' })).not.toBeInTheDocument()
      await waitFor(() => expect(getMisTareas).toHaveBeenCalledTimes(2))
      expect(screen.getByRole('status')).toHaveTextContent('Cierre')
    })

    it('clears the prior partial outcome when a new batch begins', async () => {
      getMisTareas.mockResolvedValue(batchTasks)
      registrarTareasLote
        .mockResolvedValueOnce({ registros: [{ id_registro_tarea: 91 }], errores: [{ id_tarea: 19, detail: 'Duplicada.' }] })
        .mockResolvedValueOnce({ registros: [{ id_registro_tarea: 92 }, { id_registro_tarea: 93 }], errores: [] })

      render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
      await submitSelectedBatch()
      expect(await screen.findByRole('status')).toHaveTextContent('Duplicada.')

      await submitSelectedBatch()
      await waitFor(() => expect(registrarTareasLote).toHaveBeenCalledTimes(2))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('does not create a partial outcome for total success or the existing 400 failure path', async () => {
      getMisTareas.mockResolvedValue(batchTasks)
      registrarTareasLote.mockResolvedValueOnce({ registros: [{ id_registro_tarea: 91 }, { id_registro_tarea: 92 }], errores: [] })

      const firstView = render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
      await submitSelectedBatch()
      await waitFor(() => expect(registrarTareasLote).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      firstView.unmount()

      registrarTareasLote.mockRejectedValueOnce(Object.assign(new Error('No se pudo registrar el lote.'), { status: 400 }))
      render(<MemoryRouter><MisTareasPage /></MemoryRouter>)
      await submitSelectedBatch()
      await waitFor(() => expect(registrarTareasLote).toHaveBeenCalledTimes(2))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})
