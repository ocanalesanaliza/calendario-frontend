import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Aviso, Field, FormSection, Modal } from '../../tuvet/components/TuvetUi'
import { createIdempotencyKey } from '../../calendarArea/services/calendarAreaApi'
import { useAuth } from '../../auth/context/AuthContext'
import { finalizeDepositReviewWorklist, getDepositReviewDetail, getDepositReviewWorklist, recordDepositReviewDecision } from '../../calendarArea/services/depositReviewWorklistService'

const JUSTIFIED_CLASSIFICATION = 'justificado_situacion_especial'

const classificationLabels = {
  [JUSTIFIED_CLASSIFICATION]: 'Justificado por situación especial',
  report_available: 'Depósito enviado',
  pending: 'Pendiente de envío',
  sin_registro: 'Sin registro',
}

const decisionLabels = {
  conforme: 'Conforme',
  con_observacion: 'Con observación',
  sin_registro_revisado: 'Sin registro revisado',
}

function formatAmount(value) {
  return `L ${new Intl.NumberFormat('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value ?? 0))}`
}

function formatDate(value) {
  const [year, month, day] = String(value ?? '').split('-').map(Number)
  if (!year || !month || !day) return ''
  return new Intl.DateTimeFormat('es-HN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day))
}

function groupHeading(label, cases) {
  const closureDates = [...new Set(cases.map((caseItem) => caseItem.closure_date).filter(Boolean))]
  return closureDates.length === 1 ? `${label} (${cases.length}) · Cierres del ${formatDate(closureDates[0])}` : `${label} (${cases.length})`
}

function isTerminal(worklist) {
  return ['resolved', 'no_aplicable', 'completed', 'completada'].includes(worklist?.state) || ['resolved', 'no_aplicable', 'completed', 'completada'].includes(worklist?.terminal?.state)
}

function terminalMessage(worklist) {
  if (worklist?.state === 'completed' || worklist?.state === 'completada' || worklist?.terminal?.state === 'completed' || worklist?.terminal?.state === 'completada') return 'La revisión de depósitos quedó completada.'
  return worklist?.state === 'no_aplicable' || worklist?.terminal?.state === 'no_aplicable'
    ? 'No hubo casos aplicables para esta revisión de depósitos.'
    : 'La revisión de depósitos quedó resuelta.'
}

function isDecided(caseItem) {
  return ['conforme', 'con_observacion', 'sin_registro_revisado'].includes(caseItem.decision)
}

function isUnresolved(caseItem) {
  return !isDecided(caseItem) && caseItem.classification !== JUSTIFIED_CLASSIFICATION
}

function finalizationRejectedMessage(worklist) {
  const cases = worklist.cases ?? []
  if (cases.length === 0) return 'No hay casos para finalizar en esta revisión.'
  return cases.some(isUnresolved)
    ? 'La revisión todavía tiene casos sin resolver. Actualizamos la información disponible.'
    : 'No se pudo finalizar la revisión. Actualizamos la información disponible; intenta nuevamente.'
}

const FINALIZATION_RELOAD_FAILED = 'No se pudo finalizar la revisión ni actualizar la información. Intenta nuevamente en unos momentos.'

function requestMessage(error) {
  if (error?.status === 403) return 'No tienes acceso a esta revisión de depósitos.'
  if (error?.status === 404) return 'La revisión de depósitos ya no está disponible.'
  if (error?.status === 409) return 'La revisión cambió o ya fue finalizada. Actualizamos la información disponible.'
  if (error?.status === 400) return `No se pudo guardar la decisión: ${error.message}`
  if (error?.detail === 'deposit_api_disabled' || error?.message === 'deposit_api_disabled') return 'La revisión de depósitos no está disponible en este momento.'
  return error?.message || 'No se pudo completar la operación. Intenta nuevamente.'
}

function detailMessage() {
  return 'No se pudo cargar el detalle del depósito. Intenta nuevamente o cierra este detalle.'
}

function ClosureFinancialDetail({ closure, receipts }) {
  const id = useId()
  const amount = closure?.sales_discrepancy_amount
  const hasSalesDiscrepancy = typeof amount === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(amount) && /[1-9]/.test(amount)
  return <>
    <section aria-labelledby={`${id}-summary`}>
      <h4 id={`${id}-summary`}>Resumen del cierre</h4>
      <dl className="deposit-review-worklist__detail-summary">
        <div><dt>Ventas totales</dt><dd>{formatAmount(closure?.total_sales)}</dd></div>
        <div><dt>Ventas en efectivo</dt><dd>{formatAmount(closure?.cash_sales)}</dd></div>
        <div><dt>Ventas con tarjeta</dt><dd>{formatAmount(closure?.card_sales)}</dd></div>
        <div><dt>Otros</dt><dd>{formatAmount(closure?.other_sales)}</dd></div>
        {closure?.other_sales_reason && <div><dt>Detalle de otros medios</dt><dd>{closure.other_sales_reason}</dd></div>}
        <div><dt>Monto aplicado</dt><dd>{formatAmount(closure?.deposited_amount)}</dd></div>
        <div className="deposit-review-worklist__outstanding"><dt>Diferencia pendiente</dt><dd>{formatAmount(closure?.outstanding_amount)}</dd></div>
        {closure?.no_depositado_reason && <div><dt>Motivo de no depósito</dt><dd>{closure.no_depositado_reason}</dd></div>}
      </dl>
    </section>
    {hasSalesDiscrepancy && <section className="deposit-review-worklist__sales-discrepancy" aria-labelledby={`${id}-discrepancy`}>
      <h4 id={`${id}-discrepancy`}>Descuadre de ventas</h4>
      <dl>
        <div><dt>Descuadre de ventas</dt><dd>{formatAmount(amount)}</dd></div>
        <div><dt>Explicación del descuadre</dt><dd>{closure.sales_discrepancy_reason?.trim() || 'Sin explicación registrada.'}</dd></div>
      </dl>
    </section>}
    <section aria-labelledby={`${id}-receipts`}>
      <h4 id={`${id}-receipts`}>Comprobantes aplicables</h4>
      {receipts?.length ? <ul className="deposit-review-worklist__receipts">{receipts.map((receipt, index) => <li key={`${receipt.reference}-${receipt.deposited_on}-${index}`}><dl><div><dt>Referencia</dt><dd>{receipt.reference}</dd></div><div><dt>Fecha de depósito</dt><dd>{receipt.deposited_on}</dd></div><div><dt>Monto aplicado a este cierre</dt><dd>{formatAmount(receipt.allocated_amount)}</dd></div></dl></li>)}</ul> : <p>No hay comprobantes aplicables para este cierre.</p>}
    </section>
  </>
}

function ReportClosureCard({ closure }) {
  const id = useId()
  return <article className="deposit-review-worklist__closure-card" aria-labelledby={id}>
    <h3 id={id}>Cierre {closure.closure_date}</h3>
    <ClosureFinancialDetail closure={closure} receipts={closure.receipts} />
  </article>
}

function DepositDetailModal({ detail, loading, error, onClose, onRetry }) {
  const id = useId()
  const closure = detail?.closure
  const caseItem = detail?.case
  const branchName = caseItem?.branch_name || caseItem?.branch_code
  const otherClosures = (detail?.report_closures ?? [])
    .filter((entry) => entry.is_selected === false)
    .sort((a, b) => a.closure_date.localeCompare(b.closure_date))
  return (
    <Modal
      title="Detalle del depósito"
      subtitle="Información enviada por la GS; solo lectura."
      icon="archivo"
      wide
      onClose={onClose}
      footer={<button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={onClose} aria-label="Cerrar detalle del depósito">Cerrar detalle</button>}
    >
      <div className="deposit-review-worklist__detail">
        {loading && <div role="status" aria-busy="true"><span className="tuvet-skeleton" /><span className="sr-only">Cargando detalle del depósito...</span></div>}
        {error && <Aviso tipo="error">{error} <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={onRetry}>Reintentar detalle del depósito</button></Aviso>}
        {!loading && !error && detail && <>
          <header className="deposit-review-worklist__detail-heading">
            <h3>{branchName}</h3>
            <p>{caseItem?.branch_code} · Cierre {caseItem?.closure_date}</p>
          </header>
          <article className="deposit-review-worklist__closure-card" aria-labelledby={`${id}-selected`}>
            <h3 id={`${id}-selected`}>En revisión · Cierre {caseItem?.closure_date}</h3>
            <ClosureFinancialDetail closure={closure} receipts={detail.receipts} />
          </article>
          {otherClosures.length > 0 && <section className="deposit-review-worklist__other-closures" aria-labelledby={`${id}-others`}>
            <h3 id={`${id}-others`}>Otros cierres de este reporte</h3>
            <p>Contexto financiero de solo lectura. La revisión corresponde únicamente al cierre indicado como «En revisión».</p>
            {otherClosures.map((entry) => <ReportClosureCard key={entry.closure_date} closure={entry} />)}
          </section>}
        </>}
      </div>
    </Modal>
  )
}

function CommentDecisionModal({ caseItem, comment, commentError, saving, commentRef, onChange, onCancel, onSubmit }) {
  const isObservation = caseItem.classification === 'report_available'
  const title = isObservation ? 'Registrar observación' : 'Sin registro revisado'
  const description = isObservation
    ? `Describe la observación para ${caseItem.branch_code}.`
    : `Describe la ausencia de registro para ${caseItem.branch_code}.`
  return (
    <Modal title={title} subtitle="El comentario es obligatorio." icon="info" onClose={onCancel} footer={<><button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={saving} onClick={onCancel}>Cancelar</button><button type="submit" form="deposit-review-comment-form" className="tuvet-btn" disabled={saving} aria-busy={saving}>{saving ? 'Guardando...' : isObservation ? 'Guardar observación' : 'Guardar decisión'}</button></>}>
      <form id="deposit-review-comment-form" className="deposit-review-worklist__comment" onSubmit={onSubmit}>
        <FormSection title="Comentario de revisión" description={description}>
          <Field label="Comentario" required error={commentError} hint="Este comentario queda asociado a la decisión.">
            <textarea id="deposit-review-comment" ref={commentRef} value={comment} disabled={saving} onChange={onChange} />
          </Field>
        </FormSection>
      </form>
    </Modal>
  )
}

export default function DepositReviewWorklistModal({ occurrenceVirtualId, onClose, onTerminal }) {
  const { perfil } = useAuth() ?? {}
  const [worklist, setWorklist] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingCaseId, setSavingCaseId] = useState(null)
  const [finalizing, setFinalizing] = useState(false)
  const [commentCase, setCommentCase] = useState(null)
  const [comment, setComment] = useState('')
  const [commentError, setCommentError] = useState('')
  const [detailCase, setDetailCase] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [view, setView] = useState('pending')
  const [classificationFilter, setClassificationFilter] = useState('all')
  const commentRef = useRef(null)

  const loadWorklist = useCallback(async (keepError = false, failureMessage = '') => {
    setLoading(true)
    if (!keepError) setError('')
    try {
      const nextWorklist = await getDepositReviewWorklist(occurrenceVirtualId)
      setWorklist(nextWorklist)
      return nextWorklist
    } catch (requestError) {
      setError(failureMessage || requestMessage(requestError))
      return null
    } finally {
      setLoading(false)
    }
  }, [occurrenceVirtualId])

  useEffect(() => {
    void Promise.resolve().then(loadWorklist)
  }, [loadWorklist])

  useEffect(() => {
    if (commentError) commentRef.current?.focus()
  }, [commentError])

  function openComment(caseItem) {
    setCommentCase(caseItem)
    setComment('')
    setCommentError('')
  }

  const loadDetail = useCallback(async (caseItem) => {
    setDetailLoading(true)
    setDetailError('')
    try {
      setDetail(await getDepositReviewDetail(occurrenceVirtualId, caseItem.id))
    } catch {
      setDetailError(detailMessage())
    } finally {
      setDetailLoading(false)
    }
  }, [occurrenceVirtualId])

  function openDetail(caseItem) {
    setDetailCase(caseItem)
    setDetail(null)
    void loadDetail(caseItem)
  }

  function closeDetail() {
    setDetailCase(null)
    setDetail(null)
    setDetailError('')
  }

  async function saveDecision(caseItem, decision, submittedComment = '') {
    if (savingCaseId) return
    setSavingCaseId(caseItem.id)
    setError('')
    try {
      const response = await recordDepositReviewDecision(occurrenceVirtualId, caseItem.id, {
        decision,
        comment: submittedComment,
        idempotency_key: createIdempotencyKey(),
      })
      const nextWorklist = response.worklist
      setWorklist(nextWorklist)
      setCommentCase(null)
    } catch (requestError) {
      if (requestError?.status === 409) {
        setCommentCase(null)
        setError('La revisión cambió o ya fue resuelta. Se recargó la bandeja.')
        await loadWorklist(true)
      } else {
        setError(requestMessage(requestError))
      }
    } finally {
      setSavingCaseId(null)
    }
  }

  const canFinalize = perfil?.type === 'gerente_area'
  const cases = worklist?.cases ?? []
  const undecidedCases = cases.filter((caseItem) => !isDecided(caseItem))
  const resolvedCases = cases.filter(isDecided)
  const justifiedCases = undecidedCases.filter((caseItem) => caseItem.classification === JUSTIFIED_CLASSIFICATION)
  const pendingCases = cases.filter(isUnresolved)
  const awaitingCases = pendingCases.filter((caseItem) => caseItem.classification === 'pending')
  const decisionPendingCases = pendingCases.filter((caseItem) => caseItem.classification !== 'pending')
  const hasPendingDecision = pendingCases.length > 0
  const defaultView = pendingCases.length > 0 ? 'pending' : justifiedCases.length > 0 ? 'justified' : 'resolved'
  const activeView = (view === 'pending' && pendingCases.length === 0) || (view === 'justified' && justifiedCases.length === 0) ? defaultView : view
  const pendingReportCases = pendingCases.filter((caseItem) => caseItem.classification === 'report_available')
  const pendingNoRecordCases = pendingCases.filter((caseItem) => caseItem.classification === 'sin_registro')
  const visibleCases = activeView === 'resolved'
    ? resolvedCases
    : activeView === 'justified' ? justifiedCases : pendingCases.filter((caseItem) => classificationFilter === 'all' || caseItem.classification === classificationFilter)
  const finalizationHintId = useId()

  async function finalizeReview() {
    if (!worklist || hasPendingDecision || finalizing) return
    setFinalizing(true)
    setError('')
    try {
      const response = await finalizeDepositReviewWorklist(occurrenceVirtualId, { idempotency_key: createIdempotencyKey() })
      const nextWorklist = response.worklist ?? response
      setWorklist(nextWorklist)
      if (isTerminal(nextWorklist)) onTerminal(nextWorklist)
    } catch (requestError) {
      if (requestError?.status === 400) {
        const nextWorklist = await loadWorklist(true, FINALIZATION_RELOAD_FAILED)
        if (nextWorklist) setError(finalizationRejectedMessage(nextWorklist))
      } else {
        setError(requestMessage(requestError))
        if (requestError?.status === 409) await loadWorklist(true, FINALIZATION_RELOAD_FAILED)
      }
    } finally {
      setFinalizing(false)
    }
  }

  function submitComment(event) {
    event.preventDefault()
    const trimmedComment = comment.trim()
    if (!trimmedComment) {
      setCommentError(commentCase.classification === 'report_available'
        ? 'El comentario es obligatorio para registrar una observación.'
        : 'El comentario es obligatorio para registrar que no hay un depósito revisado.')
      return
    }
    const decision = commentCase.classification === 'report_available' ? 'con_observacion' : 'sin_registro_revisado'
    void saveDecision(commentCase, decision, trimmedComment)
  }

  function renderCase(caseItem, { compact = false, showClosureDate = true, showStatus = true } = {}) {
    const isJustified = caseItem.classification === JUSTIFIED_CLASSIFICATION
    const isPending = !caseItem.decision && !isJustified
    const status = caseItem.decision
      ? decisionLabels[caseItem.decision] ?? 'Resuelto'
      : isJustified
        ? classificationLabels[JUSTIFIED_CLASSIFICATION]
        : caseItem.classification === 'pending'
        ? 'En plazo hasta fin de día'
        : caseItem.classification === 'report_available'
          ? 'Requiere revisión'
          : 'Decisión pendiente'
    return <article className={`deposit-review-worklist__case ${compact ? 'is-compact' : ''} ${isPending ? 'is-pending' : 'is-resolved'}`} key={caseItem.id}>
      <header><div><h3>{caseItem.branch_name || caseItem.branch_code}</h3>{showClosureDate && <p>Cierre: {caseItem.closure_date}</p>}</div>{showStatus && <span className={`deposit-review-worklist__status ${isPending ? 'is-pending' : 'is-resolved'} ${caseItem.classification === 'pending' ? 'is-waiting' : ''}`}>{status}</span>}</header>
      {isJustified && <dl>{caseItem.decision && <div><dt>Clasificación</dt><dd>{classificationLabels[JUSTIFIED_CLASSIFICATION]}</dd></div>}<div><dt>Evidencia</dt><dd>{classificationLabels[caseItem.evidence_classification] ?? 'No disponible'}</dd></div></dl>}
      {isJustified && caseItem.evidence_classification === 'report_available' && <div className="deposit-review-worklist__actions"><button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={() => openDetail(caseItem)} aria-label={`Ver depósito para ${caseItem.branch_code}`}>Ver depósito</button></div>}
      {!compact && !isJustified && <dl><div><dt>Clasificación</dt><dd>{classificationLabels[caseItem.classification] ?? 'No disponible'}</dd></div></dl>}
      {isPending && caseItem.classification !== 'pending' && <div className="deposit-review-worklist__actions">
        {caseItem.classification === 'report_available' && <><button type="button" className="tuvet-btn" onClick={() => openDetail(caseItem)} aria-label={`Ver depósito para ${caseItem.branch_code}`}>Revisar depósito</button><button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={Boolean(savingCaseId)} onClick={() => void saveDecision(caseItem, 'conforme')} aria-label={`Conforme para ${caseItem.branch_code}`}>Conforme</button><button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={Boolean(savingCaseId)} onClick={() => openComment(caseItem)} aria-label={`Con observación para ${caseItem.branch_code}`}>Con observación</button></>}
        {caseItem.classification === 'sin_registro' && <button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={Boolean(savingCaseId)} onClick={() => openComment(caseItem)} aria-label={`Registrar decisión para ${caseItem.branch_code}`}>Registrar decisión</button>}
      </div>}
    </article>
  }

  const justifiedSummary = `${justifiedCases.length} ${justifiedCases.length === 1 ? 'justificado' : 'justificados'}`
  const footerSummary = hasPendingDecision
    ? `${resolvedCases.length}/${cases.length} resueltos${justifiedCases.length > 0 ? ` · ${justifiedSummary}` : ''}${pendingReportCases.length > 0 ? ` · ${pendingReportCases.length} por revisar` : ''}${awaitingCases.length > 0 ? ` · ${awaitingCases.length} en espera` : ''}`
    : justifiedCases.length > 0
      ? `Sin casos pendientes: ${resolvedCases.length} ${resolvedCases.length === 1 ? 'resuelto' : 'resueltos'} · ${justifiedSummary}.`
      : 'Todos los casos resueltos.'
  const footer = worklist && !isTerminal(worklist) && canFinalize && (decisionPendingCases.length > 0 || awaitingCases.length === 0) ? <><p className="deposit-review-worklist__finalization-hint" id={finalizationHintId}>{footerSummary}</p><button type="button" className="tuvet-btn" disabled={hasPendingDecision || finalizing} aria-describedby={finalizationHintId} aria-busy={finalizing} onClick={() => void finalizeReview()}>{finalizing ? 'Finalizando revisión…' : 'Finalizar revisión'}</button></> : undefined
  const modalSubtitle = worklist ? [
    `${cases.length} ${cases.length === 1 ? 'caso' : 'casos'}`,
    decisionPendingCases.length > 0 && `${decisionPendingCases.length} ${decisionPendingCases.length === 1 ? 'decisión pendiente' : 'decisiones pendientes'}`,
    awaitingCases.length > 0 && `${awaitingCases.length} ${awaitingCases.length === 1 ? 'en espera de comprobante' : 'en espera de comprobantes'}`,
    justifiedCases.length > 0 && justifiedSummary,
  ].filter(Boolean).join(' · ') : undefined

  return (
    <Modal title="Revisión de depósitos" subtitle={modalSubtitle} icon="info" wide onClose={onClose} footer={footer}>
      <div className="deposit-review-worklist">
        {error && <Aviso tipo="error">{error}</Aviso>}
        {loading && <div className="deposit-review-worklist__loading" role="status" aria-busy="true"><span className="tuvet-skeleton" /><span className="tuvet-skeleton" /><span className="sr-only">Cargando revisión de depósitos...</span></div>}
        {!loading && !worklist && <Aviso tipo="error">No se pudo cargar la revisión. <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={() => void loadWorklist()}>Reintentar</button></Aviso>}
        {!loading && worklist && <>
          <section className="deposit-review-worklist__filters" aria-label="Estado de revisión">
            <button type="button" aria-pressed={activeView === 'pending'} className={activeView === 'pending' ? 'is-active' : ''} onClick={() => setView('pending')}>Pendientes {pendingCases.length}</button>
            {justifiedCases.length > 0 && <button type="button" aria-pressed={activeView === 'justified'} className={activeView === 'justified' ? 'is-active' : ''} onClick={() => setView('justified')}>Justificados {justifiedCases.length}</button>}
            <button type="button" aria-pressed={activeView === 'resolved'} className={activeView === 'resolved' ? 'is-active' : ''} onClick={() => setView('resolved')}>Resueltos {resolvedCases.length}</button>
          </section>
          {activeView === 'pending' && <section className="deposit-review-worklist__filters deposit-review-worklist__filters--secondary" aria-label="Filtrar pendientes">
            <span>Filtrar pendientes:</span>
            <button type="button" aria-pressed={classificationFilter === 'all'} className={classificationFilter === 'all' ? 'is-active' : ''} onClick={() => setClassificationFilter('all')}>Todos</button>
            <button type="button" disabled={pendingReportCases.length === 0} aria-pressed={classificationFilter === 'report_available'} className={classificationFilter === 'report_available' ? 'is-active' : ''} onClick={() => setClassificationFilter('report_available')}>Con comprobante {pendingReportCases.length}</button>
            <button type="button" disabled={awaitingCases.length === 0} aria-pressed={classificationFilter === 'pending'} className={classificationFilter === 'pending' ? 'is-active' : ''} onClick={() => setClassificationFilter('pending')}>En espera {awaitingCases.length}</button>
            <button type="button" disabled={pendingNoRecordCases.length === 0} aria-pressed={classificationFilter === 'sin_registro'} className={classificationFilter === 'sin_registro' ? 'is-active' : ''} onClick={() => setClassificationFilter('sin_registro')}>Sin registro {pendingNoRecordCases.length}</button>
          </section>}
           {isTerminal(worklist) ? <Aviso tipo="success">{terminalMessage(worklist)}</Aviso> : (
             <div className="deposit-review-worklist__cases">
              {visibleCases.length === 0 && <Aviso tipo="info">{cases.length === 0 ? <>No hay Sucursales o cierres aplicables para esta revisión en este momento.<p>Solo se muestran casos actualmente aplicables.</p></> : 'No hay casos para este filtro.'}</Aviso>}
              {activeView === 'pending' && classificationFilter === 'all' && pendingReportCases.length > 0 && <section className="deposit-review-worklist__section deposit-review-worklist__section--priority" aria-labelledby="deposit-review-report"><h3 id="deposit-review-report">{groupHeading('Con comprobante · requiere revisión', pendingReportCases)}</h3><div>{pendingReportCases.map((caseItem) => renderCase(caseItem, { showClosureDate: false, showStatus: false }))}</div></section>}
              {activeView === 'pending' && classificationFilter === 'all' && pendingNoRecordCases.length > 0 && <section className="deposit-review-worklist__section" aria-labelledby="deposit-review-no-record"><h3 id="deposit-review-no-record">{groupHeading('Sin registro · requiere decisión', pendingNoRecordCases)}</h3><div>{pendingNoRecordCases.map((caseItem) => renderCase(caseItem, { compact: true, showClosureDate: false, showStatus: false }))}</div></section>}
              {activeView === 'pending' && classificationFilter === 'all' && awaitingCases.length > 0 && <section className="deposit-review-worklist__section deposit-review-worklist__section--waiting" aria-labelledby="deposit-review-waiting"><h3 id="deposit-review-waiting">{groupHeading('En espera de comprobante', awaitingCases)}</h3><div>{awaitingCases.map((caseItem) => renderCase(caseItem, { compact: true, showClosureDate: false, showStatus: false }))}</div></section>}
              {!(activeView === 'pending' && classificationFilter === 'all') && visibleCases.length > 0 && <section className={`deposit-review-worklist__section ${activeView === 'resolved' ? 'deposit-review-worklist__section--resolved' : ''}`} aria-labelledby="deposit-review-visible"><h3 id="deposit-review-visible">{activeView === 'resolved' ? `Resueltos (${resolvedCases.length})` : activeView === 'justified' ? `Justificados (${justifiedCases.length})` : classificationFilter === 'report_available' ? `Con comprobante · requiere revisión (${visibleCases.length})` : classificationFilter === 'sin_registro' ? `Sin registro · requiere decisión (${visibleCases.length})` : `En espera de comprobante (${visibleCases.length})`}</h3><div>{visibleCases.map((caseItem) => renderCase(caseItem, { compact: caseItem.classification !== 'report_available' || activeView === 'resolved', showStatus: activeView !== 'pending' }))}</div></section>}
             </div>
           )}
          {commentCase && <CommentDecisionModal caseItem={commentCase} comment={comment} commentError={commentError} saving={Boolean(savingCaseId)} commentRef={commentRef} onChange={(event) => { setComment(event.target.value); setCommentError('') }} onCancel={() => setCommentCase(null)} onSubmit={submitComment} />}
          {detailCase && <DepositDetailModal detail={detail} loading={detailLoading} error={detailError} onClose={closeDetail} onRetry={() => void loadDetail(detailCase)} />}
        </>}
      </div>
    </Modal>
  )
}
