import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import InventoryCorrectionPage from './InventoryCorrectionPage'
import { previewError, previewErrorCases } from '../previewErrorCases'

const { getHistoryDetail, previewInventory, correctInventory } = vi.hoisted(() => ({ getHistoryDetail: vi.fn(), previewInventory: vi.fn(), correctInventory: vi.fn() }))

vi.mock('../inventoryService', () => ({ getHistoryDetail, previewInventory, correctInventory, newIdempotencyKey: () => 'stable-key' }))

function Location() { return <output data-testid="location">{useLocation().pathname}</output> }

describe('InventoryCorrectionPage', () => {
  it.each(['inventory_branch', 'inventory_area'].flatMap((inventoryType) =>
    previewErrorCases.map((testCase) => ({ ...testCase, inventoryType })),
  ))('explains $name in $inventoryType correction', async ({ inventoryType, errors, messages }) => {
    getHistoryDetail.mockResolvedValue({ submission: { id: 501, inventory_type: inventoryType, expected_version: 2 } })
    previewInventory.mockRejectedValueOnce(previewError(errors))
    render(<MemoryRouter initialEntries={['/historial-inventarios/501/corregir']}><Routes><Route path="/historial-inventarios/:submissionId/corregir" element={<InventoryCorrectionPage />} /></Routes></MemoryRouter>)
    fireEvent.change(await screen.findByLabelText('Archivo XLSX'), { target: { files: [new File(['xlsx'], 'inventory.xlsx')] } })
    const alert = await screen.findByRole('alert')
    messages.forEach((message) => expect(alert).toHaveTextContent(message))
    expect(alert).not.toHaveTextContent('VALID-PRODUCT')
    expect(screen.getByRole('button', { name: 'Enviar corrección' })).toBeDisabled()
  })
  it.each(['inventory_branch', 'inventory_area'])('explains an invalid expiration date in %s preview', async (inventoryType) => {
    getHistoryDetail.mockResolvedValue({ submission: { id: 501, inventory_type: inventoryType, expected_version: 2 } })
    previewInventory.mockRejectedValueOnce(Object.assign(new Error('invalid'), { fields: { errors: [{ row: 6, fields: { expiration_date: ['invalid'] } }] } }))
    render(<MemoryRouter initialEntries={['/historial-inventarios/501/corregir']}><Routes><Route path="/historial-inventarios/:submissionId/corregir" element={<InventoryCorrectionPage />} /></Routes></MemoryRouter>)
    fireEvent.change(await screen.findByLabelText('Archivo XLSX'), { target: { files: [new File(['xlsx'], 'inventory.xlsx')] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Fila 6 — Fecha vencimiento: fecha no válida. Usa el formato DD/MM/AAAA, por ejemplo 20/12/2028, o deja la celda vacía.')
  })
  it.each([
    ['inventory_branch', ['Codigo Producto', 'Producto', 'Costo', 'Punto Reorden', 'Existencia', 'Existencia fisica', 'Fecha vencimiento']],
    ['inventory_area', ['Codigo Producto', 'Producto', 'Costo', 'Sucursal', 'Punto Reorden', 'Existencia', 'Existencia fisica', 'Fecha vencimiento']],
  ])('shows the workbook columns in order for %s correction', async (inventoryType, headers) => {
    getHistoryDetail.mockResolvedValue({ submission: { id: 501, inventory_type: inventoryType, expected_version: 2 } })
    render(<MemoryRouter initialEntries={['/historial-inventarios/501/corregir']}><Routes><Route path="/historial-inventarios/:submissionId/corregir" element={<InventoryCorrectionPage />} /></Routes></MemoryRouter>)
    const list = await screen.findByRole('list', { name: 'Columnas del archivo' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(headers)
    expect(screen.getByRole('heading', { name: 'Formato del archivo' })).toBeInTheDocument()
    expect(screen.getByText('Primera fila del Excel, en este orden')).toBeInTheDocument()
    expect(screen.getByText('Fecha opcional · DD/MM/AAAA')).toBeInTheDocument()
    expect(screen.getByText(/formatos anteriores también se aceptan/i)).toBeInTheDocument()
  })
  it.each(['inventory_branch', 'inventory_area'])('blocks negative edited physical stock for %s correction', async (inventoryType) => {
    getHistoryDetail.mockResolvedValue({ submission: { id: 501, inventory_type: inventoryType, expected_version: 2 } })
    previewInventory.mockResolvedValue({ rows: [{ code: 'A-1', product: 'Arroz', stock: -2, cost: 3, physical_stock: 0 }] })
    correctInventory.mockClear()
    render(<MemoryRouter initialEntries={['/historial-inventarios/501/corregir']}><Routes><Route path="/historial-inventarios/:submissionId/corregir" element={<InventoryCorrectionPage />} /></Routes></MemoryRouter>)
    const file = new File(['xlsx'], 'inventory.xlsx')
    fireEvent.change(await screen.findByLabelText('Archivo XLSX'), { target: { files: [file] } })
    await screen.findByText(/1 productos listos para conteo\./)
    expect(screen.getByRole('button', { name: 'Enviar corrección' })).toBeEnabled()
    fireEvent.click(document.querySelector('.MuiDataGrid-row[data-id="A-1"] [data-field="physical_stock"]'))
    fireEvent.change(await screen.findByLabelText('Existencia física para Arroz'), { target: { value: '-1' } })
    expect(screen.getByRole('button', { name: 'Enviar corrección' })).toBeDisabled()
    expect(correctInventory).not.toHaveBeenCalled()
  })
  it('loads the selected correction and returns to history in the same tab', async () => {
    getHistoryDetail.mockResolvedValue({ submission: { id: 501, inventory_type: 'inventory_branch', expected_version: 2 } })
    render(<MemoryRouter initialEntries={['/historial-inventarios/501/corregir']}><Routes><Route path="/historial-inventarios/:submissionId/corregir" element={<InventoryCorrectionPage />} /><Route path="/historial-inventarios" element={<Location />} /></Routes></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: 'Corrección de inventario' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar y salir' }))
    expect(await screen.findByTestId('location')).toHaveTextContent('/historial-inventarios')
  })
})
