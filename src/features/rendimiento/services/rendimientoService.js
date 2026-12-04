import { apiRequest } from '../../../services/apiClient'

function parseDetail(detail) {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map(parseDetail).filter(Boolean).join(' ')
  if (detail && typeof detail === 'object') return Object.values(detail).map(parseDetail).filter(Boolean).join(' ')
  return ''
}

function resultadoConAcceso(data, key) {
  const resultado = data[key]
  if (!resultado || typeof resultado !== 'object') return resultado
  return { ...resultado, acceso: data.acceso ?? resultado.acceso }
}

export function normalizarEstadoPreparacion(estadoPreparacion, data = {}) {
  const origen = estadoPreparacion && typeof estadoPreparacion === 'object'
    ? estadoPreparacion
    : { estado: estadoPreparacion }
  const estado = origen.estado || 'snapshot_existente'
  const normalizado = { estado }
  for (const clave of ['error_codigo', 'error_resumen']) {
    if (origen[clave] ?? data[clave]) normalizado[clave] = origen[clave] ?? data[clave]
  }
  return normalizado
}

export async function getRendimientoDiario(params = {}) {
  const query = new URLSearchParams(params).toString()
  const res = await apiRequest(`/api/rendimiento/diario/${query ? `?${query}` : ''}`)
  const data = await res.json()
  if (!res.ok) throw new Error(parseDetail(data.detail) || 'Error al cargar rendimiento diario')
  const estadoPreparacion = normalizarEstadoPreparacion(data.estado_preparacion, data)
  if (data.operacion_habilitada === false) return { ...data, estado_preparacion: estadoPreparacion }

  const rendimiento = resultadoConAcceso(data, 'rendimiento')
  if (!rendimiento || typeof rendimiento !== 'object') return { estado_preparacion: estadoPreparacion, acceso: data.acceso }
  if (!('operacion_habilitada' in data)) return { ...rendimiento, estado_preparacion: estadoPreparacion }
  return { ...rendimiento, estado_preparacion: estadoPreparacion, operacion_habilitada: data.operacion_habilitada, motivo_no_disponible: data.motivo_no_disponible }
}

export async function getRendimientoMensual(params = {}) {
  const query = new URLSearchParams(params).toString()
  const res = await apiRequest(`/api/rendimiento/mensual/${query ? `?${query}` : ''}`)
  const data = await res.json()
  if (!res.ok) throw new Error(parseDetail(data.detail) || 'Error al cargar rendimiento mensual')
  return resultadoConAcceso(data, 'resumen')
}

export async function getAjustesRendimiento(params = {}) {
  const query = new URLSearchParams(params).toString()
  const res = await apiRequest(`/api/rendimiento/ajustes/${query ? `?${query}` : ''}`)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || 'Error al cargar ajustes de rendimiento')
  return data
}

export async function reabrirRendimientoDiario(body) {
  const res = await apiRequest('/api/rendimiento/diario/reabrir/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || 'Error al reabrir dia')
  return data
}

export async function cerrarRendimientoDiario(body) {
  const res = await apiRequest('/api/rendimiento/diario/cerrar/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || 'Error al cerrar dia')
  return data
}
