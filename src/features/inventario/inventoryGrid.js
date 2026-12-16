import { formatCurrency, getCountDetails } from './inventoryImport'

export function toInventoryGridRow({ product, physicalStock, expirationDate }) {
  const details = getCountDetails(product, physicalStock, expirationDate)
  return {
    id: product.code,
    code: product.code,
    product: product.product,
    cost: formatCurrency(product.cost),
    systemStock: product.systemStock,
    physicalStock,
    expirationDate,
    difference: details.difference,
    status: details.status,
    impact: details.impact,
  }
}

export function toInventoryGridRows(counts) {
  return counts.map(toInventoryGridRow)
}

export function applyInventoryGridRowUpdate(counts, updatedRow) {
  const updatedCount = counts.find((count) => count.product.code === updatedRow.id)
  if (!updatedCount) return { counts, row: updatedRow }

  const nextCount = {
    ...updatedCount,
    physicalStock: updatedRow.physicalStock,
    expirationDate: updatedRow.expirationDate,
  }
  return {
    counts: counts.map((count) => count.product.code === updatedRow.id ? nextCount : count),
    row: toInventoryGridRow(nextCount),
  }
}

export function filterInventoryGridRows(rows, search, status) {
  const normalizedSearch = search.trim().toLocaleLowerCase()

  return rows.filter((row) => {
    const matchesSearch = !normalizedSearch
      || row.code.toLocaleLowerCase().includes(normalizedSearch)
      || row.product.toLocaleLowerCase().includes(normalizedSearch)
    const matchesStatus = !status || (status === 'pendiente' ? row.status === null : row.status === status)
    return matchesSearch && matchesStatus
  })
}

export function isInventoryPhysicalStockValid(value) {
  return value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
}

export function isInventoryExpirationDateValid(value) {
  return Boolean(value)
}

export function getInventoryEditCellTarget({ field, rowId, visibleRowIds, shiftKey, physicalStockField = 'physicalStock', expirationDateField = 'expirationDate' }) {
  const currentRowIndex = visibleRowIds.indexOf(rowId)
  if (currentRowIndex === -1 || ![physicalStockField, expirationDateField].includes(field)) return null

  if (field === physicalStockField) {
    if (!shiftKey) return { id: rowId, field: expirationDateField }
    const previousRowId = visibleRowIds[currentRowIndex - 1]
    return previousRowId === undefined ? { id: rowId, field } : { id: previousRowId, field: expirationDateField }
  }

  if (shiftKey) return { id: rowId, field: physicalStockField }
  const nextRowId = visibleRowIds[currentRowIndex + 1]
  return nextRowId === undefined ? { id: rowId, field } : { id: nextRowId, field: physicalStockField }
}

export async function getInventoryEditCellTargetAfterCommit({ api, id, field, value, event, visibleRowIds, shiftKey, physicalStockField, expirationDateField }) {
  const isValid = await api.setEditCellValue({ id, field, value }, event)
  if (!isValid) return null

  return getInventoryEditCellTarget({ field, rowId: id, visibleRowIds, shiftKey, physicalStockField, expirationDateField })
}

export function isBranchInventoryPhysicalStockValid(value) {
  return value !== null
    && value !== undefined
    && String(value).trim() !== ''
    && Number.isFinite(Number(value))
    && Number(value) >= 0
}

export function toBranchInventoryGridRow(row, index) {
  const expectedStock = row.stock ?? row.system_stock ?? row.expected_stock ?? 0
  const isCounted = isBranchInventoryPhysicalStockValid(row.physical_stock)
  const difference = isCounted ? Number(row.physical_stock) - Number(expectedStock) : null
  const status = !isCounted ? 'pending' : difference === 0 ? 'match' : difference < 0 ? 'shortage' : 'surplus'
  const cost = Number(row.cost)
  const impact = difference === null || !Number.isFinite(cost) ? null : difference * cost

  return {
    ...row,
    id: row.__id ?? row.code ?? row.product ?? index,
    expectedStock,
    difference,
    status,
    impact,
  }
}

