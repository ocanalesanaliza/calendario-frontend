import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SystemsDepositPage from './SystemsDepositPage'

const api = vi.hoisted(() => ({
  getOrganizationContext: vi.fn(),
  getSystemsDepositBranches: vi.fn(),
  openSystemsDepositReport: vi.fn(),
}))

vi.mock('../../../services/organizationContext', () => ({ getOrganizationContext: api.getOrganizationContext }))
vi.mock('../services/depositService', () => ({
  getSystemsDepositBranches: api.getSystemsDepositBranches,
  openSystemsDepositReport: api.openSystemsDepositReport,
}))
vi.mock('../components/DepositDemoModal', () => ({
  DepositDemoModal: ({ systems }) => <div>Reporte {systems.report.id} de sucursal {systems.branchId}</div>,
}))

describe('SystemsDepositPage', () => {
  beforeEach(() => {
    api.getOrganizationContext.mockReset().mockReturnValue({ company_id: 1, country_id: 2 })
    api.getSystemsDepositBranches.mockReset().mockResolvedValue({ results: [{ id_sucursal: 7, codigo: 'NORTE', nombre: 'Sucursal Norte' }] })
    api.openSystemsDepositReport.mockReset().mockResolvedValue({ report: { id: 'opaque-report' } })
  })

  it('requires a selected company and country before loading branches', () => {
    api.getOrganizationContext.mockReturnValue(null)
    render(<SystemsDepositPage />)
    expect(screen.getByText('Selecciona una empresa y un país antes de continuar.')).toBeInTheDocument()
    expect(api.getSystemsDepositBranches).not.toHaveBeenCalled()
  })

  it('opens the selected branch in the existing deposit modal', async () => {
    render(<SystemsDepositPage />)
    await screen.findByRole('option', { name: 'NORTE — Sucursal Norte' })
    fireEvent.change(screen.getByLabelText('Sucursal'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Abrir depósito' }))
    await waitFor(() => expect(api.openSystemsDepositReport).toHaveBeenCalledWith(7))
    expect(await screen.findByText('Reporte opaque-report de sucursal 7')).toBeInTheDocument()
  })
})
