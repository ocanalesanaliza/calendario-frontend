export const previewErrorCases = [
  {
    name: 'rejected headers',
    errors: { headers: ['Codigo Producto', 'Producto'] },
    messages: ['No pudimos leer las columnas del archivo.', 'Revisa el bloque “Formato del archivo”'],
  },
  {
    name: 'multiple row errors',
    errors: [
      { row: 4, fields: { reorder_point: ['invalid'] } },
      { row: 9, fields: { physical_stock: ['invalid'], expiration_date: ['invalid'] } },
    ],
    messages: [
      'Fila 4 — Punto Reorden: el valor no es un número válido.',
      'Fila 9 — Existencia física: ingresa un número válido mayor o igual a 0.',
      'Fila 9 — Fecha vencimiento: fecha no válida. Usa el formato DD/MM/AAAA',
    ],
  },
]

export function previewError(errors) {
  return Object.assign(new Error('VALID-PRODUCT invalid'), {
    status: 400,
    fields: { rows: [{ code: 'VALID-1', product: 'VALID-PRODUCT', stock: -2 }], errors },
  })
}
