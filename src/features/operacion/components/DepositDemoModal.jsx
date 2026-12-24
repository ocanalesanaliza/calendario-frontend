import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Aviso, EstadoCarga, Field, FormSection, Modal } from '../../tuvet/components/TuvetUi'
import '../../tuvet/tuvet.css'
import { addDepositReceipt, allocateDepositReceipt, captureDepositClosure, declareNoDepositado, getDepositReport, openDepositReport, openOverdueDepositReport, submitDepositReport, openSystemsDepositReport, captureSystemsDepositClosure, addSystemsDepositReceipt, allocateSystemsDepositReceipt, declareSystemsNoDepositado, submitSystemsDepositReport } from '../services/depositService'
import './DepositDemo.css'
import './DepositDemoModal.css'
import { buildDraftKey, clearDraft, loadDraft, sameIdentity, saveDraft, stableIdentity } from './depositDraftStorage'
import { useAuth } from '../../auth/context/AuthContext'

const formatAmount = (value) => `L ${new Intl.NumberFormat('es-HN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format(Number(value || 0))}`

const emptySales = { total_sales: '', cash_sales: '', card_sales: '', other_sales: '0', other_sales_reason: '', sales_discrepancy_reason: '' }
const emptyReceipt = { deposited_amount: '', reference: '', deposited_on: '' }
const newIdempotencyKey = () => globalThis.crypto?.randomUUID?.() ?? `deposit-${Date.now()}-${Math.random().toString(36).slice(2)}`

function salesDiscrepancy(values) {
  const amounts = [values.total_sales, values.cash_sales, values.card_sales, values.other_sales]
  if (amounts.some((value) => !String(value ?? '').trim())) return null
  return Math.round((Number(values.total_sales) - Number(values.cash_sales) - Number(values.card_sales) - Number(values.other_sales)) * 100) / 100
}

function reportFrom(response) {
  return response?.report ?? null
}

function formatSpanishDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || 'No disponible'
  return new Intl.DateTimeFormat('es-HN', { dateStyle: 'full' }).format(new Date(`${value}T12:00:00`))
}
const ANOTHER_PERSON_SENT = 'Otra persona autorizada ya envió este depósito. No se realizó otro envío y el reporte quedó de solo lectura.'
const sentByAnotherPerson = (error) => error?.status === 409 && String(error.detail ?? '').includes('already sent by another')

// These answers do not state who sent the deposit; it may have been this user in a lost response.
const alreadySentMessage = (action) => action === 'submit'
  ? 'Este depósito ya fue enviado y quedó de solo lectura.'
  : 'Este depósito ya fue enviado. Tu último cambio no se guardó y el reporte quedó de solo lectura.'

function messageFor(error) {
  if (error?.detail === 'deposit_api_disabled') return 'El registro de depósitos no está habilitado actualmente. No se realizó ningún cambio.'
  if (error?.detail === 'holder_covering_another_branch') return 'El titular está cubriendo otra sucursal. El borrador se conserva y no se envió.'
  if (error?.detail === 'deposit_cutoff_reached') return 'El depósito solo puede enviarse antes de las 21:00. El borrador se conserva.'
  if (error?.detail === 'deposit_performance_unavailable') return 'El rendimiento del gerente aún no está disponible. El borrador se conserva y no se envió.'
  if (error?.detail === 'deposit_performance_closed') return 'El rendimiento del gerente ya está cerrado. El borrador se conserva y no se envió.'
  if (error?.detail === 'deposit_attribution_ambiguous') return 'No se pudo determinar con seguridad el gerente responsable. El borrador se conserva.'
  if (error?.detail === 'systems_deposit_not_available') return 'Esta situación todavía no admite preparación desde Systems. No se realizó ningún cambio.'
  if (error?.status === 409) return 'El reporte cambió o ya no admite esta acción. Actualizamos la información para que puedas continuar.'
  const detail = String(error?.detail ?? '').toLowerCase()
  if (detail.includes('all presented closures require captured sales')) return 'Captura las ventas de todos los cierres presentados antes de declarar un cierre como no depositado o asignar comprobantes.'
  if (detail.includes('no_depositado_reason') || (detail.includes('reason') && (detail.includes('blank') || detail.includes('required')))) return 'Escribe un motivo para declarar el cierre como no depositado.'
  if (detail.includes('submitted') || detail.includes('draft-only') || detail.includes('draft only') || detail.includes('only draft')) return 'Este reporte ya fue enviado y no admite más cambios.'
  return 'No se pudo completar la acción. Revisa los datos e inténtalo de nuevo.'
}

const hasReportedAmount = (value) => value !== null && value !== undefined
const formatReportedAmount = (value) => hasReportedAmount(value) ? formatAmount(value) : 'No disponible'
const amountInCents = (value) => Math.round(Number(value ?? 0) * 100)
const isPendingDeposit = (closure) => hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) > 0
const isFullyAssigned = (receipt) => hasReportedAmount(receipt.unallocated_amount) && Number(receipt.unallocated_amount) <= 0
const isResolvedClosure = (closure) => Boolean(closure.no_depositado_reason) || (hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) <= 0)

function isValidReadiness(readiness) {
  return Boolean(readiness) && typeof readiness === 'object' && typeof readiness.ready_to_submit === 'boolean' && Array.isArray(readiness.blockers) && readiness.blockers.every((blocker) => blocker && typeof blocker.code === 'string')
}

function readinessMessage(blocker) {
  if (blocker?.code === 'closure_sales_missing') return `Captura las ventas del cierre ${formatSpanishDate(blocker.closure_date)}.`
  if (blocker?.code === 'closure_resolution_missing') return `Asigna un comprobante o declara que no hubo depósito para el cierre ${formatSpanishDate(blocker.closure_date)}.`
  if (blocker?.code === 'report_receipt_missing') return 'Agrega al menos un comprobante para poder enviar el reporte.'
  if (blocker?.code === 'receipt_unallocated_amount') {
    if (!blocker.reference && !hasReportedAmount(blocker.unallocated_amount)) return 'Asigna el monto disponible del comprobante antes de enviar el reporte.'
    const receipt = blocker.reference ? `Comprobante ${blocker.reference}: ` : 'Comprobante: '
    const amount = hasReportedAmount(blocker.unallocated_amount) ? `monto disponible ${formatReportedAmount(blocker.unallocated_amount)}. ` : ''
    return `${receipt}${amount}Asigna el monto restante antes de enviar.`
  }
  return 'El reporte tiene una validación pendiente. Actualiza e inténtalo nuevamente.'
}

function closureOptionLabel(closure) {
  return hasReportedAmount(closure.outstanding_amount)
    ? `${formatSpanishDate(closure.closure_date)} — pendiente ${formatReportedAmount(closure.outstanding_amount)}`
    : formatSpanishDate(closure.closure_date)
}

function requiresBackendResolution(closure, blockers) {
  return blockers.some((item) => item.code === 'closure_resolution_missing' && (
    String(item.closure_entry_id) === String(closure.id)
    || (item.closure_date && item.closure_date === closure.closure_date)
  ))
}

