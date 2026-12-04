import { apiRequest } from '../../../services/apiClient'

export function normalizarEstadoPreparacion(estadoPreparacion) {
  if (estadoPreparacion && typeof estadoPreparacion === 'object') {
    return { ...estadoPreparacion, estado: estadoPreparacion.estado ?? 'snapshot_existente' }
  }
  return { estado: 'snapshot_existente' }
}

export async function getDashboardOperativo(params = {}) {
  const query = new URLSearchParams(params).toString()
  const res = await apiRequest(`/api/dashboard-operativo/usuarios/${query ? `?${query}` : ''}`)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || 'Error al cargar dashboard operativo')
  return {
    ...data,
    results: (data.results ?? []).map((usuario) => ({
      ...usuario,
      estado_preparacion: normalizarEstadoPreparacion(usuario.estado_preparacion),
    })),
  }
}
