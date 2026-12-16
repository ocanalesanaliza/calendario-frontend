import { describe, expect, it } from 'vitest'
import { applyInventoryGridRowUpdate, filterBranchInventoryGridRows, filterInventoryGridRows, getInventoryEditCellTarget, getInventoryEditCellTargetAfterCommit, inventoryPreviewErrorMessage, isBranchInventoryPhysicalStockValid, isInventoryExpirationDateValid, isInventoryPhysicalStockValid, toBranchInventoryGridRow, toInventoryGridRows } from './inventoryGrid'

const counts = [
  { product: { code: 'A-1', product: 'Arroz', cost: 12.5, systemStock: 8 }, physicalStock: '6', expirationDate: '2026-12-31' },
  { product: { code: 'B-2', product: 'Frijoles', cost: 10, systemStock: 3 }, physicalStock: '', expirationDate: '' },
  { product: { code: 'C-3', product: 'Harina', cost: 8, systemStock: 5 }, physicalStock: '7', expirationDate: '2026-12-31' },
]

describe('inventory preview errors', () => {
  it('handles empty errors without leaking successful products or mutating input', () => {
    const error = {
      message: 'VALID-SECRET invalid',
      fields: { rows: [{ product: 'VALID-SECRET' }], errors: [] },
    }
    const before = JSON.stringify(error)
    expect(inventoryPreviewErrorMessage(error)).toBe('No se pudo previsualizar el inventario. Revisa el archivo y vuelve a seleccionarlo.')
    expect(JSON.stringify(error)).toBe(before)
  })

  it('handles malformed error rows without leaking successful products', () => {
    expect(inventoryPreviewErrorMessage({
      message: 'VALID-SECRET invalid',
      fields: { rows: [{ product: 'VALID-SECRET' }], errors: [null] },
    })).toBe('No pudimos leer una fila del archivo. Revisa sus datos y vuelve a seleccionarlo.')
  })

  it('preserves existing non-date errors and reports each invalid date without hiding other errors', () => {
    expect(inventoryPreviewErrorMessage(new Error('stock invalid'))).toBe('stock invalid')
    const error = Object.assign(new Error('physical stock invalid'), { fields: { errors: [
      { row: 6, fields: { expiration_date: ['invalid'], physical_stock: ['invalid'] } },
      { row: 9, fields: { expiration_date: ['invalid'] } },
    ] } })
    const message = inventoryPreviewErrorMessage(error)
    expect(message).toContain('Fila 6 — Fecha vencimiento')
    expect(message).toContain('Fila 9 — Fecha vencimiento')
    expect(message).toContain('Fila 6 — Existencia física: ingresa un número válido mayor o igual a 0.')
    expect(message).not.toContain('physical stock invalid')
  })

  it.each([
    { headers: ['Codigo Producto', 'Producto'] },
    { headers: ['Codigo Producto', 'Producto'], gs_reduced_headers: ['Codigo Producto'] },
  ])('explains rejected headers without comparing columns', (errors) => {
    const message = inventoryPreviewErrorMessage(Object.assign(new Error('Codigo Producto Producto'), { fields: { rows: [], errors } }))
    expect(message).toBe('No pudimos leer las columnas del archivo.\nLos nombres o el orden de la primera fila no coinciden con un formato aceptado.\nRevisa el bloque “Formato del archivo”, corrige el Excel y vuelve a seleccionarlo.')
  })

  it('uses backend rows and fields without including valid row data', () => {
    const error = Object.assign(new Error('A-1 Arroz invalid invalid'), { fields: {
      rows: [{ code: 'A-1', product: 'Arroz', stock: -2 }],
      errors: [
        { row: 4, fields: { reorder_point: ['invalid'] } },
        { row: 12, fields: { stock: ['invalid'], cost: ['invalid'] } },
      ],
    } })
    expect(inventoryPreviewErrorMessage(error)).toBe([
      'Fila 4 — Punto Reorden: el valor no es un número válido. Ingresa un número o deja la celda vacía si quieres omitir ese producto.',
      'Fila 12 — Existencia: el valor no es un número válido. Ingresa un número; puede ser negativo.',
      'Fila 12 — Costo: el valor no es un número válido. Ingresa un número.',
    ].join('\n'))
  })

  it('preserves unknown messages but never falls back to flattened valid rows', () => {
    expect(inventoryPreviewErrorMessage(new Error('Servicio no disponible'))).toBe('Servicio no disponible')
    expect(inventoryPreviewErrorMessage({})).toBe('No se pudo previsualizar el inventario.')
    const fields = { rows: [{ product: 'Arroz' }], errors: [
      { row: 7, fields: { product: ['required'], future_field: ['new_rule'] } },
    ] }
    const message = inventoryPreviewErrorMessage(Object.assign(new Error('Arroz required new_rule'), { fields }))
    expect(message).toContain('Fila 7 — Producto: falta un valor obligatorio. Completa la celda y vuelve a seleccionar el archivo.')
    expect(message).toContain('Fila 7 — future_field: new_rule. Revisa la celda y vuelve a seleccionar el archivo.')
    expect(message).not.toContain('Arroz')
  })

  it('keeps useful file errors without valid row data', () => {
    expect(inventoryPreviewErrorMessage(Object.assign(new Error('Arroz invalid_xlsx'), {
      fields: { rows: [{ product: 'Arroz' }], errors: { file: ['invalid_xlsx'] } },
    }))).toBe('Archivo: invalid_xlsx. Revisa el archivo y vuelve a seleccionarlo.')
  })
})

