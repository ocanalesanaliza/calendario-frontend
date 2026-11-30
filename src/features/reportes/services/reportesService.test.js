import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generarReportePdf } from './reportesService'

const apiRequest = vi.hoisted(() => vi.fn())

vi.mock('../../../services/apiClient', () => ({ apiRequest }))

describe('reportesService', () => {
  beforeEach(() => apiRequest.mockReset())

  it('requests a PDF through apiRequest and preserves its download response', async () => {
    const blob = new Blob(['PDF content'], { type: 'application/pdf' })
    apiRequest.mockResolvedValue({
      ok: true,
      blob: vi.fn().mockResolvedValue(blob),
      headers: {
        get: vi.fn((name) => ({
          'Content-Disposition': 'attachment; filename="rendimiento.pdf"',
          'X-Correos-Enviados': '3',
        })[name] ?? null),
      },
    })

    await expect(generarReportePdf({ desde: '2026-11-01', hasta: '2026-11-30' })).resolves.toEqual({
      blob,
      filename: 'rendimiento.pdf',
      correos: 3,
    })

    expect(apiRequest).toHaveBeenCalledWith('/api/reportes/rendimiento/generar/', {
      method: 'POST',
      body: JSON.stringify({ desde: '2026-11-01', hasta: '2026-11-30', formato: 'pdf' }),
    })
  })
})
