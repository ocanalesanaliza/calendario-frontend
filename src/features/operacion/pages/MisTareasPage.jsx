import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { getMisTareas, registrarTarea, registrarTareasLote } from '../services/operacionService'
import { getTrabajosCampo, aceptarTrabajoCampo, rechazarTrabajoCampo } from '../../trabajosCampo/services/trabajosCampoService'
import { useAuth } from '../../auth/context/AuthContext'
import { DepositDemoModal } from '../components/DepositDemoModal'
import { getDepositCompliance, openOverdueDepositReport } from '../services/depositService'
import { sameIdentity } from '../components/depositDraftStorage'
import { RevisionGuardiaModal } from '../components/RevisionGuardiaModal'
import { EstadoCarga, Icono, PageHeader } from '../../tuvet/components/TuvetUi'
import '../../tuvet/tuvet.css'
import './MisTareasPage.css'
import './MisTareasV2Page.css'

const ESTADO_BADGE = {
  disponible:    'badge-green',
  registrada:    'badge-blue',
  cerrada:       'badge-red',
  programada:    'badge-yellow',
  bloqueada:     'badge-tipo',
  no_disponible: 'badge-tipo',
}

function esRevisionGuardia(tarea) {
  return tarea.tarea?.es_revision_guardia === true
}

function esInventarioSucursal(tarea) {
  return tarea.tarea?.modo_cumplimiento === 'inventory_branch'
}