function closurePreparation(closure, blockers, readinessValid) {
  if (readinessValid && requiresBackendResolution(closure, blockers)) return { status: 'Pendiente: el servidor requiere asignar un comprobante.', resolved: false }
  if (Number(closure.cash_sales) === 0 && Number(closure.outstanding_amount) <= 0) {
    return Number(closure.total_sales) === 0
      ? { status: 'Sin ventas del día.', resolved: true }
      : { status: 'Sin efectivo por depositar.', resolved: true }
  }
  if (hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) <= 0) return { status: 'Resuelto / Depósito conciliado.', resolved: true }
  if (hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) > 0) return { status: `Pendiente de depositar: ${formatReportedAmount(closure.outstanding_amount)}.`, resolved: false }
  if (!readinessValid) return { status: 'Preparación pendiente de actualizar.', resolved: false }
  if (blockers.some((item) => item.code === 'receipt_unallocated_amount')) return { status: 'Pendiente: hay un comprobante con monto disponible sin asignar.', resolved: false }
  const blocker = blockers.find((item) => String(item.closure_entry_id) === String(closure.id))
  if (blocker?.code === 'closure_sales_missing') return { status: 'Pendiente de capturar ventas.', resolved: false }
  if (blocker) return { status: 'Ventas capturadas; pendiente de resolver depósito.', resolved: false }
  if (closure.no_depositado_reason) return { status: 'Declarado como no depositado.', resolved: true }
  return { status: 'Resuelto según validación del reporte.', resolved: true }
}

function allocationForTarget(allocation, value) {
  const next = { ...(allocation ?? {}) }
  delete next.closure_entry_id
  delete next.historical_closure_id
  return value.startsWith('historical:')
    ? { ...next, historical_closure_id: value.slice('historical:'.length) }
    : { ...next, closure_entry_id: value }
}

function ConfirmationModal({ title, children, confirmLabel, onConfirm, onCancel, saving }) {
  return <Modal title={title} icon="archivo" className="tema-analiza deposit-confirmation" onClose={onCancel} footer={<><button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={onCancel} disabled={saving}>Cancelar</button><button type="button" className="tuvet-btn" onClick={onConfirm} disabled={saving}>{saving ? 'Guardando…' : confirmLabel}</button></>}>
    <div className="deposit-confirmation-content">{children}</div>
  </Modal>
}

