// Test fixtures: Django-signed tokens whose timestamp and signature change on every response.
export function signedToken(payload, revision) {
  const body = btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return `${body}:1xgl${String(revision).padStart(2, '0')}:${String(revision % 10).repeat(43)}`
}

const DATES = ['2026-10-31', '2026-11-01']

export function closure(revision, index, overrides = {}) {
  return {
    id: signedToken({ entry: 70 + index }, revision), closure_date: DATES[index], sales_captured: false,
    total_sales: null, cash_sales: null, card_sales: null, other_sales: null,
    deposited_amount: null, outstanding_amount: null, no_depositado_reason: null, ...overrides,
  }
}

export function capturedClosure(revision, index, overrides = {}) {
  return closure(revision, index, {
    sales_captured: true, total_sales: '100.00', cash_sales: '100.00', card_sales: '0.00', other_sales: '0.00',
    deposited_amount: '0.00', outstanding_amount: '100.00', ...overrides,
  })
}

export function receiptItem(revision, id, overrides = {}) {
  return {
    id: signedToken({ receipt: id }, revision), reference: `REF-${id}`, deposited_amount: '60.00',
    allocated_amount: '0.00', unallocated_amount: '60.00', deposited_on: '2026-11-03', allocations: [], ...overrides,
  }
}

export function overdueReport(revision, overrides = {}) {
  return {
    id: signedToken({ report: 9 }, revision), state: 'draft', optimistic_version: revision,
    occurrence: { execution_date: '2026-11-02', scheduled_shift: 'manana', branch_code: 'NORTE' },
    closures: [closure(revision, 0), closure(revision, 1)], historical_pending_closures: [], receipts: [],
    readiness: { ready_to_submit: false, blockers: [{ code: 'closure_sales_missing', closure_date: DATES[1] }] },
    submission: null, ...overrides,
  }
}
