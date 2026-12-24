import { useCallback, useEffect, useState } from 'react'
import { Aviso, EstadoCarga, PageHeader } from '../../tuvet/components/TuvetUi'
import { DepositDemoModal } from '../components/DepositDemoModal'
import { getDepositCompliance, openOverdueDepositReport } from '../services/depositService'
import { formatExecutionDate } from './overdueDepositDate'
import './OverdueDepositsPage.css'

const LOAD_ERROR = 'No fue posible cargar los depósitos vencidos.'

function isValidItem(item) {
  return Boolean(item) && typeof item.id === 'string' && item.id !== ''
    && typeof item.branch_name === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(item.execution_date ?? '')
    && typeof item.can_prepare === 'boolean'
}

// `branches` also carries ordinary overdue deposits, which a GS must not see here.
function depositsFrom(response) {
  const items = response?.gs_overdue_deposits
  if (!Array.isArray(items) || !items.every(isValidItem)) throw new Error('Invalid GS overdue deposits')
  return items
}

export default function GSOverdueDepositsPage() {
  const [deposits, setDeposits] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [openingId, setOpeningId] = useState(null)
  const [selected, setSelected] = useState(null)

  const refresh = useCallback(async () => {
    try {
      setDeposits(depositsFrom(await getDepositCompliance()))
      setError(null)
    } catch {
      setError({ message: LOAD_ERROR, action: 'Reintentar' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void Promise.resolve().then(refresh) }, [refresh])

  function reload() {
    setLoading(true)
    setError(null)
    void refresh()
  }

  async function openDeposit(item) {
    setOpeningId(item.id)
    setError(null)
    try {
      const { report, access } = await openOverdueDepositReport(item.id)
      setSelected({ obligationId: item.id, report, access })
    } catch (requestError) {
      setError(requestError?.status === 404
        ? { message: 'Este depósito ya no está disponible para ti.', action: 'Actualizar lista' }
        : { message: 'No fue posible preparar el depósito vencido.', action: 'Actualizar lista' })
    } finally {
      setOpeningId(null)
    }
  }

  function closeDeposit() {
    setSelected(null)
    void refresh()
  }

  return <main className="tema-analiza tuvet-page overdue-deposits-page">
    <PageHeader title="Depósitos vencidos" description="Depósitos vencidos de tu sucursal que puedes enviar." />
    <div className="overdue-deposits-page__content">
      {error && !loading && <Aviso tipo="error">{error.message} <button type="button" className="tuvet-btn tuvet-btn-secondary" onClick={reload}>{error.action}</button></Aviso>}
      <EstadoCarga loading={loading} error="" onRetry={reload} empty={!loading && !error && deposits.length === 0} emptyText="No tienes depósitos vencidos para preparar.">
        <section className="overdue-deposits-page__list" aria-label="Depósitos vencidos de tu sucursal">
          {deposits.map((item) => {
            const date = formatExecutionDate(item.execution_date)
            return <article className="overdue-deposits-page__row" key={item.id}>
              <div>
                <h2>{item.branch_name}</h2>
                <p>Depósito del {date}</p>
                {!item.can_prepare && <p>No puedes prepararlo en este momento.</p>}
              </div>
              {item.can_prepare && <button type="button" className="tuvet-btn" aria-label={`Preparar depósito vencido de ${item.branch_name} del ${date}`} disabled={openingId !== null} onClick={() => openDeposit(item)}>
                {openingId === item.id ? 'Preparando reporte…' : 'Preparar depósito'}
              </button>}
            </article>
          })}
        </section>
      </EstadoCarga>
    </div>
    {selected && <DepositDemoModal overdue={selected} onClose={closeDeposit} onSubmitted={() => { void refresh() }} />}
  </main>
}
