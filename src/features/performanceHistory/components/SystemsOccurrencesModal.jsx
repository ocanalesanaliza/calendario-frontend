import { useEffect, useRef, useState } from 'react'
import { getOrganizationContext } from '../../../services/organizationContext'
import { Aviso, EstadoCarga, Modal } from '../../tuvet/components/TuvetUi'
import { getSystemsOccurrenceDetail, getSystemsOccurrences } from '../services/systemsEvidenceService'
import '../../goPerformanceHistory/pages/GOAreaPerformanceHistoryPage.css'

const ROUTES = {
  inventory_area: ['/evidencia-systems/inventario', 'Ver inventario de área'],
  manual_inventory_area: ['/evidencia-systems/inventario', 'Ver inventario de área'],
  deposit_review: ['/evidencia-systems/depositos', 'Ver revisión de depósitos'],
}
const STATUS = { pending: 'Pendiente', pendiente: 'Pendiente', completed: 'Completada', completada: 'Completada', approved: 'Completada', overdue: 'Vencida', vencida: 'Vencida', justified: 'Justificada', justificada: 'Justificada', deferred: 'Diferida', diferida: 'Diferida', cancelled: 'Cancelada', rescheduled: 'Reprogramada' }
const contextKey = (context) => context ? `${context.company_id}:${context.country_id}` : ''
const currentKey = () => contextKey(getOrganizationContext())
const show = (value) => value === null || value === undefined || value === '' ? '—' : String(value)

function actionFor(action) {
  const route = Object.hasOwn(ROUTES, action?.type) ? ROUTES[action.type] : null
  const reference = typeof action?.reference === 'string' ? action.reference.trim() : ''
  if (!route || !reference || /^(?:[a-z][a-z\d+.-]*:|[/\\]{1,2})/i.test(reference)) return null
  return { path: route[0], label: route[1], reference }
}

function EvidenceButton({ action, scope, organization, valid }) {
  const safe = actionFor(action)
  if (!safe) return null
  function open() {
    if (!valid()) return
    const params = new URLSearchParams({ area_id: String(scope.areaId), responsibility_id: String(scope.responsibilityId), month: scope.month, company_id: String(organization.company_id), country_id: String(organization.country_id) })
    const tab = window.open('', '_blank')
    if (tab) {
      tab.opener = null
      tab.location.href = `${safe.path}/${encodeURIComponent(safe.reference)}?${params}`
    }
  }
  return <button type="button" className="tuvet-btn tuvet-btn-secondary go-evidence-action" onClick={open}>{safe.label}</button>
}

