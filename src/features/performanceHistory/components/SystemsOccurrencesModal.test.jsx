import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SystemsOccurrencesModal from './SystemsOccurrencesModal'

const service = vi.hoisted(() => ({ getSystemsOccurrences: vi.fn(), getSystemsOccurrenceDetail: vi.fn() }))
vi.mock('../services/systemsEvidenceService', () => service)
const row = { area: { id: 7 }, responsibility: { id: 19 }, period: '2026-10' }
const auto = (id, title, structured_evidence = []) => ({ id, task: { title }, latest_status: 'completed', origin_date_local: '2026-10-01', structured_evidence })
const manual = [{ id: 1, provenance: 'manual_catalog', task: { title: 'Manual única' }, latest_status: 'completed', structured_evidence: [{ type: 'manual_inventory_area', reference: 'signed.manual' }] }, { id: 1, provenance: 'ad_hoc', name: 'Actividad única', latest_status: 'pending' }]
const context = (country = 2) => sessionStorage.setItem('calendar_organization_context', JSON.stringify({ company_id: 1, country_id: country }))
const renderModal = (props = {}) => render(<SystemsOccurrencesModal row={row} onClose={vi.fn()} {...props} />)

describe('Systems occurrences modal', () => {
  beforeEach(() => { vi.clearAllMocks(); context() })

  it('distinguishes loading and error, with a retry', async () => {
    let reject
    service.getSystemsOccurrences.mockReturnValueOnce(new Promise((_, fail) => { reject = fail })).mockResolvedValueOnce({ results: [], manual_results: [] })
    renderModal()
    expect(screen.getByRole('status', { name: 'Cargando' })).toBeInTheDocument()
    await waitFor(() => expect(service.getSystemsOccurrences).toHaveBeenCalledTimes(1))
    await act(async () => reject(Object.assign(new Error(), { status: 403 })))
    expect(screen.getByRole('alert')).toHaveTextContent('No tienes autorización')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('No hay tareas registradas disponibles para esta fila.')).toBeInTheDocument()
  })

  it('paginates only automatic items and does not duplicate complete manual and ad hoc entries', async () => {
    service.getSystemsOccurrences.mockResolvedValueOnce({ results: [auto(1, 'Primera')], manual_results: manual, next_cursor: 'cursor+/1' }).mockResolvedValueOnce({ results: [auto(1, 'Primera'), auto(2, 'Segunda')], manual_results: manual, next_cursor: null })
    renderModal()
    await screen.findByText('Primera')
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más ocurrencias' }))
    await screen.findByText('Segunda')
    expect(screen.getAllByText('Primera')).toHaveLength(1)
    expect(service.getSystemsOccurrences).toHaveBeenLastCalledWith({ areaId: 7, responsibilityId: 19, month: '2026-10', cursor: 'cursor+/1', limit: 25 })
    fireEvent.click(screen.getByRole('tab', { name: /Tareas registradas de forma manual/ }))
    expect(screen.getAllByText('Manual única')).toHaveLength(1)
    expect(screen.getAllByText('Actividad única')).toHaveLength(1)
  })

  it('rejects late data when the selected organizational context changes', async () => {
    let resolve
    service.getSystemsOccurrences.mockReturnValue(new Promise((done) => { resolve = done }))
    renderModal()
    await waitFor(() => expect(service.getSystemsOccurrences).toHaveBeenCalledTimes(1))
    context(3)
    await act(async () => resolve({ results: [auto(1, 'Dato obsoleto')], manual_results: [] }))
    expect(screen.queryByText('Dato obsoleto')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('contexto de empresa o país cambió')
  })

  it('requires an organizational context before making a request', async () => {
    sessionStorage.removeItem('calendar_organization_context')
    renderModal()
    expect(await screen.findByRole('alert')).toHaveTextContent('contexto de empresa o país')
    expect(service.getSystemsOccurrences).not.toHaveBeenCalled()
  })

  it('discards late results after closing and opening another row', async () => {
    let resolve
    service.getSystemsOccurrences.mockReturnValueOnce(new Promise((done) => { resolve = done })).mockResolvedValueOnce({ results: [auto(2, 'Otra fila')], manual_results: [] })
    const first = renderModal()
    await waitFor(() => expect(service.getSystemsOccurrences).toHaveBeenCalledTimes(1))
    first.unmount()
    renderModal({ row: { ...row, responsibility: { id: 20 } } })
    await screen.findByText('Otra fila')
    await act(async () => resolve({ results: [auto(1, 'Fila anterior')], manual_results: [] }))
    expect(screen.queryByText('Fila anterior')).not.toBeInTheDocument()
  })

  it('keeps existing results during incremental loading and permits retry after failure', async () => {
    let reject
    service.getSystemsOccurrences.mockResolvedValueOnce({ results: [auto(1, 'Primera')], manual_results: [], next_cursor: 'next' })
      .mockReturnValueOnce(new Promise((_, fail) => { reject = fail }))
      .mockResolvedValueOnce({ results: [auto(2, 'Segunda')], manual_results: [], next_cursor: null })
    renderModal()
    await screen.findByText('Primera')
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más ocurrencias' }))
    expect(screen.getByRole('button', { name: 'Cargando más…' })).toBeDisabled()
    expect(screen.getByText('Primera')).toBeVisible()
    await act(async () => reject(new Error('offline')))
    expect(screen.getByText('Primera')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar cargar más ocurrencias' }))
    expect(await screen.findByText('Segunda')).toBeVisible()
  })

  it('does not show a late occurrence detail after the modal is closed', async () => {
    let resolve
    service.getSystemsOccurrences.mockResolvedValue({ results: [auto(1, 'Primera')], manual_results: [] })
    service.getSystemsOccurrenceDetail.mockReturnValue(new Promise((done) => { resolve = done }))
    const first = renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /Primera/ }))
    await waitFor(() => expect(service.getSystemsOccurrenceDetail).toHaveBeenCalledTimes(1))
    first.unmount()
    service.getSystemsOccurrences.mockResolvedValue({ results: [auto(2, 'Otra fila')], manual_results: [] })
    renderModal({ row: { ...row, responsibility: { id: 20 } } })
    await screen.findByText('Otra fila')
    await act(async () => resolve({ task: { title: 'Detalle anterior' }, revision_history: [] }))
    expect(screen.queryByText('Detalle anterior')).not.toBeInTheDocument()
  })

  it('shows the current state even when the revision history is out of order', async () => {
    service.getSystemsOccurrences.mockResolvedValue({ results: [auto(1, 'Tarea')], manual_results: [] })
    service.getSystemsOccurrenceDetail.mockResolvedValue({ task: { title: 'Tarea' }, latest_revision: { status: 'justified', effective_at: '2026-10-04' }, revision_history: [{ status: 'justified', effective_at: '2026-10-04' }, { status: 'overdue', effective_at: '2026-10-03' }, { status: 'pending', effective_at: '2026-10-02' }] })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /Tarea/ }))
    expect(await screen.findByText('Justificada')).toBeInTheDocument()
    expect(screen.queryByText('Historial de revisiones')).not.toBeInTheDocument()
    expect(screen.queryByText(/2026-10-02|2026-10-03/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Pendiente|Vencida/)).not.toBeInTheDocument()
  })

  it('shows another current state without using the last history item', async () => {
    service.getSystemsOccurrences.mockResolvedValue({ results: [auto(1, 'Tarea')], manual_results: [] })
    service.getSystemsOccurrenceDetail.mockResolvedValue({ task: { title: 'Tarea' }, latest_revision: { status: 'completed' }, revision_history: [{ status: 'overdue', effective_at: '2026-10-03' }] })
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /Tarea/ }))
    expect(await screen.findByText('Completada')).toBeInTheDocument()
    expect(screen.queryByText(/Vencida/)).not.toBeInTheDocument()
  })

  it('retains a page that resolves while occurrence detail is loading', async () => {
    let resolvePage, resolveDetail
    service.getSystemsOccurrences.mockResolvedValueOnce({ results: [auto(1, 'Primera')], manual_results: [], next_cursor: 'next' })
      .mockReturnValueOnce(new Promise((resolve) => { resolvePage = resolve }))
    service.getSystemsOccurrenceDetail.mockReturnValue(new Promise((resolve) => { resolveDetail = resolve }))
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar más ocurrencias' }))
    fireEvent.click(screen.getByRole('button', { name: /Primera/ }))
    await act(async () => resolvePage({ results: [auto(2, 'Segunda')], manual_results: [], next_cursor: null }))
    await act(async () => resolveDetail({ task: { title: 'Primera' }, revision_history: [] }))
    fireEvent.click(screen.getByRole('button', { name: 'Volver a la lista' }))
    expect(screen.getByText('Segunda')).toBeInTheDocument()
  })

  it.each([['cancelled', 'Cancelada'], ['rescheduled', 'Reprogramada']])('shows manual status %s', async (status, label) => {
    service.getSystemsOccurrences.mockResolvedValue({ results: [], manual_results: [{ id: 5, provenance: 'ad_hoc', name: 'Actividad', latest_status: status }] })
    renderModal()
    fireEvent.click(await screen.findByRole('tab', { name: /manual/ }))
    expect(screen.getByText(new RegExp(label))).toBeInTheDocument()
  })

  it('allows only supported structured evidence routes with row and context and rejects URL-like references', async () => {
    service.getSystemsOccurrences.mockResolvedValue({ results: [auto(1, 'Automática', [{ type: 'deposit_review', reference: 'signed.deposit' }, { type: 'unknown', reference: 'x' }, { type: 'inventory_area', reference: 'https://evil.example/' }])], manual_results: manual })
    service.getSystemsOccurrenceDetail.mockResolvedValue({ task: { title: 'Automática' }, revision_history: [] })
    const tab = { opener: window, location: { href: '' } }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab)
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: /Automática/ }))
    await waitFor(() => expect(service.getSystemsOccurrenceDetail).toHaveBeenCalledWith({ areaId: 7, responsibilityId: 19, month: '2026-10' }, 1))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Ver inventario de área' })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ver revisión de depósitos' }))
    expect(open).toHaveBeenCalledWith('', '_blank')
    expect(tab.opener).toBeNull()
    expect(tab.location.href).toBe('/evidencia-systems/depositos/signed.deposit?area_id=7&responsibility_id=19&month=2026-10&company_id=1&country_id=2')
    open.mockRestore()
  })

  it('offers manual inventory only for a completed manual catalog entry', async () => {
    service.getSystemsOccurrences.mockResolvedValue({ results: [], manual_results: [
      ...manual,
      { id: 2, provenance: 'manual_catalog', task: { title: 'Pendiente' }, latest_status: 'pending', structured_evidence: [{ type: 'manual_inventory_area', reference: 'no' }] },
      { id: 3, provenance: 'ad_hoc', name: 'Sin evidencia', latest_status: 'completed', structured_evidence: [{ type: 'manual_inventory_area', reference: 'no' }] },
    ] })
    const tab = { opener: window, location: { href: '' } }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab)
    renderModal()
    fireEvent.click(await screen.findByRole('tab', { name: /Tareas registradas de forma manual/ }))
    expect(screen.getAllByRole('button', { name: 'Ver inventario de área' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Ver inventario de área' }))
    expect(tab.location.href).toContain('/evidencia-systems/inventario/signed.manual?')
    open.mockRestore()
  })
})
