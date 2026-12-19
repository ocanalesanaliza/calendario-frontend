import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SystemsEvidencePage from './SystemsEvidencePage'

const service = vi.hoisted(() => ({ getSystemsEvidence: vi.fn() }))
vi.mock('../services/systemsEvidenceService', () => service)
const query = '?area_id=7&responsibility_id=19&month=2026-10&company_id=1&country_id=2'
const context = (country = 2) => sessionStorage.setItem('calendar_organization_context', JSON.stringify({ company_id: 1, country_id: country }))
function renderPage(kind = 'inventory', suffix = query) {
  return render(<MemoryRouter initialEntries={[`/evidence/ref${suffix}`]}><Routes><Route path="/evidence/:reference" element={<SystemsEvidencePage kind={kind} />} /></Routes></MemoryRouter>)
}

describe('Systems structured evidence', () => {
  beforeEach(() => { vi.clearAllMocks(); context() })

  it('renders the GO inventory presentation using the scoped Systems resolver', async () => {
    service.getSystemsEvidence.mockResolvedValue({ type: 'inventory_area', inventory: { branch: { name: 'Sucursal Norte' }, revisions: [] } })
    renderPage()
    expect(await screen.findByText('Sucursal Norte')).toBeInTheDocument()
    expect(service.getSystemsEvidence).toHaveBeenCalledWith({ areaId: '7', responsibilityId: '19', month: '2026-10' }, 'ref')
  })

  it('rejects an unsupported or mismatched evidence type', async () => {
    service.getSystemsEvidence.mockResolvedValue({ type: 'unknown', inventory: { branch: { name: 'No mostrar' } } })
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible')
    expect(screen.queryByText('No mostrar')).not.toBeInTheDocument()
  })

  it('does not request when the organizational context differs', async () => {
    context(3)
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('contexto')
    expect(service.getSystemsEvidence).not.toHaveBeenCalled()
  })

  it('discards a response after the context changes', async () => {
    let resolve
    service.getSystemsEvidence.mockReturnValue(new Promise((done) => { resolve = done }))
    renderPage()
    context(3)
    await act(async () => resolve({ type: 'inventory_area', inventory: { branch: { name: 'Obsoleta' }, revisions: [] } }))
    expect(screen.getByRole('alert')).toHaveTextContent('contexto')
    expect(screen.queryByText('Obsoleta')).not.toBeInTheDocument()
  })
})
