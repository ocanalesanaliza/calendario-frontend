import { useCallback, useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { getOrganizationContext } from '../../../services/organizationContext'
import { InventoryEvidence, DepositEvidence } from '../../goStructuredEvidence/pages/GOEvidencePage'
import { EstadoCarga, PageHeader } from '../../tuvet/components/TuvetUi'
import { getSystemsEvidence } from '../services/systemsEvidenceService'

export default function SystemsEvidencePage({ kind }) {
  const { reference } = useParams()
  const { search } = useLocation()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const matchesContext = useCallback(() => {
    const params = new URLSearchParams(search)
    const context = getOrganizationContext()
    return Boolean(context && String(context.company_id) === params.get('company_id') && String(context.country_id) === params.get('country_id'))
  }, [search])

  useEffect(() => {
    let active = true
    const params = new URLSearchParams(search)
    const scope = { areaId: params.get('area_id'), responsibilityId: params.get('responsibility_id'), month: params.get('month') }
    function contextChanged() {
      if (!matchesContext()) {
        active = false
        setData(null); setLoading(false); setError('El contexto de empresa o país no coincide con la consulta original.')
      }
    }
    window.addEventListener('focus', contextChanged)
    window.addEventListener('storage', contextChanged)
    document.addEventListener('visibilitychange', contextChanged)
    async function load() {
      setData(null); setLoading(true); setError('')
      if (!matchesContext() || !/^[1-9]\d*$/.test(scope.areaId ?? '') || !/^[1-9]\d*$/.test(scope.responsibilityId ?? '') || !/^\d{4}-(0[1-9]|1[0-2])$/.test(scope.month ?? '') || !reference || /^(?:[a-z][a-z\d+.-]*:|[/\\]{1,2})/i.test(reference)) {
        setLoading(false); setError('La referencia o el contexto de la consulta no son válidos.')
        return
      }
      try {
        const result = await getSystemsEvidence(scope, reference)
        if (!active) return
        if (!matchesContext()) { contextChanged(); return }
        if (result?.type !== (kind === 'inventory' ? 'inventory_area' : 'deposit_review') || !result?.[kind]) throw new Error('unsupported type')
        setData(result[kind])
      } catch (requestError) {
        if (!active) return
        if (!matchesContext()) { contextChanged(); return }
        setError(requestError?.status === 403 ? 'No tienes autorización para consultar esta evidencia.' : 'No fue posible cargar la evidencia solicitada.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
      window.removeEventListener('focus', contextChanged)
      window.removeEventListener('storage', contextChanged)
      document.removeEventListener('visibilitychange', contextChanged)
    }
  }, [search, reference, kind, attempt, matchesContext])

  const title = kind === 'inventory' ? 'Evidencia de inventario de área' : 'Evidencia de revisión de depósitos'
  return <main className="tema-analiza tuvet-page go-structured-evidence"><PageHeader title={title} description="Consulta Systems de solo lectura." /><EstadoCarga loading={loading} error={error} onRetry={() => setAttempt((value) => value + 1)} empty={!loading && !error && !data} emptyText="No hay evidencia disponible para esta referencia.">{data && <section className="go-structured-evidence__content" aria-label={title}>{kind === 'inventory' ? <InventoryEvidence detail={data} /> : <DepositEvidence detail={data} />}</section>}</EstadoCarga></main>
}