describe('inventory grid rows', () => {
  it('uses product codes as stable ids and exposes derived count values', () => {
    expect(toInventoryGridRows(counts)).toMatchObject([
      { id: 'A-1', cost: 'L 12.50', difference: -2, status: 'faltante', impact: -25 },
      { id: 'B-2', status: null, difference: null, impact: null },
      { id: 'C-3', difference: 2, status: 'sobrante', impact: 16 },
    ])
  })

  it('filters by code or product without discarding entered count values', () => {
    const rows = toInventoryGridRows(counts)

    expect(filterInventoryGridRows(rows, 'frij', '')).toEqual([rows[1]])
    expect(filterInventoryGridRows(rows, '', 'pendiente')).toEqual([rows[1]])
    expect(filterInventoryGridRows(rows, '', 'faltante')).toEqual([rows[0]])
  })

  it('returns an immediately recomputed row while retaining counts as the source of truth', () => {
    const staleRow = { ...toInventoryGridRows(counts)[0], physicalStock: '8', expirationDate: '2027-01-01' }
    const update = applyInventoryGridRowUpdate(counts, staleRow)

    expect(update.counts[0]).toMatchObject({ physicalStock: '8', expirationDate: '2027-01-01' })
    expect(update.row).toMatchObject({ difference: 0, status: 'coincide', impact: 0 })
  })
})

describe('inventory edit-cell navigation', () => {
  const visibleRowIds = ['B-2', 'A-1', 'C-3']

  it('moves forward only between editable fields in the current visible row or next visible row', () => {
    expect(getInventoryEditCellTarget({ field: 'physicalStock', rowId: 'A-1', visibleRowIds, shiftKey: false })).toEqual({ id: 'A-1', field: 'expirationDate' })
    expect(getInventoryEditCellTarget({ field: 'expirationDate', rowId: 'A-1', visibleRowIds, shiftKey: false })).toEqual({ id: 'C-3', field: 'physicalStock' })
  })

  it('moves backward only between editable fields in the current visible row or previous visible row', () => {
    expect(getInventoryEditCellTarget({ field: 'expirationDate', rowId: 'A-1', visibleRowIds, shiftKey: true })).toEqual({ id: 'A-1', field: 'physicalStock' })
    expect(getInventoryEditCellTarget({ field: 'physicalStock', rowId: 'A-1', visibleRowIds, shiftKey: true })).toEqual({ id: 'B-2', field: 'expirationDate' })
  })

  it('retains the current editable cell at the visible boundaries and rejects hidden rows', () => {
    expect(getInventoryEditCellTarget({ field: 'physicalStock', rowId: 'B-2', visibleRowIds, shiftKey: true })).toEqual({ id: 'B-2', field: 'physicalStock' })
    expect(getInventoryEditCellTarget({ field: 'expirationDate', rowId: 'C-3', visibleRowIds, shiftKey: false })).toEqual({ id: 'C-3', field: 'expirationDate' })
    expect(getInventoryEditCellTarget({ field: 'difference', rowId: 'A-1', visibleRowIds, shiftKey: false })).toBeNull()
    expect(getInventoryEditCellTarget({ field: 'physicalStock', rowId: 'hidden', visibleRowIds, shiftKey: false })).toBeNull()
  })

  it('waits for the latest value to be accepted before returning a navigation target', async () => {
    const api = { setEditCellValue: async (params) => params.value === '9' }

    await expect(getInventoryEditCellTargetAfterCommit({ api, id: 'A-1', field: 'physicalStock', value: '9', visibleRowIds, shiftKey: false })).resolves.toEqual({ id: 'A-1', field: 'expirationDate' })
    await expect(getInventoryEditCellTargetAfterCommit({ api, id: 'A-1', field: 'physicalStock', value: '-1', visibleRowIds, shiftKey: false })).resolves.toBeNull()
  })

  it('validates values before Tab can commit and move the edit cell', () => {
    expect(isInventoryPhysicalStockValid('9')).toBe(true)
    expect(isInventoryPhysicalStockValid('')).toBe(false)
    expect(isInventoryPhysicalStockValid('-1')).toBe(false)
    expect(isInventoryExpirationDateValid('2027-01-01')).toBe(true)
    expect(isInventoryExpirationDateValid('')).toBe(false)
  })
})

