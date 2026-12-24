import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminMaestroRoute, AlmuerzosRoute, AusenciasAreaRoute, CalendarioAreaRoute, CapabilityRoute, DepositHistoryRoute, DepositosPendientesRoute, GOAreaPerformanceHistoryRoute, GerentesOperacionesRoute, MisTareasRoute, MonthlyPerformanceCorrectionsRoute, OperationalAlertsRoute, OrganizacionRoute, OverdueDepositsEntry, OverdueDepositsRoute, PendientesRoute, PerformanceHistoryRoute, PlantillasAreaRoute, RendimientoRoute, SystemsOnlyRoute } from './App'
import Layout from './components/Layout/Layout'

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }))

vi.mock('./features/auth/context/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth,
}))
vi.mock('./features/apariencia/AparienciaContext', () => ({
  AparienciaProvider: ({ children }) => children,
  useApariencia: () => ({}),
}))
vi.mock('./features/operacion/pages/GSOverdueDepositsPage', () => ({ default: () => <p>Página de vencidos GS</p> }))
vi.mock('./features/operacion/pages/OverdueDepositsPage', () => ({ default: () => <p>Página de vencidos GA</p> }))
vi.mock('./features/trabajosCampo/services/trabajosCampoService', () => ({ getTrabajosCampo: vi.fn().mockResolvedValue({ results: [] }) }))
vi.mock('./features/vacacionesProgramadas/services/vacacionesProgramadasService', () => ({ getSolicitudesVacacion: vi.fn().mockResolvedValue({ results: [] }) }))

