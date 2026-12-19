import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apiRequest } from '../../../services/apiClient'
import { getSystemsOccurrences, getSystemsOccurrenceDetail, getSystemsEvidence } from './systemsEvidenceService'

vi.mock('../../../services/apiClient', () => ({ apiRequest: vi.fn() }))

describe('Systems row evidence service', () => {
  const scope = { areaId: 7, responsibilityId: 19, month: '2026-10' }
  beforeEach(() => {
    vi.clearAllMocks()
    apiRequest.mockResolvedValue({ ok: true, json: async () => ({ results: [] }) })
  })

  it('sends the row scope and opaque cursor for automatic pages', async () => {
    await getSystemsOccurrences({ ...scope, cursor: 'a+/b', limit: 25 })
    expect(apiRequest).toHaveBeenCalledWith('/api/calendar/performance/systems/occurrences/?area_id=7&responsibility_id=19&month=2026-10&cursor=a%2B%2Fb&limit=25', { method: 'GET' })
  })

  it('scopes detail and evidence requests to the row', async () => {
    await getSystemsOccurrenceDetail(scope, 42)
    await getSystemsEvidence(scope, 'opaque.reference')
    expect(apiRequest).toHaveBeenNthCalledWith(1, '/api/calendar/performance/systems/occurrences/42/?area_id=7&responsibility_id=19&month=2026-10', { method: 'GET' })
    expect(apiRequest).toHaveBeenNthCalledWith(2, '/api/calendar/performance/systems/evidence/opaque.reference/?area_id=7&responsibility_id=19&month=2026-10', { method: 'GET' })
  })
})