describe('branch inventory grid rows', () => {
  it('keeps null physical stock pending while accepting zero without an expiration date', () => {
    expect(toBranchInventoryGridRow({ code: 'A-1', product: 'Arroz', stock: 4, physical_stock: null }).status).toBe('pending')
    expect(toBranchInventoryGridRow({ code: 'B-2', product: 'Frijoles', cost: 12, stock: 2, physical_stock: 0, expiration_date: null })).toMatchObject({ status: 'shortage', difference: -2, impact: -24 })
    expect(isBranchInventoryPhysicalStockValid(0)).toBe(true)
  })

  it('supports the GS snake_case editable fields without changing the default demo fields', () => {
    const visibleRowIds = ['B-2', 'A-1', 'C-3']
    expect(getInventoryEditCellTarget({ field: 'physical_stock', rowId: 'A-1', visibleRowIds, shiftKey: false, physicalStockField: 'physical_stock', expirationDateField: 'expiration_date' })).toEqual({ id: 'A-1', field: 'expiration_date' })
    expect(getInventoryEditCellTarget({ field: 'expiration_date', rowId: 'A-1', visibleRowIds, shiftKey: false, physicalStockField: 'physical_stock', expirationDateField: 'expiration_date' })).toEqual({ id: 'C-3', field: 'physical_stock' })
    expect(getInventoryEditCellTarget({ field: 'physical_stock', rowId: 'A-1', visibleRowIds, shiftKey: true, physicalStockField: 'physical_stock', expirationDateField: 'expiration_date' })).toEqual({ id: 'B-2', field: 'expiration_date' })
  })

  it('derives preview-only impact for shortage, surplus, match, and blank physical stock', () => {
    expect(toBranchInventoryGridRow({ stock: 5, cost: 4, physical_stock: 3 })).toMatchObject({ difference: -2, impact: -8, status: 'shortage' })
    expect(toBranchInventoryGridRow({ stock: 5, cost: 4, physical_stock: 7 })).toMatchObject({ difference: 2, impact: 8, status: 'surplus' })
    expect(toBranchInventoryGridRow({ stock: 5, cost: 4, physical_stock: 5 })).toMatchObject({ difference: 0, impact: 0, status: 'match' })
    expect(toBranchInventoryGridRow({ stock: 5, cost: 4, physical_stock: '' })).toMatchObject({ difference: null, impact: null, status: 'pending' })
  })

  it('filters server preview rows without changing their editable values', () => {
    const rows = [
      toBranchInventoryGridRow({ code: 'A-1', product: 'Arroz', stock: 4, physical_stock: '5' }),
      toBranchInventoryGridRow({ code: 'B-2', product: 'Frijoles', stock: 2, physical_stock: null }),
    ]

    expect(filterBranchInventoryGridRows(rows, 'arroz', '')).toEqual([rows[0]])
    expect(filterBranchInventoryGridRows(rows, '', 'pending')).toEqual([rows[1]])
    expect(rows[0].physical_stock).toBe('5')
  })
})