export function DepositDemoModal({ tarea, fecha, overdue = null, systems = null, onClose, onSubmitted }) {
  const perfil = useAuth()?.perfil
  const userId = perfil?.id
  const draftOwner = userId ? [`user-${userId}`] : []
  // Branch, date and shift do not identify a deposit: a branch may have two deposit tasks in one shift.
  // Systems opens the report before mounting; include its ID to isolate reporting periods.
  const draftKey = systems
    ? buildDraftKey('systems', systems.branchId, systems.report?.id && stableIdentity(systems.report.id), ...draftOwner)
    : overdue
      ? buildDraftKey('overdue', overdue.obligationId && stableIdentity(overdue.obligationId), ...draftOwner)
      : buildDraftKey('normal', tarea?.id_sucursal_tarea, ...[fecha, tarea?.jornada].filter(Boolean), ...draftOwner)
  const [initialDraft] = useState(() => loadDraft(draftKey) ?? {})
  const submittedRef = useRef((systems?.report ?? overdue?.report)?.state === 'submitted')
  const [report, setReport] = useState(systems?.report ?? overdue?.report ?? null)
  const [access, setAccess] = useState(overdue?.access ?? null)
  const [loading, setLoading] = useState(!(systems?.report ?? overdue?.report))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState('')
  // Set when a rejected action reveals that the deposit had already been sent.
  const [alreadySent, setAlreadySent] = useState('')
  const [sales, setSales] = useState(initialDraft.sales ?? {})
  const [receipt, setReceipt] = useState({ ...emptyReceipt, ...initialDraft.receipt })
  const [receiptFormOpen, setReceiptFormOpen] = useState(false)
  const [resolvingDeposits, setResolvingDeposits] = useState(false)
  const [allocations, setAllocations] = useState(initialDraft.allocations ?? {})
  const [reasons, setReasons] = useState(initialDraft.reasons ?? {})
  const [substituteReason, setSubstituteReason] = useState(initialDraft.substituteReason ?? '')
  const [substituteReasonTouched, setSubstituteReasonTouched] = useState(initialDraft.substituteReasonTouched ?? false)
  const [declarationsOpen, setDeclarationsOpen] = useState({})
  const [fieldErrors, setFieldErrors] = useState({})
  const [focusTarget, setFocusTarget] = useState('')
  const [focusAttempt, setFocusAttempt] = useState(0)
  const [confirmation, setConfirmation] = useState(null)
  const errorRef = useRef(null)
  const historicalClosures = report?.historical_pending_closures ?? []
  const selectableHistoricalClosures = historicalClosures.filter((closure) => Number(closure.outstanding_amount) > 0)

  useEffect(() => {
    if (submittedRef.current) clearDraft(draftKey)
    else saveDraft(draftKey, { sales, receipt, allocations, reasons, substituteReason, substituteReasonTouched })
  }, [draftKey, sales, receipt, allocations, reasons, substituteReason, substituteReasonTouched])

  const reconcileDraft = useCallback((nextReport, action = '') => {
    if (!nextReport) return
    if (nextReport.state === 'submitted' || action === 'submit') {
      submittedRef.current = true
      clearDraft(draftKey)
      return
    }
    const without = (current, ids) => {
      const next = { ...current }
      ids.forEach((id) => delete next[id])
      return next
    }
    const closures = nextReport.closures ?? []
    const captured = closures.filter((item) => item.sales_captured === true).map((item) => stableIdentity(item.id))
    const declared = closures.filter((item) => item.no_depositado_reason).map((item) => stableIdentity(item.id))
    const allocated = []
    if (action.startsWith('allocation-')) allocated.push(action.slice('allocation-'.length))
    setSales((current) => without(current, captured))
    setReasons((current) => without(current, declared))
    setAllocations((current) => without(current, allocated))
    if (action === 'receipt') setReceipt(emptyReceipt)
  }, [draftKey])

  function confirmedConflictAction(action, nextReport) {
    if (!nextReport) return ''
    if (action === 'receipt') {
      const previous = new Set((report.receipts ?? []).map((item) => stableIdentity(item.id)))
      return (nextReport.receipts ?? []).some((item) =>
        !previous.has(stableIdentity(item.id)) && item.reference === receipt.reference
        && item.deposited_on === receipt.deposited_on
        && amountInCents(item.deposited_amount) === amountInCents(receipt.deposited_amount)) ? action : ''
    }
    if (!action.startsWith('allocation-')) return ''
    const id = action.slice('allocation-'.length)
    const wanted = allocations[id]
    if (!wanted) return ''
    const previous = (report.receipts ?? []).find((item) => stableIdentity(item.id) === id)
    const refreshed = (nextReport.receipts ?? []).find((item) => stableIdentity(item.id) === id)
    const previousIds = new Set((previous?.allocations ?? []).map((item) => stableIdentity(item.id)))
    const applied = (refreshed?.allocations ?? []).some((item) =>
      item.id != null && !previousIds.has(stableIdentity(item.id))
      && sameIdentity(item.historical_closure_id, wanted.historical_closure_id)
      && sameIdentity(item.closure_entry_id, wanted.closure_entry_id)
      && amountInCents(item.allocated_amount) === amountInCents(wanted.allocated_amount))
    return applied ? action : ''
  }

  useLayoutEffect(() => {
    if (focusTarget) document.querySelector(`[name="${focusTarget}"]`)?.focus()
  }, [focusAttempt, focusTarget])

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [error])

  function clearFieldError(name) {
    setFieldErrors((current) => {
      if (!current[name]) return current
      const next = { ...current }
      delete next[name]
      return next
    })
  }

  function validateRequired(fields) {
    const invalid = fields.filter(({ value }) => !String(value ?? '').trim())
    const names = fields.map(({ name }) => name)
    setFieldErrors((current) => {
      const next = { ...current }
      names.forEach((name) => delete next[name])
      invalid.forEach(({ name, message }) => { next[name] = message })
      return next
    })
    if (invalid.length) {
      setFocusTarget(invalid[0].name)
      setFocusAttempt((current) => current + 1)
      return false
    }
    return true
  }

  async function recoverReport() {
    setLoading(true)
    setError('')
    try {
      const data = systems
        ? await openSystemsDepositReport(systems.branchId)
        : overdue
        ? await openOverdueDepositReport(overdue.obligationId)
        : report?.id
          ? await getDepositReport(report.id)
          : await openDepositReport({ sucursal_tarea_id: tarea.id_sucursal_tarea })
      reconcileDraft(reportFrom(data))
      setReport(reportFrom(data))
      if (overdue) setAccess(data?.access ?? null)
    } catch (requestError) {
      setError(messageFor(requestError))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(async () => {
      try {
        if (overdue || systems) return
        const data = await openDepositReport({ sucursal_tarea_id: tarea.id_sucursal_tarea })
        if (!cancelled) {
          reconcileDraft(reportFrom(data))
          setReport(reportFrom(data))
        }
      } catch (requestError) {
        if (!cancelled) setError(messageFor(requestError))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [overdue, systems, tarea?.id_sucursal_tarea, reconcileDraft])

  function markAlreadySent(sentReport, message) {
    reconcileDraft(sentReport, 'submit')
    setReport({ ...sentReport, state: 'submitted' })
    setAlreadySent(message)
    setError('')
  }

  async function mutate(action, operation) {
    if (!report) return
    setSaving(action)
    setError('')
    try {
      const data = await operation()
      reconcileDraft(reportFrom(data), action)
      setReport(reportFrom(data))
      setResolvingDeposits(false)
    } catch (requestError) {
      setError(messageFor(requestError))
      if (sentByAnotherPerson(requestError)) {
        markAlreadySent(report, ANOTHER_PERSON_SENT)
        return
      }
      if (requestError?.status === 409 && requestError?.detail !== 'deposit_api_disabled') {
        try {
          const refreshed = systems ? await openSystemsDepositReport(systems.branchId) : overdue ? await openOverdueDepositReport(overdue.obligationId) : await getDepositReport(report.id)
          if (!systems && reportFrom(refreshed)?.state === 'submitted') {
            markAlreadySent(reportFrom(refreshed), alreadySentMessage(action))
            return
          }
          const confirmed = confirmedConflictAction(action, reportFrom(refreshed))
          reconcileDraft(reportFrom(refreshed), confirmed)
          setReport(reportFrom(refreshed))
          if (overdue) setAccess(refreshed?.access ?? null)
        } catch {
          // The original error remains visible and the retry control stays available.
        }
      } else if (overdue && requestError?.status === 404) {
        // Without a special situation, the report routes stop recognizing a substitute once the deposit is sent.
        try {
          const refreshed = reportFrom(await openOverdueDepositReport(overdue.obligationId))
          if (refreshed?.state === 'submitted') markAlreadySent(refreshed, alreadySentMessage(action))
        } catch {
          // Access was lost for another reason; the original error remains visible.
        }
      }
    } finally {
      setSaving('')
    }
  }

  function updateSales(entryId, field, value) {
    setSales((current) => ({ ...current, [entryId]: { ...(current[entryId] ?? emptySales), [field]: value } }))
    if (String(value).trim()) clearFieldError(`${field.replaceAll('_', '-')}-${entryId}`)
  }

  function submitSales(event, closure) {
    event.preventDefault()
    const values = sales[stableIdentity(closure.id)] ?? emptySales
    const discrepancy = salesDiscrepancy(values)
    if (!validateRequired([
      { name: `total-sales-${stableIdentity(closure.id)}`, value: values.total_sales, message: 'Ingresa las ventas totales.' },
      { name: `cash-sales-${stableIdentity(closure.id)}`, value: values.cash_sales, message: 'Ingresa las ventas en efectivo.' },
      { name: `card-sales-${stableIdentity(closure.id)}`, value: values.card_sales, message: 'Ingresa las ventas con tarjeta.' },
      { name: `other-sales-${stableIdentity(closure.id)}`, value: values.other_sales, message: 'Ingresa las ventas por otros medios.' },
      ...(Number(values.other_sales) > 0 ? [{ name: `other-sales-reason-${stableIdentity(closure.id)}`, value: values.other_sales_reason, message: 'Explica los otros medios de pago.' }] : []),
      ...(discrepancy ? [{ name: `sales-discrepancy-reason-${stableIdentity(closure.id)}`, value: values.sales_discrepancy_reason, message: 'Explica el descuadre de ventas.' }] : []),
    ])) return
    if (Number(values.other_sales) < 0) {
      setFieldErrors((current) => ({ ...current, [`other-sales-${stableIdentity(closure.id)}`]: 'Ingresa un monto no negativo para otros medios.' }))
      setFocusTarget(`other-sales-${stableIdentity(closure.id)}`)
      setFocusAttempt((current) => current + 1)
      return
    }
    setConfirmation({ type: 'capture', closure, values: { ...values, other_sales_reason: Number(values.other_sales) > 0 ? values.other_sales_reason.trim() : '', sales_discrepancy_reason: discrepancy ? values.sales_discrepancy_reason.trim() : '' }, discrepancy })
  }

  function submitReceipt(event) {
    event.preventDefault()
    if (!validateRequired([
      { name: 'deposited-amount', value: receipt.deposited_amount, message: 'Ingresa el monto depositado.' },
      { name: 'deposit-reference', value: receipt.reference, message: 'Ingresa la referencia del depósito.' },
      { name: 'deposited-on', value: receipt.deposited_on, message: 'Selecciona la fecha de depósito.' },
    ])) return
    if (hasMeasuredPendingDeposits && amountInCents(receipt.deposited_amount) > receiptCapacityInCents) {
      setFieldErrors((current) => ({ ...current, 'deposited-amount': `El monto no puede superar ${formatAmount(receiptCapacityInCents / 100)}, pendiente por cubrir.` }))
      setFocusTarget('deposited-amount')
      setFocusAttempt((current) => current + 1)
      return
    }
    void mutate('receipt', async () => {
      const addReceipt = systems ? addSystemsDepositReceipt : addDepositReceipt
      const data = await addReceipt(report.id, { ...receipt, expected_version: report.optimistic_version, idempotency_key: newIdempotencyKey() })
      return data
    })
  }

  function allocationClosure(values) {
    return values.historical_closure_id
      ? historicalClosures.find((item) => sameIdentity(item.id, values.historical_closure_id))
      : (report?.closures ?? []).find((item) => sameIdentity(item.id, values.closure_entry_id))
  }

  function selectAllocationTarget(receiptItem, value) {
    const next = allocationForTarget(allocations[stableIdentity(receiptItem.id)], value)
    const closure = allocationClosure(next)
    const availableInCents = amountInCents(receiptItem.unallocated_amount)
    const outstandingInCents = amountInCents(closure?.outstanding_amount)
    if (closure && availableInCents > 0 && outstandingInCents > 0) {
      next.allocated_amount = (Math.min(availableInCents, outstandingInCents) / 100).toFixed(2)
    }
    setAllocations((current) => ({ ...current, [stableIdentity(receiptItem.id)]: next }))
    if (value) clearFieldError(`closure-${stableIdentity(receiptItem.id)}`)
  }

  function startAllocationForClosure(closure, targetValue) {
    const receiptItem = applicableReceipts.find((item) => amountInCents(item.unallocated_amount) >= amountInCents(closure.outstanding_amount))
      ?? applicableReceipts.reduce((best, item) => !best || amountInCents(item.unallocated_amount) > amountInCents(best.unallocated_amount) ? item : best, null)
    if (!receiptItem) return
    const next = allocationForTarget(allocations[stableIdentity(receiptItem.id)], targetValue)
    const availableInCents = amountInCents(receiptItem.unallocated_amount)
    const outstandingInCents = amountInCents(closure.outstanding_amount)
    if (availableInCents > 0 && outstandingInCents > 0) {
      next.allocated_amount = (Math.min(availableInCents, outstandingInCents) / 100).toFixed(2)
    }
    setAllocations((current) => ({ ...current, [stableIdentity(receiptItem.id)]: next }))
    clearFieldError(`closure-${stableIdentity(receiptItem.id)}`)
    clearFieldError(`allocated-${stableIdentity(receiptItem.id)}`)
    setFocusTarget(`allocated-${stableIdentity(receiptItem.id)}`)
    setFocusAttempt((current) => current + 1)
  }

  function submitAllocation(event, receiptItem) {
    event.preventDefault()
    const values = allocations[stableIdentity(receiptItem.id)] ?? {}
    const closure = allocationClosure(values)
    // A kept selection may point to a closure that another receipt already covered.
    const selectedClosure = eligibleClosures.includes(closure) ? closure.id : ''
    if (!validateRequired([
      { name: `closure-${stableIdentity(receiptItem.id)}`, value: selectedClosure, message: 'Selecciona un cierre capturado.' },
      { name: `allocated-${stableIdentity(receiptItem.id)}`, value: values.allocated_amount, message: 'Ingresa el monto asignado.' },
    ])) return
    if (hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) <= 0) return
    setConfirmation({ type: 'allocation', receipt: receiptItem, closure, values: { ...values } })
  }

  const allSalesCaptured = (report?.closures ?? []).every((closure) => closure.sales_captured === true)
  const readinessValid = isValidReadiness(report?.readiness)
  const readinessBlockers = readinessValid ? report.readiness.blockers : [{ code: 'readiness_invalid' }]
  const readyForReview = Boolean(report) && readinessValid && report.readiness.ready_to_submit === true && readinessBlockers.length === 0
  const canReadDraft = !overdue || access?.can_read_draft === true
  const canPrepareDraft = !overdue || access?.can_prepare_draft === true
  const canSubmit = !overdue || access?.can_submit === true
  const requiresSubstituteReason = Boolean(overdue) && String(access?.submission_mode ?? '').startsWith('substitute')
  const trimmedSubstituteReason = substituteReason.trim()
  const substituteReasonReady = !requiresSubstituteReason || Boolean(trimmedSubstituteReason)
  const isEligibleForDeposit = (closure) => closure.sales_captured && !closure.no_depositado_reason && (
    requiresBackendResolution(closure, readinessBlockers) || !(hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) <= 0)
  )
  const requiresZeroCashDeclaration = (closure) => requiresBackendResolution(closure, readinessBlockers) && hasReportedAmount(closure.outstanding_amount) && Number(closure.outstanding_amount) <= 0
  const canDeclareNoDeposit = (closure) => isEligibleForDeposit(closure) && (
    (report?.receipts ?? []).length === 0 || requiresZeroCashDeclaration(closure)
  )
  const selectableCurrentClosures = (report?.closures ?? []).filter(isEligibleForDeposit)
  const eligibleClosures = [...selectableCurrentClosures, ...selectableHistoricalClosures]
  const totalPendingDepositInCents = eligibleClosures.reduce((total, closure) => total + amountInCents(closure.outstanding_amount), 0)
  const hasMeasuredPendingDeposits = eligibleClosures.some((closure) => hasReportedAmount(closure.outstanding_amount))
  const applicableReceipts = (report?.receipts ?? []).filter((item) => Number(item.unallocated_amount) > 0)
  const totalAvailableInCents = applicableReceipts.reduce((total, item) => total + amountInCents(item.unallocated_amount), 0)
  // Allocated amounts are already deducted from the backend's outstanding balances.
  const receiptCapacityInCents = Math.max(0, totalPendingDepositInCents - totalAvailableInCents)
  const canRegisterReceipt = eligibleClosures.length > 0 && (!hasMeasuredPendingDeposits || receiptCapacityInCents > 0)
  const suggestedStepNumber = !allSalesCaptured ? 1 : (readyForReview || eligibleClosures.length === 0) ? 3 : 2
  const activeStepNumber = resolvingDeposits && suggestedStepNumber === 3 ? 2 : suggestedStepNumber
  const currentClosures = report?.closures ?? []
  const capturedSalesCount = currentClosures.filter((closure) => closure.sales_captured === true).length
  const depositTargets = [...currentClosures, ...historicalClosures]
  const resolvedDepositCount = depositTargets.filter(isResolvedClosure).length
  const depositSteps = [
    { label: 'Capturar ventas', instruction: '', meta: currentClosures.length > 0 ? `${capturedSalesCount} de ${currentClosures.length}` : '' },
    { label: 'Resolver depósitos', instruction: 'Registra y asigna comprobantes, o declara los cierres sin depósito.', meta: depositTargets.length > 0 ? `${resolvedDepositCount} de ${depositTargets.length}` : '' },
    { label: 'Revisar y enviar', instruction: 'Verifica todo antes de enviar.' },
  ]
  const activeStep = depositSteps[activeStepNumber - 1]

  function updateSubstituteReason(value) {
    setSubstituteReason(value)
    if (value.trim()) clearFieldError('substitute-reason')
  }

  function validateSubstituteReason() {
    if (!requiresSubstituteReason || trimmedSubstituteReason) return true
    setSubstituteReasonTouched(true)
    setFieldErrors((current) => ({ ...current, 'substitute-reason': 'Explica el motivo del envío sustituto.' }))
    setFocusTarget('substitute-reason')
    setFocusAttempt((current) => current + 1)
    return false
  }

  function startReceiptCapture() {
    setDeclarationsOpen({})
    setReceiptFormOpen(true)
    setFocusTarget('deposited-amount')
    setFocusAttempt((current) => current + 1)
  }

  function cancelReceiptCapture() {
    setReceiptFormOpen(false)
    setFocusTarget('register-deposit')
    setFocusAttempt((current) => current + 1)
  }

  function startNoDepositDeclaration(closureId) {
    setReceiptFormOpen(false)
    setDeclarationsOpen((current) => ({ ...current, [closureId]: true }))
  }

  function cancelNoDepositDeclaration(closureId) {
    setDeclarationsOpen((current) => {
      const next = { ...current }
      delete next[closureId]
      return next
    })
  }

  function submitNoDepositado(event, closure) {
    event.preventDefault()
    if (!canDeclareNoDeposit(closure)) return
    const reason = reasons[stableIdentity(closure.id)]?.trim()
    if (!validateRequired([{ name: `no-deposit-reason-${stableIdentity(closure.id)}`, value: reason, message: 'Explica el motivo de no depositado.' }])) return
    const declare = systems ? declareSystemsNoDepositado : declareNoDepositado
    void mutate(`no-deposit-${stableIdentity(closure.id)}`, () => declare(report.id, closure.id, {
      reason,
      expected_version: report.optimistic_version,
      idempotency_key: newIdempotencyKey(),
    }))
  }

  function confirmAction() {
    if (!confirmation) return
    if (confirmation.type === 'capture') {
      const { closure, values } = confirmation
      setConfirmation(null)
      const capture = systems ? captureSystemsDepositClosure : captureDepositClosure
      void mutate(`capture-${stableIdentity(closure.id)}`, () => capture(report.id, closure.id, { ...values, expected_version: report.optimistic_version, idempotency_key: newIdempotencyKey() }))
      return
    }
    if (confirmation.type === 'allocation') {
      const { receipt: receiptItem, closure, values } = confirmation
      setConfirmation(null)
      const target = values.historical_closure_id
        ? { historical_closure_id: closure.id }
        : { closure_entry_id: overdue || systems ? String(closure.id) : Number(closure.id) }
      const allocate = systems ? allocateSystemsDepositReceipt : allocateDepositReceipt
      void mutate(`allocation-${stableIdentity(receiptItem.id)}`, () => allocate(report.id, receiptItem.id, { ...target, allocated_amount: values.allocated_amount, expected_version: report.optimistic_version, idempotency_key: newIdempotencyKey() }))
      return
    }
    setConfirmation(null)
    const submission = { expected_version: report.optimistic_version, idempotency_key: newIdempotencyKey() }
    if (requiresSubstituteReason) submission.substitute_reason = trimmedSubstituteReason
    void mutate('submit', async () => {
      const submit = systems ? submitSystemsDepositReport : submitDepositReport
      const data = await submit(report.id, submission)
      clearDraft(draftKey)
      submittedRef.current = true
      onSubmitted?.()
      return data
    })
  }

  function closeModal() {
    // The page behind still lists the deposit; refreshing earlier could unmount this message.
    if (alreadySent) onSubmitted?.()
    onClose()
  }

  // On a sent report, submission_mode belongs to whoever sent it, so the viewer's role decides.
  const overdueSubtitle = perfil?.type === 'gerente_sucursal'
    ? 'Depósito de tu sucursal'
    : 'Preparación sustitutiva autorizada'

  const footer = <>
    <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={closeModal} disabled={Boolean(saving)}>Cerrar</button>
    {report?.state === 'draft' && canReadDraft && canPrepareDraft && activeStepNumber === 3 && <button
      type="button" className="tuvet-btn tuvet-btn-secondary" disabled={Boolean(saving)}
      onClick={() => setResolvingDeposits(true)}
    >Volver a Resolver depósitos</button>}
    {report?.state === 'draft' && resolvingDeposits && activeStepNumber === 2 && suggestedStepNumber === 3 && <button
      type="button" className="tuvet-btn tuvet-btn-secondary" disabled={Boolean(saving)}
      onClick={() => setResolvingDeposits(false)}
    >Continuar a Revisar y enviar</button>}
    {report?.state !== 'submitted' && activeStepNumber === 3 && <button type="button" className="tuvet-btn" onClick={(event) => { event.currentTarget.focus(); if (readyForReview && canSubmit && validateSubstituteReason()) setConfirmation({ type: 'submit' }) }} disabled={!readyForReview || !canSubmit || !substituteReasonReady || Boolean(saving)} aria-describedby={!readyForReview ? 'deposit-submit-blockers' : undefined} aria-busy={saving === 'submit'}>{saving === 'submit' ? 'Enviando reporte…' : 'Revisar y enviar reporte'}</button>}
  </>

  return <Modal title={overdue ? 'Registrar depósito vencido' : 'Registrar depósito'} subtitle={overdue ? overdueSubtitle : tarea?.tarea?.nombre} icon="archivo" wide className="tema-analiza" onClose={closeModal} footer={footer}>
    <div className="deposit-flow">
      <div className="deposit-flow-context" aria-label="Contexto del depósito">
        <span>Fecha: <strong>{formatSpanishDate(fecha || report?.occurrence?.execution_date)}</strong></span>

        {report?.occurrence?.branch_code && <span>Sucursal: <strong>{report.occurrence.branch_code}</strong></span>}
      </div>
      <EstadoCarga loading={loading} error={error && !report ? error : ''} onRetry={recoverReport} empty={!loading && !error && report && report.closures?.length === 0} emptyText="El reporte no contiene cierres proporcionados por el servidor.">
        {error && report && <div ref={errorRef}><Aviso tipo="error">{error} <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={recoverReport} disabled={Boolean(saving)}>Actualizar reporte</button></Aviso></div>}
        {!canReadDraft && report?.state !== 'submitted' ? <Aviso tipo="warning">No tienes permiso para preparar este reporte vencido.</Aviso> : alreadySent ? <Aviso tipo="warning">{alreadySent}</Aviso> : report?.state === 'submitted' ? <Aviso tipo="success">{overdue ? 'El reporte vencido ya fue enviado y es de solo lectura.' : 'El reporte fue enviado correctamente.'}</Aviso> : <>
          <section className="deposit-readiness" aria-labelledby="deposit-readiness-title">
            <h3 id="deposit-readiness-title">Preparación del reporte</h3>
            <ol className="deposit-step-list" aria-label="Pasos para preparar el depósito">
              {depositSteps.map((step, index) => <li key={step.label} aria-current={index + 1 === activeStepNumber ? 'step' : undefined} className={index + 1 === activeStepNumber ? 'is-current' : index + 1 < activeStepNumber ? 'is-complete' : ''}><span aria-hidden="true">{index + 1 < activeStepNumber ? '✓' : index + 1}</span><span>{step.label}{step.meta && <span className="deposit-step-meta"> · {step.meta}</span>}</span></li>)}
            </ol>
            <div className={`deposit-readiness-state ${readyForReview ? 'is-ready' : ''}`} role="status">{readyForReview && activeStepNumber === 3 ? 'Listo para revisión y envío.' : <><strong>Paso activo: {activeStep.label}</strong><span>{activeStep.instruction}</span></>}</div>
            {!readyForReview && <ul id="deposit-submit-blockers" className="deposit-readiness-blockers">{readinessBlockers.map((blocker, index) => <li key={`${blocker.code}-${blocker.closure_entry_id ?? index}`}>{readinessMessage(blocker)}</li>)}</ul>}
          </section>
          {activeStepNumber === 3 && requiresSubstituteReason && <FormSection title="Envío sustituto" description="Registra el motivo autorizado para este envío.">
            <Field label="Motivo de envío sustituto" required error={substituteReasonTouched ? fieldErrors['substitute-reason'] : undefined}><input name="substitute-reason" type="text" disabled={!canSubmit} value={substituteReason} onChange={(event) => updateSubstituteReason(event.target.value)} onBlur={() => { setSubstituteReasonTouched(true); validateSubstituteReason() }} /></Field>
          </FormSection>}
          {activeStepNumber === 2 && <FormSection title="Conciliación" description="Registra el depósito una sola vez y aplícalo a los cierres pendientes.">
            <div className="deposit-reconciliation-summary">
              <div><span>Pendiente por depositar</span><strong>{hasMeasuredPendingDeposits ? formatAmount(totalPendingDepositInCents / 100) : 'Sin calcular'}</strong></div>
              <div><span>Saldo disponible en comprobantes</span><strong>{formatAmount(totalAvailableInCents / 100)}</strong></div>
            </div>
            {receiptFormOpen && canRegisterReceipt ? <form onSubmit={submitReceipt} className="deposit-flow-form deposit-reconciliation-form" noValidate>
              <Field label="Monto depositado" required hint={hasMeasuredPendingDeposits ? `Pendiente por cubrir: ${formatAmount(receiptCapacityInCents / 100)}` : undefined} error={fieldErrors['deposited-amount']}><input name="deposited-amount" type="number" min="0" max={hasMeasuredPendingDeposits ? (receiptCapacityInCents / 100).toFixed(2) : undefined} step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={receipt.deposited_amount} onChange={(event) => { setReceipt((current) => ({ ...current, deposited_amount: event.target.value })); if (event.target.value.trim()) clearFieldError('deposited-amount') }} /></Field>
              <Field label="Referencia" required error={fieldErrors['deposit-reference']}><input name="deposit-reference" type="text" disabled={!canPrepareDraft} value={receipt.reference} onChange={(event) => { setReceipt((current) => ({ ...current, reference: event.target.value })); if (event.target.value.trim()) clearFieldError('deposit-reference') }} /></Field>
              <Field label="Fecha de depósito" required error={fieldErrors['deposited-on']}><input name="deposited-on" type="date" disabled={!canPrepareDraft} value={receipt.deposited_on} onChange={(event) => { setReceipt((current) => ({ ...current, deposited_on: event.target.value })); if (event.target.value.trim()) clearFieldError('deposited-on') }} /></Field>
              <div className="deposit-reconciliation-form-actions">
                <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={cancelReceiptCapture} disabled={Boolean(saving)}>Cancelar</button>
                <button type="submit" className="tuvet-btn" disabled={!canPrepareDraft || Boolean(saving)} aria-busy={saving === 'receipt'}>{saving === 'receipt' ? 'Agregando comprobante…' : 'Agregar comprobante'}</button>
              </div>
            </form> : <div className="deposit-reconciliation-actions">
              <button type="button" name="register-deposit" className="tuvet-btn" disabled={!canPrepareDraft || Boolean(saving) || !canRegisterReceipt} onClick={startReceiptCapture}>Registrar depósito</button>
              {!canRegisterReceipt && <p className="deposit-flow-notice">El saldo de tus comprobantes ya cubre todo lo pendiente por depositar.</p>}
            </div>}
          </FormSection>}
          {activeStepNumber < 3 && <FormSection title={activeStepNumber === 1 ? 'Cierres pendientes' : 'Cierres'} description={activeStepNumber === 1 ? 'Captura las ventas de cada cierre para continuar.' : 'Resuelve cada cierre pendiente con un comprobante o una declaración.'}>
            <div className="deposit-flow-list">
              {(report?.closures ?? []).filter((closure) => activeStepNumber === 2 || !closure.sales_captured).map((closure) => {
                const preparation = closurePreparation(closure, readinessBlockers, readinessValid)
                return <article className="deposit-flow-card" key={stableIdentity(closure.id)}>
                <h3>Cierre del {formatSpanishDate(closure.closure_date)}</h3>
                {closure.sales_captured && !isPendingDeposit(closure) && <p className={`deposit-closure-status ${preparation.resolved ? 'is-resolved' : ''}`}>{preparation.status}</p>}
                {closure.sales_captured && <><p className="deposit-sales-summary">Ventas capturadas · Total: {formatReportedAmount(closure.total_sales)} · Efectivo: {formatReportedAmount(closure.cash_sales)} · Tarjeta: {formatReportedAmount(closure.card_sales)} · Otros: {formatReportedAmount(closure.other_sales)}</p>{closure.other_sales_reason && <p>Detalle de otros medios: {closure.other_sales_reason}</p>}<div className="deposit-closure-metrics"><div><span>Efectivo esperado</span><strong>{formatReportedAmount(closure.cash_sales)}</strong></div><div><span>Monto aplicado</span><strong>{formatReportedAmount(closure.deposited_amount)}</strong></div><div className="is-pending"><span>Pendiente de depósito</span><strong>{formatReportedAmount(closure.outstanding_amount)}</strong></div></div>{hasReportedAmount(closure.sales_discrepancy_amount) && Number(closure.sales_discrepancy_amount) !== 0 && <p className="deposit-sales-discrepancy-summary">Descuadre de ventas: {formatReportedAmount(closure.sales_discrepancy_amount)}</p>}{closure.sales_discrepancy_reason && <p>Explicación del descuadre: {closure.sales_discrepancy_reason}</p>}</>}
                {closure.no_depositado_reason ? <p>No depositado: {closure.no_depositado_reason}</p> : <>
                  {!closure.sales_captured &&
                  (() => {
                    const values = sales[stableIdentity(closure.id)] ?? emptySales
                    const discrepancy = salesDiscrepancy(values)
                    return <form onSubmit={(event) => submitSales(event, closure)} className="deposit-flow-form deposit-sales-form" noValidate>
                      <div className="deposit-sales-inputs">
                        <Field label="Ventas totales" required full error={fieldErrors[`total-sales-${stableIdentity(closure.id)}`]}><input name={`total-sales-${stableIdentity(closure.id)}`} type="number" min="0" step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={values.total_sales} onChange={(event) => updateSales(stableIdentity(closure.id), 'total_sales', event.target.value)} /></Field>
                         <Field label="Ventas en efectivo" required error={fieldErrors[`cash-sales-${stableIdentity(closure.id)}`]}><input name={`cash-sales-${stableIdentity(closure.id)}`} type="number" min="0" step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={values.cash_sales} onChange={(event) => updateSales(stableIdentity(closure.id), 'cash_sales', event.target.value)} /></Field>
                         <Field label="Ventas con tarjeta" required error={fieldErrors[`card-sales-${stableIdentity(closure.id)}`]}><input name={`card-sales-${stableIdentity(closure.id)}`} type="number" min="0" step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={values.card_sales} onChange={(event) => updateSales(stableIdentity(closure.id), 'card_sales', event.target.value)} /></Field>
                         <Field label="Otros" required error={fieldErrors[`other-sales-${stableIdentity(closure.id)}`]}><input name={`other-sales-${stableIdentity(closure.id)}`} type="number" min="0" step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={values.other_sales} onChange={(event) => updateSales(stableIdentity(closure.id), 'other_sales', event.target.value)} /></Field>
                       </div>
                       <Field label="Detalle de otros medios" required={Number(values.other_sales) > 0} error={fieldErrors[`other-sales-reason-${stableIdentity(closure.id)}`]}><input name={`other-sales-reason-${stableIdentity(closure.id)}`} type="text" disabled={!canPrepareDraft} value={values.other_sales_reason} onChange={(event) => updateSales(stableIdentity(closure.id), 'other_sales_reason', event.target.value)} /></Field>
                       {discrepancy ? <section className="deposit-sales-discrepancy" data-testid="sales-discrepancy-panel" aria-label="Descuadre de ventas"><Aviso tipo="warning">{`Descuadre de ventas: ${formatAmount(discrepancy)}. Las ventas totales no coinciden con efectivo, tarjeta y otros medios.`}</Aviso><p className="deposit-sales-discrepancy-calculation">{`${formatAmount(values.total_sales)} − ${formatAmount(values.cash_sales)} − ${formatAmount(values.card_sales)} − ${formatAmount(values.other_sales)} = ${formatAmount(discrepancy)} por justificar`}</p><Field label="Explicación del descuadre" required error={fieldErrors[`sales-discrepancy-reason-${stableIdentity(closure.id)}`]}><input name={`sales-discrepancy-reason-${stableIdentity(closure.id)}`} type="text" disabled={!canPrepareDraft} value={values.sales_discrepancy_reason} onChange={(event) => updateSales(stableIdentity(closure.id), 'sales_discrepancy_reason', event.target.value)} /></Field></section> : null}
                      <div className="deposit-sales-actions"><button type="submit" className="tuvet-btn" onClick={(event) => event.currentTarget.focus()} disabled={!canPrepareDraft || Boolean(saving)} aria-busy={saving === `capture-${stableIdentity(closure.id)}`}>{saving === `capture-${stableIdentity(closure.id)}` ? 'Guardando ventas…' : 'Capturar ventas'}</button></div>
                    </form>
                  })()}
                  {activeStepNumber === 2 && isEligibleForDeposit(closure) && (declarationsOpen[stableIdentity(closure.id)] ? <form onSubmit={(event) => submitNoDepositado(event, closure)} className="deposit-flow-inline" noValidate>
                    <Field label="Motivo de no depositado" required error={fieldErrors[`no-deposit-reason-${stableIdentity(closure.id)}`]}><input name={`no-deposit-reason-${stableIdentity(closure.id)}`} type="text" disabled={!canPrepareDraft} value={reasons[stableIdentity(closure.id)] ?? ''} onChange={(event) => { setReasons((current) => ({ ...current, [stableIdentity(closure.id)]: event.target.value })); if (event.target.value.trim()) clearFieldError(`no-deposit-reason-${stableIdentity(closure.id)}`) }} /></Field>
                    <div className="deposit-declaration-actions"><button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={() => cancelNoDepositDeclaration(stableIdentity(closure.id))} disabled={Boolean(saving)}>Cancelar declaración</button><button type="submit" className="tuvet-btn" disabled={!canPrepareDraft || Boolean(saving)} aria-busy={saving === `no-deposit-${stableIdentity(closure.id)}`}>{saving === `no-deposit-${stableIdentity(closure.id)}` ? 'Guardando declaración…' : 'Guardar declaración'}</button></div>
                  </form> : <div className="deposit-closure-actions">{applicableReceipts.length > 0 && <button type="button" className="tuvet-btn" disabled={!canPrepareDraft || Boolean(saving)} onClick={() => startAllocationForClosure(closure, stableIdentity(closure.id))}>Aplicar depósito</button>}{canDeclareNoDeposit(closure) && <button type="button" className="tuvet-btn tuvet-btn-secondary" disabled={!canPrepareDraft || !allSalesCaptured || Boolean(saving)} onClick={() => startNoDepositDeclaration(stableIdentity(closure.id))}>Declarar no depositado</button>}</div>)}
                </>}
              </article>})}
            </div>
          </FormSection>}
          {activeStepNumber === 2 && historicalClosures.length > 0 && <section className="deposit-historical-reconciliation" aria-labelledby="deposit-historical-reconciliation-title">
            <h3 id="deposit-historical-reconciliation-title">Conciliación de cierres pendientes</h3>
            <div className="deposit-flow-list">{historicalClosures.map((closure) => <article className="deposit-flow-card" key={stableIdentity(closure.id)}><h3>Cierre del {formatSpanishDate(closure.closure_date)}</h3><div className="deposit-pending-closure-metrics" data-testid="pending-closure-metrics" data-responsive-breakpoints="375 768 1024 1440"><div className="deposit-pending-closure-metric"><span>Efectivo del cierre</span><strong>{formatReportedAmount(closure.cash_sales)}</strong></div><div className="deposit-pending-closure-metric"><span>Monto ya aplicado</span><strong>{formatReportedAmount(closure.deposited_amount)}</strong></div><div className="deposit-pending-closure-metric"><span>Pendiente por aplicar</span><strong>{formatReportedAmount(closure.outstanding_amount)}</strong></div></div>{applicableReceipts.length > 0 && <div className="deposit-closure-actions"><button type="button" className="tuvet-btn" disabled={!canPrepareDraft || Boolean(saving)} onClick={() => startAllocationForClosure(closure, `historical:${stableIdentity(closure.id)}`)}>Aplicar depósito</button></div>}</article>)}</div>
          </section>}
          {activeStepNumber === 2 && (report?.receipts ?? []).length > 0 && <FormSection title="Comprobantes registrados" description="Consulta el saldo de cada comprobante y aplícalo a un cierre pendiente.">
            {(report?.receipts ?? []).map((receiptItem) => <article className="deposit-flow-card deposit-receipt-card" key={stableIdentity(receiptItem.id)}><header className="deposit-receipt-header"><div><h3>Comprobante {receiptItem.reference}</h3><p>{formatSpanishDate(receiptItem.deposited_on)}</p></div><strong>{formatReportedAmount(receiptItem.deposited_amount)}</strong></header><div className="deposit-closure-metrics deposit-receipt-metrics"><div><span>Monto depositado</span><strong>{formatReportedAmount(receiptItem.deposited_amount)}</strong></div>{hasReportedAmount(receiptItem.allocated_amount) && <div><span>Monto asignado</span><strong>{formatReportedAmount(receiptItem.allocated_amount)}</strong></div>}{hasReportedAmount(receiptItem.unallocated_amount) && <div className={Number(receiptItem.unallocated_amount) > 0 ? 'is-pending' : ''}><span>Disponible para asignar</span><strong>{formatReportedAmount(receiptItem.unallocated_amount)}</strong></div>}</div>{isFullyAssigned(receiptItem) && <p className="deposit-closure-status is-resolved">Completamente asignado</p>}{(receiptItem.allocations ?? []).map((allocation, index) => { const closure = allocation.historical_closure_id ? historicalClosures.find((item) => sameIdentity(item.id, allocation.historical_closure_id)) : (report?.closures ?? []).find((item) => sameIdentity(item.id, allocation.closure_entry_id)); return <p className="deposit-receipt-allocation" key={allocation.id ?? `${allocation.historical_closure_id ?? allocation.closure_entry_id}-${index}`}>Asignado al cierre {formatSpanishDate(closure?.closure_date)}: <strong>{formatReportedAmount(allocation.allocated_amount)}</strong></p> })}
              {hasReportedAmount(receiptItem.unallocated_amount) && !isFullyAssigned(receiptItem) && (selectableCurrentClosures.length > 0 || selectableHistoricalClosures.length > 0) && (() => {
                return <form onSubmit={(event) => submitAllocation(event, receiptItem)} className="deposit-flow-inline deposit-allocation-form" noValidate>
                <Field label="Cierre capturado" required error={fieldErrors[`closure-${stableIdentity(receiptItem.id)}`]}><select name={`closure-${stableIdentity(receiptItem.id)}`} disabled={!canPrepareDraft} value={(allocations[stableIdentity(receiptItem.id)] ?? {}).historical_closure_id ? `historical:${(allocations[stableIdentity(receiptItem.id)] ?? {}).historical_closure_id}` : (allocations[stableIdentity(receiptItem.id)] ?? {}).closure_entry_id ?? ''} onChange={(event) => selectAllocationTarget(receiptItem, event.target.value)}><option value="">Selecciona un cierre</option>{selectableCurrentClosures.length > 0 && <optgroup label="Cierres actuales">{selectableCurrentClosures.map((closure) => <option value={stableIdentity(closure.id)} key={stableIdentity(closure.id)}>{closureOptionLabel(closure)}</option>)}</optgroup>}{selectableHistoricalClosures.length > 0 && <optgroup label="Cierres pendientes históricos">{selectableHistoricalClosures.map((closure) => <option value={`historical:${stableIdentity(closure.id)}`} key={stableIdentity(closure.id)}>{closureOptionLabel(closure)}</option>)}</optgroup>}</select></Field>
                <div className="deposit-allocation-amount"><Field label="Monto asignado" required error={fieldErrors[`allocated-${stableIdentity(receiptItem.id)}`]}><input name={`allocated-${stableIdentity(receiptItem.id)}`} type="number" min="0" step="0.01" inputMode="decimal" disabled={!canPrepareDraft} value={(allocations[stableIdentity(receiptItem.id)] ?? {}).allocated_amount ?? ''} onChange={(event) => { setAllocations((current) => ({ ...current, [stableIdentity(receiptItem.id)]: { ...(current[stableIdentity(receiptItem.id)] ?? {}), allocated_amount: event.target.value } })); if (event.target.value.trim()) clearFieldError(`allocated-${stableIdentity(receiptItem.id)}`) }} /></Field></div>
                <div className="deposit-allocation-submit"><button type="submit" className="tuvet-btn" onClick={(event) => event.currentTarget.focus()} disabled={!canPrepareDraft || Boolean(saving)} aria-busy={saving === `allocation-${stableIdentity(receiptItem.id)}`}>Asignar comprobante</button></div>
              </form>
              })()}
            </article>)}
          </FormSection>}
          {activeStepNumber === 3 && <FormSection title="Resumen" description="Información final del reporte; el servidor conserva la decisión de envío.">
            <div className="deposit-flow-list">{(report?.closures ?? []).map((closure) => <article className="deposit-flow-card" key={stableIdentity(closure.id)}><h3>Cierre del {formatSpanishDate(closure.closure_date)}</h3><p className="deposit-closure-status">{closurePreparation(closure, readinessBlockers, readinessValid).status}</p>{closure.no_depositado_reason && <p>No depositado: {closure.no_depositado_reason}</p>}</article>)}{(report?.receipts ?? []).map((receiptItem) => <article className="deposit-flow-card" key={stableIdentity(receiptItem.id)}><h3>Comprobante {receiptItem.reference}</h3><p>{formatReportedAmount(receiptItem.deposited_amount)} · {formatSpanishDate(receiptItem.deposited_on)}</p>{isFullyAssigned(receiptItem) && <p className="deposit-closure-status is-resolved">Completamente asignado</p>}</article>)}</div>
          </FormSection>}
        </>}
      </EstadoCarga>
    </div>
    {confirmation?.type === 'capture' && <ConfirmationModal title="Confirmar captura de ventas" confirmLabel="Confirmar captura" onCancel={() => setConfirmation(null)} onConfirm={confirmAction} saving={Boolean(saving)}><p>Cierre: <strong>{formatSpanishDate(confirmation.closure.closure_date)}</strong></p><p>Ventas totales: <strong>{formatAmount(confirmation.values.total_sales)}</strong></p><p>Efectivo: <strong>{formatAmount(confirmation.values.cash_sales)}</strong></p><p>Tarjeta: <strong>{formatAmount(confirmation.values.card_sales)}</strong></p><p>Otros: <strong>{formatAmount(confirmation.values.other_sales)}</strong></p>{confirmation.values.other_sales_reason && <p>Detalle de otros medios: {confirmation.values.other_sales_reason}</p>}{confirmation.discrepancy ? <p>Descuadre: <strong>{formatAmount(confirmation.discrepancy)}</strong>. Explicación: {confirmation.values.sales_discrepancy_reason}</p> : null}<Aviso tipo="warning">Después de guardar, esta captura no podrá modificarse.</Aviso></ConfirmationModal>}
    {confirmation?.type === 'allocation' && <ConfirmationModal title="Confirmar asignación" confirmLabel="Confirmar asignación" onCancel={() => setConfirmation(null)} onConfirm={confirmAction} saving={Boolean(saving)}><p>Referencia: <strong>{confirmation.receipt.reference}</strong></p><p>Fecha: <strong>{formatSpanishDate(confirmation.receipt.deposited_on)}</strong></p><p>Monto disponible del comprobante: {formatReportedAmount(confirmation.receipt.unallocated_amount)}</p><p>Pendiente del cierre seleccionado: {formatReportedAmount(confirmation.closure?.outstanding_amount)}</p><p>Monto a asignar: {formatAmount(confirmation.values.allocated_amount)}</p><p>Cierre destino: <strong>{formatSpanishDate(confirmation.closure?.closure_date)}</strong></p><Aviso tipo="warning">Esta asignación no podrá modificarse.</Aviso></ConfirmationModal>}
    {confirmation?.type === 'submit' && <ConfirmationModal title="Revisar y enviar reporte" confirmLabel="Enviar reporte completo" onCancel={() => setConfirmation(null)} onConfirm={confirmAction} saving={Boolean(saving)}><header className="deposit-final-review-status"><h3>Listo para enviar</h3><p>Todos los comprobantes registrados fueron asignados.</p></header><section className="deposit-final-review-section" aria-labelledby="deposit-final-closures"><h3 id="deposit-final-closures">Cierres</h3><div className="deposit-final-review-cards">{(report?.closures ?? []).map((closure) => <article className="deposit-final-review-card" aria-label={`Cierre del ${formatSpanishDate(closure.closure_date)}`} key={stableIdentity(closure.id)}><h4>Cierre del {formatSpanishDate(closure.closure_date)}</h4><dl><div><dt>Monto aplicado/depositado</dt><dd>{formatReportedAmount(closure.deposited_amount)}</dd></div><div><dt>Diferencia pendiente de depósito</dt><dd>{formatReportedAmount(closure.outstanding_amount)}</dd></div></dl>{closure.no_depositado_reason && <p><strong>No depositado:</strong> {closure.no_depositado_reason}</p>}</article>)}</div></section><section className="deposit-final-review-section" aria-labelledby="deposit-final-receipts"><h3 id="deposit-final-receipts">Comprobantes</h3><div className="deposit-final-review-cards">{(report?.receipts ?? []).map((receiptItem) => <article className="deposit-final-review-card" aria-label={`Comprobante ${receiptItem.reference}`} key={stableIdentity(receiptItem.id)}><h4>Comprobante {receiptItem.reference}</h4><p>Fecha: {formatSpanishDate(receiptItem.deposited_on)}</p><dl><div><dt>Monto depositado</dt><dd>{formatReportedAmount(receiptItem.deposited_amount)}</dd></div><div><dt>Monto asignado</dt><dd>{formatReportedAmount(receiptItem.allocated_amount)}</dd></div><div><dt>Monto disponible</dt><dd>{formatReportedAmount(receiptItem.unallocated_amount)}</dd></div></dl></article>)}</div></section><Aviso tipo="warning">El envío del reporte es definitivo.</Aviso></ConfirmationModal>}
  </Modal>
}