function renderMisTareasRoute() {
  render(
    <MemoryRouter initialEntries={['/mis-tareas']}>
      <Routes>
        <Route path="/" element={<p>Inicio</p>} />
        <Route path="/mis-tareas" element={<MisTareasRoute><p>Mis tareas autorizadas</p></MisTareasRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

function renderMisTareasV2Route() {
  render(
    <MemoryRouter initialEntries={['/mis-tareas-v2']}>
      <Routes>
        <Route path="/" element={<p>Inicio</p>} />
        <Route path="/mis-tareas-v2" element={<MisTareasRoute><p>Mis tareas V2 autorizadas</p></MisTareasRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('MisTareasRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it('redirects a Systems account without the capability', async () => {
    useAuth.mockReturnValue({ perfil: { es_cuenta_sistemas: true, can_access_my_tasks: false } })
    renderMisTareasRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Mis tareas autorizadas')).not.toBeInTheDocument()
  })

  it.each([
    ['a branch manager', { type: 'gerente_sucursal', can_access_my_tasks: true }],
    ['a non-Systems master admin', { es_admin_maestro: true, es_cuenta_sistemas: false, can_access_my_tasks: true }],
  ])('allows %s when the capability is granted', (_, perfil) => {
    useAuth.mockReturnValue({ perfil })
    renderMisTareasRoute()

    expect(screen.getByText('Mis tareas autorizadas')).toBeInTheDocument()
  })

  it('redirects a Systems account even when an obsolete profile grants the capability', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true, can_access_my_tasks: true } })
    renderMisTareasRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('PendientesRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GS', { type: 'gerente_sucursal' }, true],
    ['GA', { type: 'gerente_area' }, true],
    ['Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, true],
    ['Admin Master', { type: 'admin_master' }, true],
    ['GO', { type: 'gerente_operaciones' }, false],
  ])('uses the shared pending-request capability for %s', async (_role, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/solicitudes-pendientes']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/solicitudes-pendientes" element={<PendientesRoute><p>Solicitudes autorizadas</p></PendientesRoute>} /></Routes></MemoryRouter>)

    if (admitted) expect(screen.getByText('Solicitudes autorizadas')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('Sistemas-only routes', () => {
  beforeEach(() => useAuth.mockReset())

  it('allows an active Systems account to manage operations managers', () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true } })
    render(
      <MemoryRouter initialEntries={['/gerentes-operaciones']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/gerentes-operaciones" element={<GerentesOperacionesRoute><p>Gestión GO</p></GerentesOperacionesRoute>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Gestión GO')).toBeInTheDocument()
  })

  it.each([
    ['an Admin Master', { es_admin_maestro: true, activo: true, habilitado: true }],
    ['a non-Systems actor', { type: 'gerente_operaciones', activo: true, habilitado: true }],
    ['a disabled Systems account', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: false }],
    ['an inactive Systems account', { type: 'sistemas', es_cuenta_sistemas: true, activo: false, habilitado: true }],
  ])('blocks %s from Admin Master assignments', async (_actor, perfil) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/admin-master-asignaciones']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/admin-master-asignaciones" element={<SystemsOnlyRoute><p>Asignaciones autorizadas</p></SystemsOnlyRoute>} /></Routes></MemoryRouter>)
    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Asignaciones autorizadas')).not.toBeInTheDocument()
  })

  it('allows an active enabled Systems account to access Admin Master assignments', () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true } })
    render(<MemoryRouter initialEntries={['/admin-master-asignaciones']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/admin-master-asignaciones" element={<SystemsOnlyRoute><p>Asignaciones autorizadas</p></SystemsOnlyRoute>} /></Routes></MemoryRouter>)

    expect(screen.getByText('Asignaciones autorizadas')).toBeInTheDocument()
  })

  it.each([
    ['GA', { type: 'gerente_area', activo: true, habilitado: true }, false],
    ['reassigned GA', { type: 'gerente_area', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
    ['GO', { type: 'gerente_operaciones', activo: true, habilitado: true }, false],
    ['Admin Master', { type: 'admin_master', activo: true, habilitado: true }, false],
    ['Master Admin', { es_admin_maestro: true, activo: true, habilitado: true }, false],
    ['GS', { type: 'gerente_sucursal', activo: true, habilitado: true }, false],
    ['inactive Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: false, habilitado: true }, false],
    ['disabled Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: false }, false],
    ['active enabled Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, true],
  ])('allows operational alerts only for %s', async (_actor, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/alertas-operativas']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/alertas-operativas" element={<OperationalAlertsRoute><p>Alertas autorizadas</p></OperationalAlertsRoute>} /></Routes></MemoryRouter>)

    if (admitted) expect(screen.getByText('Alertas autorizadas')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })

  it('blocks lunch for a Systems account that was previously a GA', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true } })
    render(
      <MemoryRouter initialEntries={['/almuerzos']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/almuerzos" element={<AlmuerzosRoute><p>Almuerzo autorizado</p></AlmuerzosRoute>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Almuerzo autorizado')).not.toBeInTheDocument()
  })
})

describe('PerformanceHistoryRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GA', { type: 'gerente_area', activo: true, habilitado: true }, false],
    ['reassigned GA', { type: 'gerente_area', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['GO', { type: 'gerente_operaciones', activo: true, habilitado: true }, false],
    ['Admin Master', { type: 'admin_master', activo: true, habilitado: true }, false],
    ['Master Admin', { es_admin_maestro: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['GS', { type: 'gerente_sucursal', activo: true, habilitado: true }, false],
    ['inactive Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: false, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['disabled Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: false, capabilities: { has_global_scope: true } }, false],
    ['flag-only Systems', { es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['role-mismatched Systems', { type: 'admin_master', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['non-global Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
    ['active global Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, true],
  ])('admits only %s', async (_name, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/historial-rendimiento-mensual']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/historial-rendimiento-mensual" element={<PerformanceHistoryRoute><p>Historial autorizado</p></PerformanceHistoryRoute>} /></Routes></MemoryRouter>)
    if (admitted) expect(screen.getByText('Historial autorizado')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('GOAreaPerformanceHistoryRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['active enabled GO', { type: 'gerente_operaciones', activo: true, habilitado: true }, true],
    ['GA', { type: 'gerente_area', activo: true, habilitado: true }, false],
    ['reassigned GA', { type: 'gerente_area', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
    ['Admin Master', { type: 'admin_master', activo: true, habilitado: true }, false],
    ['Master Admin', { es_admin_maestro: true, activo: true, habilitado: true }, false],
    ['GS', { type: 'gerente_sucursal', activo: true, habilitado: true }, false],
    ['Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
    ['inactive GO', { type: 'gerente_operaciones', activo: false, habilitado: true }, false],
    ['disabled GO', { type: 'gerente_operaciones', activo: true, habilitado: false }, false],
  ])('admits only %s', async (_name, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/historial-rendimiento-go']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/historial-rendimiento-go" element={<GOAreaPerformanceHistoryRoute><p>Historial GO autorizado</p></GOAreaPerformanceHistoryRoute>} /></Routes></MemoryRouter>)
    if (admitted) expect(screen.getByText('Historial GO autorizado')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('MonthlyPerformanceCorrectionsRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['current GA', { type: 'gerente_area', activo: true, habilitado: true }, false],
    ['reassigned GA', { type: 'gerente_area', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['GO', { type: 'gerente_operaciones', activo: true, habilitado: true }, false],
    ['Admin Master', { type: 'admin_master', activo: true, habilitado: true }, false],
    ['Master Admin', { es_admin_maestro: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['GS', { type: 'gerente_sucursal', activo: true, habilitado: true }, false],
    ['inactive Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: false, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['disabled Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: false, capabilities: { has_global_scope: true } }, false],
    ['flag-only Systems', { es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['role-mismatched Systems', { type: 'admin_master', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, false],
    ['non-global Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
    ['active enabled role-matched global Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true, capabilities: { has_global_scope: true } }, true],
  ])('admits correction management only for %s', async (_actor, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/correcciones-rendimiento-mensual']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/correcciones-rendimiento-mensual" element={<MonthlyPerformanceCorrectionsRoute><p>Correcciones autorizadas</p></MonthlyPerformanceCorrectionsRoute>} /></Routes></MemoryRouter>)

    if (admitted) expect(screen.getByText('Correcciones autorizadas')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('CapabilityRoute', () => {
  beforeEach(() => useAuth.mockReset())

  const managedModules = [
    ['Sucursales', 'canManageBranches', 'manage_branches'],
    ['Usuarios', 'canManageUsers', 'manage_users'],
    ['Plantillas', 'canManageTemplates', 'manage_templates'],
    ['Situaciones especiales', 'canManageSpecialSituations', 'manage_special_situations'],
    ['Dashboard', 'canAccessOperationalDashboard', 'access_operational_dashboard'],
    ['Reportes', 'canAccessPerformanceReports', 'access_performance_reports'],
  ]

  function renderCapabilityRoute(capability) {
    render(
      <MemoryRouter initialEntries={['/modulo']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/modulo" element={<CapabilityRoute capability={capability}><p>Módulo autorizado</p></CapabilityRoute>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it.each(managedModules)('allows %s when its capability is granted', (_, capability, profileCapability) => {
    useAuth.mockReturnValue({ perfil: { capabilities: { [profileCapability]: true } } })
    renderCapabilityRoute(capability)

    expect(screen.getByText('Módulo autorizado')).toBeInTheDocument()
  })

  it.each(managedModules)('denies %s by default when its capability is absent', async (_, capability) => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: false } })
    renderCapabilityRoute(capability)

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Módulo autorizado')).not.toBeInTheDocument()
  })
})

describe('DepositosPendientesRoute', () => {
  function renderDepositosPendientesRoute() {
    render(
      <MemoryRouter initialEntries={['/depositospendientes']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/depositospendientes" element={<DepositosPendientesRoute><p>Depósitos autorizados</p></DepositosPendientesRoute>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  beforeEach(() => useAuth.mockReset())

  it('allows only an area manager', () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_area' } })
    renderDepositosPendientesRoute()

    expect(screen.getByText('Depósitos autorizados')).toBeInTheDocument()
  })

  it.each([
    { type: 'gerente_sucursal' },
    { type: 'gerente_operaciones' },
    { es_admin_maestro: true },
  ])('redirects other profiles to home', async (perfil) => {
    useAuth.mockReturnValue({ perfil })
    renderDepositosPendientesRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Depósitos autorizados')).not.toBeInTheDocument()
  })
})

describe('OverdueDepositsRoute and navigation', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GA', { type: 'gerente_area' }, true],
    ['Admin Master', { type: 'admin_master' }, true],
    ['GS', { type: 'gerente_sucursal' }, true],
    ['GO', { type: 'gerente_operaciones' }, false],
    ['Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, false],
  ])('admits only %s to the operational overdue route', async (_role, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/depositos-vencidos']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/depositos-vencidos" element={<OverdueDepositsRoute><p>Depósitos vencidos autorizados</p></OverdueDepositsRoute>} /></Routes></MemoryRouter>)

    if (admitted) expect(screen.getByText('Depósitos vencidos autorizados')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })

  it.each([
    ['GA', { type: 'gerente_area', nombre: 'GA' }, true],
    ['Admin Master', { type: 'admin_master', nombre: 'AM' }, true],
    ['GS', { type: 'gerente_sucursal', nombre: 'GS' }, true],
    ['GO', { type: 'gerente_operaciones', nombre: 'GO' }, false],
  ])('shows the dedicated navigation entry only to %s when admitted', (_role, perfil, visible) => {
    useAuth.mockReturnValue({ perfil, logout: vi.fn() })
    render(<MemoryRouter><Layout /></MemoryRouter>)

    const entry = screen.queryByRole('link', { name: 'Depósitos vencidos' })
    if (visible) expect(entry).toHaveAttribute('href', '/depositos-vencidos')
    else expect(entry).not.toBeInTheDocument()
  })

  it.each([
    ['GS', 'gerente_sucursal', 'Página de vencidos GS'],
    ['GA', 'gerente_area', 'Página de vencidos GA'],
    ['Admin Master', 'admin_master', 'Página de vencidos GA'],
  ])('gives %s its own overdue page', (_role, type, page) => {
    useAuth.mockReturnValue({ perfil: { type } })
    render(<OverdueDepositsEntry />)
    expect(screen.getByText(page)).toBeInTheDocument()
  })
})

describe('DepositHistoryRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GA', { type: 'gerente_area' }],
    ['GO', { type: 'gerente_operaciones' }],
    ['Admin Master', { type: 'admin_master' }],
  ])('allows %s to consult deposit history', async (_role, perfil) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/analitica/historial-depositos']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/analitica/historial-depositos" element={<DepositHistoryRoute><p>Historial autorizado</p></DepositHistoryRoute>} /></Routes></MemoryRouter>)
    expect(screen.getByText('Historial autorizado')).toBeInTheDocument()
  })

  it('redirects GS to home', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_sucursal' } })
    render(<MemoryRouter initialEntries={['/analitica/historial-depositos']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/analitica/historial-depositos" element={<DepositHistoryRoute><p>Historial autorizado</p></DepositHistoryRoute>} /></Routes></MemoryRouter>)
    expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})

describe('Deposit history navigation', () => {
  beforeEach(() => useAuth.mockReset())

  it('shows the analytics entry to GA, GO, and Admin Master, but not GS', () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_area', nombre: 'GA' }, logout: vi.fn() })
    const { rerender } = render(<MemoryRouter><Layout /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /Historial de depósitos/i })).toHaveAttribute('href', '/analitica/historial-depositos')

    useAuth.mockReturnValue({ perfil: { type: 'admin_master', nombre: 'AM' }, logout: vi.fn() })
    rerender(<MemoryRouter><Layout /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /Historial de depósitos/i })).toHaveAttribute('href', '/analitica/historial-depositos')

    useAuth.mockReturnValue({ perfil: { type: 'gerente_operaciones', nombre: 'GO' }, logout: vi.fn() })
    rerender(<MemoryRouter><Layout /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /Historial de depósitos/i })).toHaveAttribute('href', '/analitica/historial-depositos')

    useAuth.mockReturnValue({ perfil: { type: 'gerente_sucursal', nombre: 'GS' }, logout: vi.fn() })
    rerender(<MemoryRouter><Layout /></MemoryRouter>)
    expect(screen.queryByRole('link', { name: /Historial de depósitos/i })).not.toBeInTheDocument()
  })
})

describe('CalendarioAreaRoute', () => {
  function renderCalendarioAreaRoute() {
    render(
      <MemoryRouter initialEntries={['/calendario-area']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/calendario-area" element={<CalendarioAreaRoute><p>Calendario autorizado</p></CalendarioAreaRoute>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  beforeEach(() => useAuth.mockReset())

  it('allows only an area manager', () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_area' } })
    renderCalendarioAreaRoute()

    expect(screen.getByText('Calendario autorizado')).toBeInTheDocument()
  })

  it('redirects other profiles to home', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_sucursal' } })
    renderCalendarioAreaRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
     expect(screen.queryByText('Calendario autorizado')).not.toBeInTheDocument()
  })
})

describe('AusenciasAreaRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GA', { type: 'gerente_area' }, true],
    ['GO', { type: 'gerente_operaciones', activo: true, habilitado: true }, true],
    ['active Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }, true],
    ['plain Admin Master', { type: 'admin_master' }, true],
    ['global Admin Master', { es_admin_maestro: true }, true],
    ['GS', { type: 'gerente_sucursal' }, false],
    ['inactive Systems', { type: 'sistemas', es_cuenta_sistemas: true, activo: false, habilitado: true }, false],
  ])('uses the same area-absence capability for %s', async (_role, perfil, admitted) => {
    useAuth.mockReturnValue({ perfil })
    render(<MemoryRouter initialEntries={['/ausencias-area']}><Routes><Route path="/" element={<p>Inicio</p>} /><Route path="/ausencias-area" element={<AusenciasAreaRoute><p>Ausencias autorizadas</p></AusenciasAreaRoute>} /></Routes></MemoryRouter>)

    if (admitted) expect(screen.getByText('Ausencias autorizadas')).toBeInTheDocument()
    else expect(await screen.findByText('Inicio')).toBeInTheDocument()
  })
})
describe('RendimientoRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it.each([
    ['GA', { type: 'gerente_area' }],
    ['GS', { type: 'gerente_sucursal' }],
    ['Sistemas+Admin Maestro con scope global', { type: 'sistemas', capabilities: { has_global_scope: true } }],
  ])('permite consultar rendimiento al %s', (_nombre, perfil) => {
    useAuth.mockReturnValue({ perfil })
    render(
      <MemoryRouter initialEntries={['/rendimiento?id_usuario=27']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/rendimiento" element={<RendimientoRoute><p>Detalle permitido</p></RendimientoRoute>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Detalle permitido')).toBeInTheDocument()
  })

  it('rechaza perfiles sin acceso al rendimiento', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas' } })
    render(
      <MemoryRouter initialEntries={['/rendimiento?id_usuario=27']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/rendimiento" element={<RendimientoRoute><p>Detalle permitido</p></RendimientoRoute>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Detalle permitido')).not.toBeInTheDocument()
  })
})

describe('AdminMaestroRoute', () => {
  beforeEach(() => useAuth.mockReset())

  it('permite la analítica al administrador maestro', () => {
    useAuth.mockReturnValue({ perfil: { es_admin_maestro: true } })
    render(<MemoryRouter><AdminMaestroRoute><p>Analítica de guardias</p></AdminMaestroRoute></MemoryRouter>)
    expect(screen.getByText('Analítica de guardias')).toBeInTheDocument()
  })

  it.each([
    ['GA', { type: 'gerente_area' }],
    ['GS', { type: 'gerente_sucursal' }],
  ])('redirige al %s', async (_nombre, perfil) => {
    useAuth.mockReturnValue({ perfil })
    render(
      <MemoryRouter initialEntries={['/analitica/revisiones-guardia']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/analitica/revisiones-guardia" element={<AdminMaestroRoute><p>Analítica de guardias</p></AdminMaestroRoute>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Analítica de guardias')).not.toBeInTheDocument()
  })
})

describe('OrganizacionRoute', () => {
  beforeEach(() => useAuth.mockReset())

  function renderOrganizacionRoute() {
    render(
      <MemoryRouter initialEntries={['/organizacion']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/organizacion" element={<OrganizacionRoute><p>Organización autorizada</p></OrganizacionRoute>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('allows an active enabled Systems account', () => {
    useAuth.mockReturnValue({ perfil: { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true } })
    renderOrganizacionRoute()

    expect(screen.getByText('Organización autorizada')).toBeInTheDocument()
  })

  it.each([
    ['an operations manager', { type: 'gerente_operaciones', activo: true, habilitado: true }],
    ['a non-Systems master admin', { es_admin_maestro: true, activo: true, habilitado: true }],
    ['a disabled Systems account', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: false }],
  ])('redirects %s to home', async (_, perfil) => {
    useAuth.mockReturnValue({ perfil })
    renderOrganizacionRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Organización autorizada')).not.toBeInTheDocument()
  })
})

describe('MisTareasV2Route', () => {
  beforeEach(() => useAuth.mockReset())

  it('uses the same capability gate as MisTareasRoute', async () => {
    useAuth.mockReturnValue({ perfil: { es_cuenta_sistemas: true, can_access_my_tasks: false } })
    renderMisTareasV2Route()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Mis tareas V2 autorizadas')).not.toBeInTheDocument()
  })

  it('allows a branch manager when the capability is granted', () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_sucursal', can_access_my_tasks: true } })
    renderMisTareasV2Route()

    expect(screen.getByText('Mis tareas V2 autorizadas')).toBeInTheDocument()
  })
})

describe('PlantillasAreaRoute', () => {
  beforeEach(() => useAuth.mockReset())

  function renderPlantillasAreaRoute() {
    render(
      <MemoryRouter initialEntries={['/plantillas-area']}>
        <Routes>
          <Route path="/" element={<p>Inicio</p>} />
          <Route path="/plantillas-area" element={<PlantillasAreaRoute><p>Plantillas de área autorizadas</p></PlantillasAreaRoute>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it.each([
    ['una cuenta activa de Sistemas', { type: 'sistemas', es_cuenta_sistemas: true, activo: true, habilitado: true }],
    ['un administrador maestro', { es_admin_maestro: true }],
  ])('permite el acceso a %s', (_, perfil) => {
    useAuth.mockReturnValue({ perfil })
    renderPlantillasAreaRoute()

    expect(screen.getByText('Plantillas de área autorizadas')).toBeInTheDocument()
  })

  it('redirige a un perfil no autorizado', async () => {
    useAuth.mockReturnValue({ perfil: { type: 'gerente_area' } })
    renderPlantillasAreaRoute()

    expect(await screen.findByText('Inicio')).toBeInTheDocument()
    expect(screen.queryByText('Plantillas de área autorizadas')).not.toBeInTheDocument()
  })
})
