export function formatExecutionDate(executionDate) {
  const [year, month, day] = String(executionDate).split('-').map(Number)
  return new Intl.DateTimeFormat('es-HN', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}