function getStartTime(tarea) {
  const hora = typeof tarea.hora === 'string' ? tarea.hora.trim() : ''
  const match = hora.match(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  return match ? hora.slice(0, 5) : null
}

function groupTasksByStartTime(tareas) {
  const groups = new Map()
  const unscheduledTasks = []

  tareas.forEach((tarea) => {
    const startTime = getStartTime(tarea)
    if (!startTime) {
      unscheduledTasks.push(tarea)
      return
    }

    const group = groups.get(startTime) ?? []
    group.push(tarea)
    groups.set(startTime, group)
  })

  const scheduledGroups = [...groups.entries()]
    .sort(([firstTime], [secondTime]) => firstTime.localeCompare(secondTime))
    .map(([startTime, tasks]) => ({ startTime, tasks }))

  return unscheduledTasks.length > 0
    ? [...scheduledGroups, { startTime: null, tasks: unscheduledTasks }]
    : scheduledGroups
}

function getTimeInMinutes(value) {
  const match = typeof value === 'string' && value.trim().match(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  if (!match) return null

  const [hours, minutes] = value.trim().split(':').map(Number)
  return (hours * 60) + minutes
}

function getTaskPriority(tarea, meta) {
  if (tarea.estado_ui === 'no_disponible' || tarea.estado_ui === 'bloqueada') return 'neutral'
  if (tarea.estado_ui === 'registrada' || tarea.estado_ui === 'cerrada') return null
  if (!meta || meta.fecha_consultada !== meta.fecha_servidor) return null

  const serverTime = getTimeInMinutes(meta.hora_servidor)
  const deadline = getTimeInMinutes(tarea.hora_fin_registro)
  if (serverTime === null || deadline === null) return null

  const minutesRemaining = deadline - serverTime
  if (minutesRemaining < 0) return 'expired'
  if (minutesRemaining < 30) return { type: 'urgent', minutesRemaining }
  return null
}

function isValidCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function flattenErrorDetail(value) {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(flattenErrorDetail).filter(Boolean).join(' ')
  if (value && typeof value === 'object') return Object.values(value).map(flattenErrorDetail).filter(Boolean).join(' ')
  return ''
}

function formatSpanishDate(value) {
  if (!isValidCalendarDate(value)) return value || 'Fecha no disponible'
  return new Intl.DateTimeFormat('es-HN', { dateStyle: 'full' }).format(new Date(`${value}T12:00:00`))
}

export default function MisTareasPage({ className = 'mis-tareas-page', groupByStartTime = false, selectionUxVariant = false, scanabilityVariant = false, availableFilterVariant = false, priorityVariant = false }) {
  const [data, setData]         = useState(null)
  const [loading, setLoading]   = useState(true)
  const [jornada, setJornada]   = useState('manana')
  const [registrando, setRegistrando] = useState(null)
  const [notas, setNotas]       = useState('')
  const [savingId, setSavingId] = useState(null)
  const [regError, setRegError] = useState('')
  const [trabajosCampo, setTrabajosCampo] = useState([])
  const [campoAction, setCampoAction]     = useState(null)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [registrandoLote, setRegistrandoLote] = useState(false)
  const [loteError, setLoteError] = useState('')
  const [batchOutcome, setBatchOutcome] = useState(null)
  const [depositTask, setDepositTask] = useState(null)
  const [overdueDeposit, setOverdueDeposit] = useState(null)
  const [overdueObligations, setOverdueObligations] = useState([])
  const [overdueVerification, setOverdueVerification] = useState('loading')
  const [overdueOpen, setOverdueOpen] = useState(false)
  const [overdueDepositError, setOverdueDepositError] = useState(null)
  const [openingOverdueObligationId, setOpeningOverdueObligationId] = useState(null)
  const [revisionGuardiaTask, setRevisionGuardiaTask] = useState(null)
  const [availableFilterActive, setAvailableFilterActive] = useState(false)
  const isMountedRef = useRef(true)
  const perfilRef = useRef(null)
  const fechaRef = useRef('')
  const viewVersion = useRef(0)
  const tareasRequestVersion = useRef(0)
  const trabajosCampoRequestVersion = useRef(0)
  const overdueRequestVersion = useRef(0)

  const { perfil, revokeMyTasksAccess } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const queryFecha = new URLSearchParams(location.search).get('fecha') ?? ''
  const fecha = isValidCalendarDate(queryFecha) ? queryFecha : ''

  const busy = savingId !== null || registrandoLote
  const esGerenteArea = perfil?.type === 'gerente_area'
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      tareasRequestVersion.current += 1
      trabajosCampoRequestVersion.current += 1
      overdueRequestVersion.current += 1
    }
  }, [])

  useEffect(() => {
    perfilRef.current = perfil
    fechaRef.current = fecha
  }, [fecha, perfil])

  const refreshOverdueDeposits = useCallback(async () => {
    const version = ++overdueRequestVersion.current
    const current = () => isMountedRef.current && version === overdueRequestVersion.current
    setOverdueVerification('loading')
    try {
      const response = await getDepositCompliance()
      if (!perfil?.type) throw new Error('Profile unavailable')
      if (!Array.isArray(response?.branches)) throw new Error('Invalid compliance response')
      let partial = false
      const obligations = response.branches.flatMap((branch) => {
        if (!Array.isArray(branch.obligations)) throw new Error('Invalid obligations')
        return branch.obligations.filter((obligation) => obligation.is_submitted !== true).filter((obligation) => {
          if (perfil?.type !== 'gerente_sucursal') return true
          if (typeof obligation.show_in_gs_overdue_alert !== 'boolean') {
            partial = true
            return false
          }
          return obligation.show_in_gs_overdue_alert
        }).map((obligation) => ({
          obligationId: obligation.id,
          branchName: branch.name ?? 'Sucursal asignada',
          executionDate: obligation.execution_date ?? '',
        }))
      })
      if (current()) {
        setOverdueObligations(obligations)
        setOverdueDeposit((open) => open && !obligations.some((item) => sameIdentity(item.obligationId, open.obligationId)) ? null : open)
        setOverdueDepositError((error) => error && !obligations.some((item) => sameIdentity(item.obligationId, error.item.obligationId)) ? null : error)
        setOverdueVerification(partial ? 'partial' : 'ready')
      }
    } catch {
      if (current()) {
        setOverdueObligations([])
        setOverdueDeposit(null)
        setOverdueDepositError(null)
        setOverdueVerification('error')
      }
    }
  }, [perfil])

  useEffect(() => {
    void refreshOverdueDeposits()
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshOverdueDeposits() }
    const onFocus = () => { void refreshOverdueDeposits() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    return () => {
      overdueRequestVersion.current += 1
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshOverdueDeposits])

  async function openOverdueRegularization(item) {
    const version = overdueRequestVersion.current
    setOpeningOverdueObligationId(item.obligationId)
    setOverdueDepositError(null)
    try {
      const bridge = await openOverdueDepositReport(item.obligationId)
      if (isMountedRef.current && version === overdueRequestVersion.current) setOverdueDeposit({ ...item, ...bridge })
    } catch (error) {
      if (isMountedRef.current && version === overdueRequestVersion.current) {
        setOverdueDepositError({ item, message: error?.message || 'No fue posible preparar el reporte vencido.' })
      }
    } finally {
      setOpeningOverdueObligationId(null)
    }
  }

  function handleForbidden(error) {
    if (error?.status !== 403) return false
    revokeMyTasksAccess()
    navigate('/', { replace: true })
    return true
  }

  async function loadTareas() {
    const requestVersion = ++tareasRequestVersion.current
    const requestPerfil = perfil
    const isCurrentRequest = () => (
      isMountedRef.current
      && requestVersion === tareasRequestVersion.current
      && perfilRef.current === requestPerfil
    )
    setLoading(true)
    try {
      const params = fecha ? { fecha } : {}
      const res = await getMisTareas(params)
      if (!isCurrentRequest()) return
      setData(res)
      if (availableFilterVariant && availableFilterActive) {
        const activeJornada = !fecha && res.meta?.jornada_servidor
          ? res.meta.jornada_servidor
          : jornada
        clearHiddenSelections(res.results?.filter((t) => t.jornada === activeJornada) ?? [])
      }
      if (!fecha && res.meta?.jornada_servidor) {
        setJornada(res.meta.jornada_servidor)
      }
    } catch (error) {
      if (isCurrentRequest()) handleForbidden(error)
    } finally {
      if (isCurrentRequest()) setLoading(false)
    }
  }

  function getActionContext() {
    const actionFecha = fecha
    const actionPerfil = perfil
    const actionViewVersion = viewVersion.current
    return () => (
      isMountedRef.current
      && fechaRef.current === actionFecha
      && perfilRef.current === actionPerfil
      && viewVersion.current === actionViewVersion
    )
  }

  async function loadTrabajosCampo() {
    const requestVersion = ++trabajosCampoRequestVersion.current
    const requestPerfil = perfil
    const isCurrentRequest = () => (
      isMountedRef.current
      && requestVersion === trabajosCampoRequestVersion.current
      && perfilRef.current === requestPerfil
    )
    try {
      const params = { estado: 'pendiente' }
      if (fecha) params.fecha = fecha
      const res = await getTrabajosCampo(params)
      if (!isCurrentRequest()) return
      setTrabajosCampo(res.results ?? [])
    } catch (error) {
      if (isCurrentRequest() && !handleForbidden(error)) setTrabajosCampo([])
    }
  }

  // Se recarga solo al cambiar la fecha o el perfil; las cargas usan contadores de versión para
  // descartar respuestas viejas, así que no deben ser dependencias (se recrean en cada render).
  useEffect(() => {
    let cancelled = false
    viewVersion.current += 1
    tareasRequestVersion.current += 1
    trabajosCampoRequestVersion.current += 1
    queueMicrotask(() => {
      if (cancelled) return
      loadTareas()
      loadTrabajosCampo()
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fecha, perfil])

  async function handleAceptarCampo(id) {
    const isCurrentAction = getActionContext()
    setCampoAction(id)
    try {
      await aceptarTrabajoCampo(id)
      if (!isCurrentAction()) return
      await Promise.all([loadTareas(), loadTrabajosCampo()])
    } catch (err) {
      if (isCurrentAction() && !handleForbidden(err)) alert(err.message)
    } finally {
      if (isCurrentAction()) setCampoAction(null)
    }
  }

  function handleCardClick(event, tarea){
    if (esRevisionGuardia(tarea)) {
      if (tarea.disponible_para_registro && !busy) setRevisionGuardiaTask(tarea)
      return
    }
    if (tarea.tarea?.modo_cumplimiento === 'deposit') {
      if (tarea.disponible_para_registro && !busy) setDepositTask(tarea)
      return
    }
    if (esInventarioSucursal(tarea)) {
      const effectiveDate = fecha || data?.meta?.fecha_consultada
      if (tarea.disponible_para_registro && !busy && isValidCalendarDate(effectiveDate)) {
        navigate({ pathname: `/mis-tareas/inventario/${tarea.id_sucursal_tarea}`, search: `?fecha=${effectiveDate}` })
      }
      return
    }
    if (!tarea.disponible_para_registro || busy) return

    const clickedInteractiveElement = event.target.closest(
      'button, a, input, select, textarea, label, [role="button"], [role="link"], [contenteditable="true"]'
    )

    if (clickedInteractiveElement) return

    toggleSeleccion(tarea.id_sucursal_tarea)
  }

  async function handleRechazarCampo(id) {
    const isCurrentAction = getActionContext()
    setCampoAction(id)
    try {
      await rechazarTrabajoCampo(id)
      if (!isCurrentAction()) return
      await loadTrabajosCampo()
    } catch (err) {
      if (isCurrentAction() && !handleForbidden(err)) alert(err.message)
    } finally {
      if (isCurrentAction()) setCampoAction(null)
    }
  }

  async function handleRegistrar(tarea) {
    if (!tarea) return
    if (esInventarioSucursal(tarea)) {
      setSeleccionadas([])
      setRegistrando(null)
      const effectiveDate = fecha || data?.meta?.fecha_consultada
      if (isValidCalendarDate(effectiveDate)) {
        navigate({ pathname: `/mis-tareas/inventario/${tarea.id_sucursal_tarea}`, search: `?fecha=${effectiveDate}` })
      }
      return
    }
    const isCurrentAction = getActionContext()
    setSavingId(tarea.id_sucursal_tarea)
    setRegError('')
    try {
      await registrarTarea({
        id_tarea: tarea.tarea?.id_tarea,
        fecha:    data.meta?.fecha_consultada,
        notas:    notas || undefined,
      })
      if (!isCurrentAction()) return
      setRegistrando(null)
      setNotas('')
      setSeleccionadas([])
      await loadTareas()
    } catch (err) {
      if (isCurrentAction()) {
        if (handleForbidden(err)) return
        setRegError(err.message)
      }
    } finally {
      if (isCurrentAction()) setSavingId(null)
    }
  }

  /* function cancelarRegistro() {
    setRegistrando(null)
    setNotas('')
    setRegError('')
    setSeleccionadas([])
    setLoteError('')
  } */

  function cancelarRegistroIndividual() {
    setRegistrando(null)
    setNotas('')
    setRegError('')
  }

  function reiniciarVista() {
    cancelarRegistroIndividual()
    setSeleccionadas([])
    setLoteError('')
  }

  function startRegistration(tarea) {
    if (!tarea) return
    if (esRevisionGuardia(tarea)) {
      if (tarea.disponible_para_registro && !busy) setRevisionGuardiaTask(tarea)
      return
    }
    if (tarea.tarea?.modo_cumplimiento === 'deposit') {
      setSeleccionadas([])
      setDepositTask(tarea)
      return
    }
    if (esInventarioSucursal(tarea)) {
      setSeleccionadas([])
      const effectiveDate = fecha || data?.meta?.fecha_consultada
      if (isValidCalendarDate(effectiveDate)) {
        navigate({ pathname: `/mis-tareas/inventario/${tarea.id_sucursal_tarea}`, search: `?fecha=${effectiveDate}` })
      }
      return
    }
    setRegistrando(tarea.id_sucursal_tarea)
    setRegError('')
  }

  function toggleSeleccion(id) {
    setSeleccionadas((prev) =>
      prev.includes(id) ? prev.filter((sid) => sid !== id) : [...prev, id]
    )
  }

  async function handleRegistrarSeleccionadas() {
    const isCurrentAction = getActionContext()
    const tareas = tareasFiltradas.filter((t) => seleccionadas.includes(t.id_sucursal_tarea))
    if (tareas.some(esInventarioSucursal)) {
      setSeleccionadas((current) => current.filter((id) => !tareas.some((tarea) => tarea.id_sucursal_tarea === id && esInventarioSucursal(tarea))))
      setLoteError('Los inventarios se registran individualmente desde su flujo estructurado.')
      return
    }
    if (tareas.some((tarea) => tarea.tarea?.modo_cumplimiento === 'deposit')) {
      setLoteError('Los depósitos se registran individualmente desde su flujo estructurado.')
      return
    }
    setRegistrandoLote(true)
    setLoteError('')
    setBatchOutcome(null)
    let accessRevoked = false
    try {
      const res = await registrarTareasLote({
        fecha:     data.meta?.fecha_consultada,
        id_tareas: tareas.map((t) => t.tarea?.id_tarea),
      })
      if (!isCurrentAction()) return
      if (res.errores?.length > 0) {
        const nombrePorId = new Map(
          tareas.map((t) => [t.tarea?.id_tarea, t.tarea?.nombre || `Tarea #${t.id_sucursal_tarea}`])
        )
        setBatchOutcome({
          registeredCount: Array.isArray(res.registros) ? res.registros.length : 0,
          failures: res.errores.map((error) => ({
            taskName: nombrePorId.get(error.id_tarea) || `Tarea ${error.id_tarea}`,
            reason: flattenErrorDetail(error.detail),
          })),
        })
      }
    } catch (err) {
      if (isCurrentAction()) {
        accessRevoked = handleForbidden(err)
        if (!accessRevoked) setLoteError(err.message)
      }
    }
    // Cierre común. Antes vivía en un `finally` con `return`, que ocultaba cualquier error inesperado.
    if (!isCurrentAction()) return
    setSeleccionadas([])
    if (!accessRevoked) {
      await loadTareas()
      if (!isCurrentAction()) return
    }
    setRegistrandoLote(false)
  }

  const tareasDeJornada = useMemo(
    () => data?.results?.filter((t) => t.jornada === jornada) ?? [],
    [data, jornada],
  )
  const tareasFiltradas = availableFilterVariant && availableFilterActive
    ? tareasDeJornada.filter((t) => t.disponible_para_registro)
    : tareasDeJornada
  const resumen = data?.resumen
  const selectedTasks = tareasFiltradas.filter((tarea) => seleccionadas.includes(tarea.id_sucursal_tarea))
  const mixedSelectionHasDeposit = selectedTasks.length > 1 && selectedTasks.some((tarea) => tarea.tarea?.modo_cumplimiento === 'deposit')

  function clearHiddenSelections(tasks) {
    const visibleTaskIds = new Set(
      tasks
        .filter((t) => t.disponible_para_registro && !esInventarioSucursal(t))
        .map((t) => t.id_sucursal_tarea),
    )
    setSeleccionadas((prev) => {
      const visibleSelections = prev.filter((id) => visibleTaskIds.has(id))
      return visibleSelections.length === prev.length ? prev : visibleSelections
    })
  }

  function handleAvailableFilterClick() {
    clearHiddenSelections(tareasDeJornada)
    setAvailableFilterActive(true)
  }

  function renderTaskCard(t) {
    const isRevisionGuardiaTask = esRevisionGuardia(t)
    const isDepositTask = t.tarea?.modo_cumplimiento === 'deposit'
    const isInventoryBranchTask = esInventarioSucursal(t)
    const isDirectOpenTask = isRevisionGuardiaTask || isDepositTask || isInventoryBranchTask
    const isSelectable = t.disponible_para_registro && !busy
    const isSelected = seleccionadas.includes(t.id_sucursal_tarea)
    const taskName = t.tarea?.nombre || `Tarea #${t.id_sucursal_tarea}`
    const checkboxId = `mis-tareas-task-${t.id_sucursal_tarea}`
    const Card = selectionUxVariant && isSelectable
      ? (isDirectOpenTask ? 'button' : 'label')
      : 'div'
    const taskSchedule = <>{t.hora}{t.hora_fin_registro && ` - ${t.hora_fin_registro}`}</>
    const statusBadge = <span className={`badge ${ESTADO_BADGE[t.estado_ui] ?? 'badge-tipo'}`}>{t.estado_ui_label}</span>
    const priority = priorityVariant ? getTaskPriority(t, data?.meta) : null
    const priorityClass = typeof priority === 'string' ? priority : priority?.type

    return (
      <Card key={t.id_sucursal_tarea} className={['tarea-card',
              `estado-${t.estado_ui}`,
              isSelectable && 'tarea-card--selectable',
               isSelected && 'tarea-card--selected',
               isDirectOpenTask && 'tarea-card--direct-action',
               selectionUxVariant && isSelectable && 'tarea-card--selection-emphasis',
              selectionUxVariant && isSelected && 'tarea-card--selection-confirmed',
              scanabilityVariant && 'tarea-card--scanable',
              priorityVariant && priorityClass && `tarea-card--priority-${priorityClass}`,
              ].filter(Boolean).join(' ')}
        {...(selectionUxVariant && isSelectable
          ? (isRevisionGuardiaTask
              ? {
                  type: 'button',
                  onClick: () => setRevisionGuardiaTask(t),
                  'aria-label': `Abrir revisión de guardia: ${taskName}`,
                }
                : isDepositTask
                ? {
                    type: 'button',
                    onClick: () => setDepositTask(t),
                    'aria-label': `Abrir registro de depósito: ${taskName}`,
                  }
                : isInventoryBranchTask
                  ? {
                      type: 'button',
                      onClick: () => {
                        const effectiveDate = fecha || data?.meta?.fecha_consultada
                        if (isValidCalendarDate(effectiveDate)) {
                          navigate({ pathname: `/mis-tareas/inventario/${t.id_sucursal_tarea}`, search: `?fecha=${effectiveDate}` })
                        }
                      },
                      'aria-label': `Abrir registro de inventario: ${taskName}`,
                    }
                : { htmlFor: checkboxId })
          : { onClick: (event) => handleCardClick(event, t) })}
      >
        {scanabilityVariant ? (
          <div className="tarea-card-top tarea-card-top--scanable">
            {t.disponible_para_registro && !isDirectOpenTask && (
              <input
                id={checkboxId}
                type="checkbox"
                className="tarea-checkbox"
                aria-label={`Seleccionar ${taskName}`}
                checked={seleccionadas.includes(t.id_sucursal_tarea)}
                onChange={() => toggleSeleccion(t.id_sucursal_tarea)}
                onKeyDown={selectionUxVariant ? (event) => {
                  if (event.key === ' ') {
                    event.preventDefault()
                    toggleSeleccion(t.id_sucursal_tarea)
                  }
                } : undefined}
                disabled={busy}
              />
            )}
            <div className="tarea-card-info tarea-card-info--scanable">
              <p className="tarea-card-nombre tarea-card-title tarea-card-nombre--clamped" title={taskName}>{taskName}</p>
              <div className="tarea-card-metadata">
                <p className="tarea-card-hora">{taskSchedule}</p>
                {t.estado_ui !== 'disponible' && statusBadge}
                {priority === 'expired' && <span className="tarea-priority tarea-priority--expired" role="status">Registro vencido</span>}
                {priority?.type === 'urgent' && <span className="tarea-priority tarea-priority--urgent" role="status">Quedan {priority.minutesRemaining} min</span>}
              </div>
            </div>
          </div>
        ) : (
          <div className="tarea-card-top">
            {t.disponible_para_registro && !isDirectOpenTask && (
              <input
                id={checkboxId}
                type="checkbox"
                className="tarea-checkbox"
                aria-label={`Seleccionar ${taskName}`}
                checked={seleccionadas.includes(t.id_sucursal_tarea)}
                onChange={() => toggleSeleccion(t.id_sucursal_tarea)}
                onKeyDown={selectionUxVariant ? (event) => {
                  if (event.key === ' ') {
                    event.preventDefault()
                    toggleSeleccion(t.id_sucursal_tarea)
                  }
                } : undefined}
                disabled={busy}
              />
            )}
            <div className="tarea-card-info">
              <p className="tarea-card-nombre" title={taskName}>{taskName}</p>
              <div className="tarea-card-meta">
                <p className="tarea-card-hora">{taskSchedule}</p>
                {t.estado_ui !== 'disponible' && statusBadge}
              </div>
            </div>
          </div>
        )}

        {selectionUxVariant && isSelected && t.disponible_para_registro && !isDirectOpenTask && (
          <span className="tarea-selection-cue" aria-hidden="true">
            Seleccionada
          </span>
        )}

        {t.motivo_no_disponible && t.estado_ui !== 'registrada' && t.estado_ui !== 'programada' && t.estado_ui !== 'cerrada' ? (
          <p className="motivo-label">{t.motivo_no_disponible.replace(/_/g, ' ')}</p>
        ) : null}
      </Card>
    )
  }

  return (
    <div className={`tema-analiza tuvet-page ${className}${selectionUxVariant && seleccionadas.length > 0 ? ' mis-tareas-page--selection-active' : ''}`}>
      <PageHeader title="Mis tareas" description={data?.meta ? <>{formatSpanishDate(data.meta.fecha_consultada)} · {data.meta.hora_servidor}</> : 'Organizá y registrá las tareas de tu jornada.'}>
        <label className="fecha-control">
          <span>Fecha</span>
          <input
            type="date"
            className="fecha-picker"
            value={fecha || data?.meta?.fecha_consultada || ''}
            onChange={(e) => {
              const nextFecha = isValidCalendarDate(e.target.value) ? e.target.value : ''
              const nextSearch = new URLSearchParams(location.search)
              if (nextFecha) nextSearch.set('fecha', nextFecha)
              else nextSearch.delete('fecha')
              navigate({ pathname: location.pathname, search: nextSearch.toString() }, { replace: true })
              reiniciarVista()
            }}
            max={data?.meta?.fecha_servidor || undefined}
            disabled={busy}
          />
        </label>
      </PageHeader>

      {resumen && (
        <div className="stats-row">
          <StatCard label="Total"       value={resumen.total} />
          <StatCard
            label="Disponibles"
            value={resumen.disponibles}
            emphasis
            interactive={availableFilterVariant}
            active={availableFilterActive}
            onClick={handleAvailableFilterClick}
          />
          <StatCard label="Registradas" value={resumen.registradas} />
          <StatCard label="Cerradas"    value={resumen.cerradas} />
          {resumen.bloqueadas > 0 && (
            <StatCard label="Bloqueadas" value={resumen.bloqueadas} />
          )}
        </div>
      )}

      {trabajosCampo.length > 0 && (
        <div className="campo-solicitudes">
          {trabajosCampo.map((tc) => (
            <div key={tc.id_trabajo_campo} className="campo-solicitud-card">
              <div className="campo-solicitud-info">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16">
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                  <polyline points="9 22 9 12 15 12 15 22"/>
                </svg>
                <div>
                  <p className="campo-solicitud-titulo">
                    Solicitud de trabajo de campo
                    <span className="badge badge-yellow">Pendiente</span>
                  </p>
                  <p className="campo-solicitud-meta">
                    {tc.fecha} · {tc.jornada === 'manana' ? 'Mañana' : 'Tarde'}
                    {tc.motivo ? ` · ${tc.motivo}` : ''}
                  </p>
                </div>
              </div>
              {esGerenteArea && (
                <div className="campo-solicitud-actions">
                  <button
                    className="btn-rechazar"
                    disabled={campoAction === tc.id_trabajo_campo}
                    onClick={() => handleRechazarCampo(tc.id_trabajo_campo)}
                  >
                    Rechazar
                  </button>

                  <button
                    className="btn-mistareas-aceptar"
                    disabled={campoAction === tc.id_trabajo_campo}
                    onClick={() => handleAceptarCampo(tc.id_trabajo_campo)}
                  >
                    Aceptar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {overdueVerification === 'error' && <p role="alert">
        No se pudo verificar los depósitos vencidos{' '}
        <button type="button" onClick={() => void refreshOverdueDeposits()}>Reintentar</button>
      </p>}
      {overdueVerification === 'partial' && <p role="alert">
        Verificación parcial de depósitos vencidos: algunas obligaciones no pudieron verificarse.{' '}
        <button type="button" onClick={() => void refreshOverdueDeposits()}>Reintentar</button>
      </p>}
      {(overdueVerification === 'ready' || overdueVerification === 'partial') && overdueObligations.length > 0 && (
        <section className="overdue-deposit-obligations" aria-labelledby="overdue-deposit-title">
          <div>
            <h2 id="overdue-deposit-title">Depósitos vencidos</h2>
            <div className="overdue-deposit-summary">
              <p>
                <Icono nombre="alerta" className="overdue-deposit-icon" />
                {overdueObligations.length === 1
                  ? '1 depósito vencido pendiente de regularizar.'
                  : `${overdueObligations.length} depósitos vencidos pendientes de regularizar.`}
              </p>
              <button
                type="button"
                className="btn-secondary-sm"
                aria-expanded={overdueOpen}
                aria-controls="overdue-deposit-list"
                onClick={() => setOverdueOpen((open) => !open)}
              >
                {overdueOpen ? 'Ocultar detalle' : 'Ver detalle'}
              </button>
            </div>
            {overdueDepositError && <p className="reg-error" role="alert">
              {overdueDepositError.message}{' '}
              <button type="button" className="btn-secondary-sm" onClick={() => openOverdueRegularization(overdueDepositError.item)}>
                Reintentar
              </button>
            </p>}
          </div>
          {overdueOpen && (
            <div id="overdue-deposit-list" className="overdue-deposit-obligation-list">
              {overdueObligations.map((item) => <article className="overdue-deposit-obligation" key={item.obligationId}>
                <p>Depósito vencido de <strong>{item.branchName}</strong>{item.executionDate ? <> · {formatSpanishDate(item.executionDate)}</> : null}</p>
                <button type="button" className="btn-mistareas-aceptar" disabled={openingOverdueObligationId === item.obligationId} onClick={() => openOverdueRegularization(item)} aria-label={`Regularizar depósito vencido de ${item.branchName}`}>
                  {openingOverdueObligationId === item.obligationId ? 'Preparando reporte...' : 'Regularizar'}
                </button>
              </article>)}
            </div>
          )}
        </section>
      )}

      <div className="mis-tareas-jornada-row">
        <div className="jornada-tabs" role="group" aria-label="Jornada de tareas">
          <button
            className={`jornada-tab${jornada === 'manana' ? ' active' : ''}`}
            onClick={() => { setJornada('manana'); reiniciarVista() }}
            disabled={busy}
            aria-pressed={jornada === 'manana'}
          >
            Mañana
            {resumen?.manana && <span className="tab-count" aria-label={`${resumen.manana.total} tareas en la mañana`}>{resumen.manana.total}</span>}
          </button>
          <button
            className={`jornada-tab${jornada === 'tarde' ? ' active' : ''}`}
            onClick={() => { setJornada('tarde'); reiniciarVista() }}
            disabled={busy}
            aria-pressed={jornada === 'tarde'}
          >
            Tarde
            {resumen?.tarde && <span className="tab-count" aria-label={`${resumen.tarde.total} tareas en la tarde`}>{resumen.tarde.total}</span>}
          </button>
        </div>
        <nav className="mis-tareas-view-switcher" aria-label="Versión de Mis tareas">
          <Link
            className={location.pathname === '/mis-tareas' ? 'active' : undefined}
            to={{ pathname: '/mis-tareas', search: fecha ? `?fecha=${fecha}` : '' }}
            aria-current={location.pathname === '/mis-tareas' ? 'page' : undefined}
          >
            V1
          </Link>
          <Link
            className={location.pathname === '/mis-tareas-v2' ? 'active' : undefined}
            to={{ pathname: '/mis-tareas-v2', search: fecha ? `?fecha=${fecha}` : '' }}
            aria-current={location.pathname === '/mis-tareas-v2' ? 'page' : undefined}
          >
            V2
          </Link>
        </nav>
      </div>

      {availableFilterVariant && availableFilterActive && (
        <div className="mis-tareas-available-filter" role="status" aria-live="polite">
          <span>Filtro activo: solo tareas disponibles de esta jornada.</span>
          <button type="button" className="btn-secondary-sm" onClick={() => setAvailableFilterActive(false)} disabled={busy}>
            Limpiar filtro
          </button>
        </div>
      )}

      {seleccionadas.length > 0 && (
        <div className={`seleccion-bar${selectionUxVariant ? ' seleccion-bar--v2-active seleccion-bar--v2-fixed' : ''}`}>
          <span>{seleccionadas.length} tarea{seleccionadas.length > 1 ? 's' : ''} seleccionada{seleccionadas.length > 1 ? 's' : ''}</span>
          {seleccionadas.length === 1 && registrando === seleccionadas[0] ? (
            <div className="registrar-panel">
              <input
                type="text"
                className="notas-input"
                placeholder="Notas (opcional)"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                autoFocus
              />
              {regError && <p className="reg-error">{regError}</p>}
              <div className="registrar-actions">
                <button className="btn-secondary-sm" onClick={cancelarRegistroIndividual} disabled={busy}>
                  Cancelar
                </button>
                <button
                  className="btn-primary-sm"
                  onClick={() => handleRegistrar(tareasFiltradas.find((t) => t.id_sucursal_tarea === seleccionadas[0]))}
                  disabled={busy}
                >
                  {savingId === seleccionadas[0] ? 'Registrando...' : 'Confirmar'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {loteError && <p className="reg-error">{loteError}</p>}
              {mixedSelectionHasDeposit && <p className="reg-error" role="status">Los depósitos se registran individualmente desde su flujo estructurado.</p>}
              <div className="seleccion-actions">
                <button className="btn-secondary-sm" onClick={() => setSeleccionadas([])} disabled={busy}>
                  Cancelar selección
                </button>
                <button
                  className="btn-primary-sm"
                  onClick={() => {
                    if (seleccionadas.length === 1) {
                      startRegistration(tareasFiltradas.find((t) => t.id_sucursal_tarea === seleccionadas[0]))
                    } else {
                      handleRegistrarSeleccionadas()
                    }
                  }}
                  disabled={busy || mixedSelectionHasDeposit}
                >
                  {registrandoLote ? 'Registrando...' : `Registrar ${seleccionadas.length} ${seleccionadas.length === 1 ? 'tarea' : 'tareas'}`}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {batchOutcome && (
        <section className="tuvet-aviso" role="status" aria-live="polite" aria-labelledby="batch-outcome-title">
          <h2 id="batch-outcome-title">Resultado del registro por lote</h2>
          <p>{batchOutcome.registeredCount} tarea{batchOutcome.registeredCount === 1 ? '' : 's'} registrada{batchOutcome.registeredCount === 1 ? '' : 's'} y {batchOutcome.failures.length} tarea{batchOutcome.failures.length === 1 ? '' : 's'} no registrada{batchOutcome.failures.length === 1 ? '' : 's'}.</p>
          <ul>
            {batchOutcome.failures.map(({ taskName, reason }, index) => (
              <li key={`${taskName}-${index}`}><strong>{taskName}:</strong>{reason ? ` ${reason}` : ''}</li>
            ))}
          </ul>
        </section>
      )}

      <EstadoCarga loading={loading} empty={!loading && tareasFiltradas.length === 0} emptyText="Sin tareas para esta jornada.">
      {groupByStartTime ? (
        <div className="mis-tareas-time-groups">
          {groupTasksByStartTime(tareasFiltradas).map(({ startTime, tasks }) => {
            const heading = startTime ?? 'Horario no disponible'
            const headingId = `mis-tareas-time-group-${startTime ?? 'unscheduled'}`
            return (
              <section key={startTime ?? 'unscheduled'} className="mis-tareas-time-group" aria-labelledby={headingId}>
                <h2 id={headingId} className="mis-tareas-time-group-heading">{heading}</h2>
                <div className="tareas-cards">
                  {tasks.map(renderTaskCard)}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="tareas-cards">
          {tareasFiltradas.map(renderTaskCard)}
        </div>
      )}
      </EstadoCarga>
      {depositTask && <DepositDemoModal tarea={depositTask} fecha={data?.meta?.fecha_consultada} sucursal={perfil?.sucursal?.nombre || 'Sucursal asignada'} onClose={() => setDepositTask(null)} />}
       {overdueDeposit && <DepositDemoModal tarea={{ tarea: { nombre: `Depósito vencido de ${overdueDeposit.branchName}` } }} fecha={data?.meta?.fecha_consultada} overdue={{ obligationId: overdueDeposit.obligationId, report: overdueDeposit.report, access: overdueDeposit.access }} onClose={() => setOverdueDeposit(null)} onSubmitted={() => { void refreshOverdueDeposits() }} />}
      {revisionGuardiaTask && (
        <RevisionGuardiaModal
          tarea={revisionGuardiaTask}
          fecha={data?.meta?.fecha_consultada}
          onClose={() => setRevisionGuardiaTask(null)}
          onSaved={async () => {
            const isCurrentAction = getActionContext()
            await loadTareas()
            if (isCurrentAction()) setRevisionGuardiaTask(null)
          }}
        />
      )}
    </div>
  )
}

function StatCard({ label, value, emphasis = false, interactive = false, active = false, onClick }) {
  const className = ['stat-card', emphasis && 'stat-card--emphasis', interactive && 'stat-card--interactive', active && 'stat-card--active'].filter(Boolean).join(' ')
  const content = <>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </>

  return interactive ? (
    <button type="button" className={className} onClick={onClick} aria-pressed={active}>
      {content}
    </button>
  ) : <div className={className}>{content}</div>
}