export function filterBranchInventoryGridRows(rows, search, status) {
  const normalizedSearch = search.trim().toLocaleLowerCase()
  return rows.filter((row) => {
    const matchesSearch = !normalizedSearch
      || String(row.code ?? '').toLocaleLowerCase().includes(normalizedSearch)
      || String(row.product ?? '').toLocaleLowerCase().includes(normalizedSearch)
    const matchesStatus = !status || (status === 'completed' ? row.status !== 'pending' : row.status === status)
    return matchesSearch && matchesStatus
  })
}

export const INVENTORY_AREA_HEADERS = ['Codigo Producto', 'Producto', 'Costo', 'Sucursal', 'Punto Reorden', 'Existencia', 'Existencia fisica', 'Fecha vencimiento']
export const INVENTORY_BRANCH_HEADERS = INVENTORY_AREA_HEADERS.filter((header) => header !== 'Sucursal')

const PREVIEW_FIELD_LABELS = {
  reorder_point: 'Punto Reorden', stock: 'Existencia', physical_stock: 'Existencia física',
  cost: 'Costo', expiration_date: 'Fecha vencimiento', code: 'Codigo Producto',
  product: 'Producto', branch: 'Sucursal', file: 'Archivo',
}

function previewFieldMessage(field, codes) {
  const values = Array.isArray(codes) ? codes : [codes]
  return values.map((code) => {
    if (code === 'invalid') {
      if (field === 'expiration_date') return 'fecha no válida. Usa el formato DD/MM/AAAA, por ejemplo 20/12/2028, o deja la celda vacía.'
      if (field === 'reorder_point') return 'el valor no es un número válido. Ingresa un número o deja la celda vacía si quieres omitir ese producto.'
      if (field === 'physical_stock') return 'ingresa un número válido mayor o igual a 0.'
      if (field === 'stock') return 'el valor no es un número válido. Ingresa un número; puede ser negativo.'
      if (field === 'cost') return 'el valor no es un número válido. Ingresa un número.'
    }
    if (code === 'required') return 'falta un valor obligatorio. Completa la celda y vuelve a seleccionar el archivo.'
    const detail = typeof code === 'string' && code.trim() ? `${code}. ` : ''
    return `${detail}Revisa ${field === 'file' ? 'el archivo y vuelve a seleccionarlo' : 'la celda y vuelve a seleccionar el archivo'}.`
  }).join(' ')
}

export function inventoryPreviewErrorMessage(error) {
  const errors = error?.fields?.errors
  const fallback = 'No se pudo previsualizar el inventario.'
  if (!errors) return error?.message || fallback
  if (!Array.isArray(errors) && Array.isArray(errors.headers)) {
    return 'No pudimos leer las columnas del archivo.\nLos nombres o el orden de la primera fila no coinciden con un formato aceptado.\nRevisa el bloque “Formato del archivo”, corrige el Excel y vuelve a seleccionarlo.'
  }
  const messages = Array.isArray(errors)
    ? errors.flatMap((item) => {
      if (!Number.isInteger(item?.row) || !item.fields || typeof item.fields !== 'object') {
        return typeof item === 'string' ? item : 'No pudimos leer una fila del archivo. Revisa sus datos y vuelve a seleccionarlo.'
      }
      return Object.entries(item.fields).map(([field, codes]) =>
        `Fila ${item.row} — ${PREVIEW_FIELD_LABELS[field] ?? field}: ${previewFieldMessage(field, codes)}`)
    })
    : typeof errors === 'object'
      ? Object.entries(errors).map(([field, codes]) => `${PREVIEW_FIELD_LABELS[field] ?? field}: ${previewFieldMessage(field, codes)}`)
      : typeof errors === 'string' ? [errors] : []
  // The service message can contain successful rows; only inspect the error subtree.
  return messages.join('\n') || `${fallback} Revisa el archivo y vuelve a seleccionarlo.`
}
