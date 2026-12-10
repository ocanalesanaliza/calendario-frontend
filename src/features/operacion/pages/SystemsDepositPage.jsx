import { useEffect, useState } from 'react'
import { getOrganizationContext } from '../../../services/organizationContext'
import { Aviso, EstadoCarga, PageHeader } from '../../tuvet/components/TuvetUi'
import { DepositDemoModal } from '../components/DepositDemoModal'
import { getSystemsDepositBranches, openSystemsDepositReport } from '../services/depositService'

function openError(error) {
  if (error?.detail === 'deposit_cutoff_reached') return 'El registro de hoy cerró a las 21:00.'
  if (error?.detail === 'deposit_already_submitted') return 'El depósito de esta sucursal ya fue enviado.'
  if (error?.detail === 'deposit_attribution_ambiguous') return 'No se pudo determinar con seguridad el gerente responsable.'
  if (error?.detail === 'deposit_schedule_unavailable') return 'No hay una tarea de depósito disponible para esta sucursal.'
  if (error?.detail === 'systems_deposit_not_available') return 'Esta situación todavía no admite preparación desde Systems.'
  return 'No fue posible abrir el depósito de esta sucursal.'
}

export default function SystemsDepositPage() {
  const hasContext = Boolean(getOrganizationContext())
  const [branches, setBranches] = useState([])
  const [branchId, setBranchId] = useState('')
  const [loading, setLoading] = useState(hasContext)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    if (!hasContext) return undefined
    let cancelled = false
    getSystemsDepositBranches().then((data) => {
      if (!cancelled) setBranches(data?.results ?? [])
    }).catch(() => {
      if (!cancelled) setError('No fue posible cargar las sucursales.')
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [hasContext])

  async function openDeposit(event) {
    event.preventDefault()
    if (!branchId || opening) return
    setOpening(true)
    setError('')
    try {
      const result = await openSystemsDepositReport(Number(branchId))
      if (!result?.report) throw new Error('missing_report')
      setSelected({ branchId: Number(branchId), report: result.report })
    } catch (requestError) {
      setError(openError(requestError))
    } finally {
      setOpening(false)
    }
  }

  return <main className="tema-analiza tuvet-page">
    <PageHeader title="Depósito del día" description="Selecciona la sucursal para preparar el depósito de hoy." />
    {!hasContext ? <Aviso tipo="warning">Selecciona una empresa y un país antes de continuar.</Aviso> : <>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <EstadoCarga loading={loading} error="" empty={!loading && !error && branches.length === 0} emptyText="No hay sucursales disponibles.">
        <form onSubmit={openDeposit}>
          <label htmlFor="systems-deposit-branch">Sucursal</label>
          <select id="systems-deposit-branch" value={branchId} onChange={(event) => setBranchId(event.target.value)} required disabled={opening}>
            <option value="">Selecciona una sucursal</option>
            {branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.codigo} — {branch.nombre}</option>)}
          </select>
          <button type="submit" className="tuvet-btn" disabled={!branchId || opening}>{opening ? 'Abriendo…' : 'Abrir depósito'}</button>
        </form>
      </EstadoCarga>
    </>}
    {selected && <DepositDemoModal systems={selected} onClose={() => setSelected(null)} />}
  </main>
}