export default function SystemsOccurrencesModal({ row, onClose }) {
  const [organization] = useState(getOrganizationContext)
  const [scope] = useState(() => ({ areaId: row.area.id, responsibilityId: row.responsibility.id, month: row.period }))
  const [items, setItems] = useState([])
  const [manual, setManual] = useState([])
  const [cursor, setCursor] = useState(null)
  const [tab, setTab] = useState('scheduled')
  const [expanded, setExpanded] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [moreError, setMoreError] = useState('')
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const listSequence = useRef(0)
  const detailSequence = useRef(0)
  const mounted = useRef(true)
  const key = contextKey(organization)

  function valid() {
    if (key && currentKey() === key) return true
    listSequence.current += 1
    detailSequence.current += 1
    setItems([]); setManual([]); setDetail(null); setCursor(null)
    setLoading(false); setLoadingMore(false); setDetailLoading(false)
    setError('El contexto de empresa o país cambió o no está disponible. Cierra esta consulta y selecciona el contexto correspondiente.')
    return false
  }

  async function load(nextCursor) {
    if (!valid()) return
    const id = ++listSequence.current
    const append = Boolean(nextCursor)
    if (append) { setLoadingMore(true); setMoreError('') } else { setLoading(true); setError('') }
    try {
      const data = await getSystemsOccurrences({ ...scope, ...(append ? { cursor: nextCursor } : {}), limit: 25 })
      if (!mounted.current || id !== listSequence.current || !valid()) return
      const incoming = Array.isArray(data?.results) ? data.results : []
      setItems((previous) => {
        const all = append ? [...previous, ...incoming] : incoming
        const seen = new Set()
        return all.filter((item) => {
          const itemId = item?.id == null ? '' : String(item.id)
          if (!itemId || seen.has(itemId)) return false
          seen.add(itemId)
          return true
        })
      })
      if (!append) setManual(Array.isArray(data?.manual_results) ? data.manual_results : [])
      setCursor(data?.next_cursor ?? null)
    } catch (requestError) {
      if (!mounted.current || id !== listSequence.current || !valid()) return
      const message = requestError?.status === 403 ? 'No tienes autorización para consultar estas tareas.' : 'No fue posible cargar las tareas registradas.'
      if (append) setMoreError(message)
      else setError(message)
    } finally {
      if (mounted.current && id === listSequence.current) { setLoading(false); setLoadingMore(false) }
    }
  }

  useEffect(() => {
    mounted.current = true
    const timer = window.setTimeout(() => { void load() }, 0)
    function checkContext() { if (currentKey() !== key) valid() }
    window.addEventListener('focus', checkContext)
    window.addEventListener('storage', checkContext)
    document.addEventListener('visibilitychange', checkContext)
    return () => {
      mounted.current = false
      listSequence.current += 1
      detailSequence.current += 1
      window.clearTimeout(timer)
      window.removeEventListener('focus', checkContext)
      window.removeEventListener('storage', checkContext)
      document.removeEventListener('visibilitychange', checkContext)
    }
    // The scope and organization are captured once for this row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openDetail(item) {
    if (!valid() || !items.some((entry) => String(entry.id) === String(item.id))) return
    const id = ++detailSequence.current
    setDetailLoading(true); setDetailError('')
    try {
      const data = await getSystemsOccurrenceDetail(scope, item.id)
      if (!mounted.current || id !== detailSequence.current || !valid()) return
      setDetail({ ...data, evidence_actions: Array.isArray(item.structured_evidence) ? item.structured_evidence : [] })
    } catch (requestError) {
      if (!mounted.current || id !== detailSequence.current || !valid()) return
      setDetailError(requestError?.status === 403 ? 'No tienes autorización para consultar este detalle.' : 'No fue posible cargar el detalle de la ocurrencia.')
    } finally {
      if (mounted.current && id === detailSequence.current) setDetailLoading(false)
    }
  }

  return <Modal title="Tareas y evidencia" subtitle="Consulta de solo lectura para la fila seleccionada." icon="archivo" wide onClose={onClose} footer={<button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={onClose}>Cerrar</button>}>
    <div className="go-area-performance-history">

    {detail ? <div className="go-evidence-detail">
      <button type="button" className="tuvet-btn tuvet-btn-link" onClick={() => setDetail(null)}>Volver a la lista</button>
      <h3>{detail.task?.title ?? 'Tarea sin título disponible'}</h3>
      <p>Estado actual: <strong>{STATUS[detail.latest_revision?.status] ?? 'Estado no disponible'}</strong></p>
      <dl className="go-evidence-detail-metadata"><div><dt>Fecha de origen</dt><dd>{show(detail.origin_date_local)}</dd></div><div><dt>Mes de atribución</dt><dd>{show(detail.attribution_month)}</dd></div><div><dt>Peso congelado</dt><dd>{show(detail.frozen_weight)}</dd></div></dl>
      {detail.evidence_actions.map((action, index) => <EvidenceButton key={index} action={action} scope={scope} organization={organization} valid={valid} />)}
    </div> : <EstadoCarga loading={loading || detailLoading} error={error || detailError} onRetry={() => { if (detailError) setDetailError(''); else void load() }} empty={!loading && !error && !detailError && !items.length && !manual.length && !cursor} emptyText="No hay tareas registradas disponibles para esta fila.">
      <div className="go-evidence-tabs" role="tablist" aria-label="Tipo de evidencia">
        <button type="button" role="tab" aria-selected={tab === 'scheduled'} onClick={() => setTab('scheduled')}>Tareas programadas <span>{items.length}</span></button>
        {manual.length > 0 && <button type="button" role="tab" aria-selected={tab === 'manual'} onClick={() => setTab('manual')}>Tareas registradas de forma manual <span>{manual.length}</span></button>}
      </div>
      {tab === 'scheduled' ? <ul className="go-evidence-list">{items.map((item) => <li key={item.id}><button type="button" className="tuvet-btn tuvet-btn-secondary go-evidence-record" onClick={() => void openDetail(item)}><span className="go-evidence-record-title">{item.task?.title ?? 'Ocurrencia autorizada'}</span><span className="go-evidence-record-meta">Fecha de origen: {show(item.origin_date_local)} · {STATUS[item.latest_status] ?? 'Estado no disponible'}</span></button></li>)}</ul> : <ul className="go-evidence-list">{manual.map((item, index) => {
        const id = `${item.provenance}-${item.id ?? index}`
        const adHoc = item.provenance === 'ad_hoc'
        const title = adHoc ? item.name : item.task?.title
        return <li key={id} className="go-evidence-record go-evidence-record--manual"><span className="go-evidence-record-title">{title ?? 'Entrada manual'}</span><span>Fecha: {show(item.origin_date_local)} · {STATUS[item.latest_status] ?? 'Estado no disponible'}</span>
          {item.provenance === 'manual_catalog' && item.latest_status === 'completed' && (Array.isArray(item.structured_evidence) ? item.structured_evidence : []).filter((action) => action?.type === 'manual_inventory_area').map((action, actionIndex) => <EvidenceButton key={actionIndex} action={action} scope={scope} organization={organization} valid={valid} />)}
          <button type="button" className="tuvet-btn tuvet-btn-link" aria-expanded={expanded === id} onClick={() => setExpanded(expanded === id ? null : id)}>Ver información de {title ?? 'entrada manual'}</button>
          {expanded === id && <dl className="go-evidence-manual-details">{!adHoc && <><div><dt>Clasificación</dt><dd>{({ qualitative: 'Cualitativa', quantitative: 'Cuantitativa' })[item.classification] ?? show(item.classification)}</dd></div><div><dt>Peso congelado</dt><dd>{show(item.frozen_weight)}</dd></div>{item.planning_note && <div><dt>Nota de planificación</dt><dd>{item.planning_note}</dd></div>}</>}{adHoc && item.description && <div><dt>Descripción</dt><dd>{item.description}</dd></div>}<div><dt>Creada el</dt><dd>{show(item.created_at)}</dd></div>{item.cancelled_at && <div><dt>Cancelada el</dt><dd>{item.cancelled_at}</dd></div>}</dl>}
        </li>
      })}</ul>}
      {cursor && <div className="go-evidence-pagination">{moreError && <Aviso tipo="warning">{moreError}</Aviso>}<button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={loadingMore} onClick={() => void load(cursor)}>{loadingMore ? 'Cargando más…' : moreError ? 'Reintentar cargar más ocurrencias' : 'Cargar más ocurrencias'}</button></div>}
    </EstadoCarga>}
    </div>
  </Modal>
}
