import { apiRequest } from '../../../services/apiClient'

const BASE = '/api/calendar/performance/systems/'

function query(scope, extras = {}) {
  const values = { area_id: scope.areaId, responsibility_id: scope.responsibilityId, month: scope.month, ...extras }
  const params = new URLSearchParams()
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  })
  return `?${params}`
}

async function get(path) {
  const response = await apiRequest(`${BASE}${path}`, { method: 'GET' })
  const data = await response.json().catch(() => null)
  if (response.ok) return data
  const error = new Error('No fue posible consultar las tareas o la evidencia.')
  error.status = response.status
  throw error
}

export function getSystemsOccurrences({ areaId, responsibilityId, month, cursor, limit }) {
  return get(`occurrences/${query({ areaId, responsibilityId, month }, { cursor, limit })}`)
}

export async function getSystemsOccurrenceDetail(scope, id) {
  const data = await get(`occurrences/${encodeURIComponent(String(id))}/${query(scope)}`)
  return {
    task: { title: data?.occurrence?.task_snapshot?.title },
    origin_date_local: data?.occurrence?.origin_date_local,
    attribution_month: data?.occurrence?.attribution_month,
    frozen_weight: data?.occurrence?.frozen_weight,
    latest_revision: data?.latest_revision ?? null,
    revision_history: Array.isArray(data?.revision_history) ? data.revision_history : [],
  }
}

export function getSystemsEvidence(scope, reference) {
  return get(`evidence/${encodeURIComponent(reference)}/${query(scope)}`)
}
