import { describe, expect, it } from 'vitest'
import { absenceToCalendarEvent, absencesToCalendarEvents, manualCatalogEntriesToCalendarEvents, occurrenceToCalendarEvent, occurrencesToCalendarEvents, selectVisibleOccurrences } from './calendarEvents'
import { normalizeMonthlyAreaOccurrencesResponse } from '../../calendarArea/services/monthlyAreaOccurrence'

describe('calendar event adapter', () => {
  it('preserves a rescheduled manual entry effective date and presentation across months', () => {
    const response = normalizeMonthlyAreaOccurrencesResponse({
      manual_catalog_entries: [{
        id: 8, status: 'rescheduled', classification: 'quantitative',
        attribution_month: '2026-01', effective_date: '2026-02-01', task: { name: 'X' },
      }],
    })
    const [event] = manualCatalogEntriesToCalendarEvents(response.manual_catalog_entries)
    expect(event.start).toBe('2026-02-01')
    expect(event.extendedProps.status).toBe('reprogramada')
    expect(event.extendedProps.classification).toBe('quantitative')
    expect(event.classNames).toEqual(['calendar-occurrence--reprogramada'])
  })

  it('uses the effective ISO date as start and preserves the scheduled date', () => {
    const occurrence = {
      occurrence_id: 8,
      status: 'scheduled',
      template: { id: 7, name: 'Apertura' },
      template_version: { id: 9, number: 3 },
      coverage_snapshot: { jornada: 'morning', aplica_ambas_jornadas: false, known: true },
      area: 'Operaciones',
      task: 'Inventario',
      scheduled_date: '2026-09-12',
      effective_date: '2026-09-15',
      weight: 30,
      all_day: true,
    }

    expect(occurrenceToCalendarEvent(occurrence)).toEqual({
      id: '8',
      title: 'Inventario',
      start: '2026-09-15',
      allDay: true,
      editable: false,
      classNames: ['calendar-occurrence--pendiente'],
      extendedProps: {
        area: 'Operaciones',
        occurrence_id: 8,
        status: 'scheduled',
        status_class: 'calendar-occurrence--pendiente',
        status_label: 'scheduled',
        status_marker: 'pending',
        aria_label: 'Inventario · scheduled',
        template: { id: 7, name: 'Apertura' },
        template_version: { id: 9, number: 3 },
        coverage_snapshot: { jornada: 'morning', aplica_ambas_jornadas: false, known: true },
        task: 'Inventario',
        scheduled_date: '2026-09-12',
        effective_date: '2026-09-15',
        weight: 30,
        all_day: true,
      },
    })
  })

  it.each([
    ['pendiente', 'calendar-occurrence--pendiente', 'Pendiente', 'pending'],
    ['completada', 'calendar-occurrence--completada', 'Completada', 'complete'],
    ['vencida', 'calendar-occurrence--vencida', 'Vencida', 'overdue'],
    ['justificada', 'calendar-occurrence--justificada', 'Justificada', 'justified'],
    ['diferida', 'calendar-occurrence--diferida', 'Diferida', 'deferred'],
    ['cancelada', 'calendar-occurrence--cancelada', 'Cancelada', 'cancelled'],
    ['reprogramada', 'calendar-occurrence--reprogramada', 'Reprogramada', 'rescheduled'],
  ])('maps %s to its semantic calendar chip class, SVG marker, and accessible label', (status, className, statusLabel, marker) => {
    const event = occurrenceToCalendarEvent({ id: 9, task: 'Apertura', status, effective_date: '2026-09-15' })

    expect(event.classNames).toContain(className)
    expect(event.extendedProps).toMatchObject({
      status,
      status_label: statusLabel,
      status_marker: marker,
      aria_label: `Apertura · ${statusLabel}`,
    })
  })

  it('falls back safely for unknown and monthly-performance-only states', () => {
    const unknown = occurrenceToCalendarEvent({ id: 10, task: 'Apertura', status: 'en espera', effective_date: '2026-09-15' })
    const monthlyState = occurrenceToCalendarEvent({ id: 11, task: 'Cierre', status: 'provisional', effective_date: '2026-09-15' })

    expect(unknown).toMatchObject({ classNames: ['calendar-occurrence--pendiente'], extendedProps: { status_label: 'en espera', status_marker: 'pending', aria_label: 'Apertura · en espera' } })
    expect(monthlyState).toMatchObject({ classNames: ['calendar-occurrence--pendiente'], extendedProps: { status_label: 'Pendiente', status_marker: 'pending', aria_label: 'Cierre · Pendiente' } })
  })

  it('exposes the resolved occurrence ID when the payload only provides id', () => {
    const occurrence = { id: 12, task: 'Revisión', effective_date: '2026-09-01', all_day: false }

    expect(occurrenceToCalendarEvent(occurrence)).toMatchObject({
      id: '12',
      extendedProps: { occurrence_id: 12 },
    })
  })

  it('uses the opaque calendar virtual id while preserving the internal occurrence id', () => {
    const occurrence = { id: 'occurrence-signed-opaque', occurrence_id: 117, task: 'Revisión', effective_date: '2026-09-01', all_day: false }

    expect(occurrenceToCalendarEvent(occurrence)).toMatchObject({
      id: 'occurrence-signed-opaque',
      extendedProps: { occurrence_id: 117 },
    })
  })

  it('adapts every occurrence without mutating the input', () => {
    const occurrences = [{ id: 1, task: { nombre: 'Revisión' }, effective_date: '2026-09-01', scheduled_date: '2026-09-01', weight: 10, all_day: false }]

    expect(occurrencesToCalendarEvents(occurrences)).toHaveLength(1)
    expect(occurrences[0].effective_date).toBe('2026-09-01')
  })

  it('maps vacation absences as informational all-day events preserving date and slot', () => {
    const absence = { id: 3, source: 'vacation', type: 'approved', date: '2026-09-15', slot: 'morning' }

    expect(absenceToCalendarEvent(absence)).toMatchObject({
      id: 'absence-vacation-3', title: 'Vacaciones · Mañana', start: '2026-09-15', allDay: true,
      editable: false, startEditable: false, durationEditable: false, classNames: ['calendar-absence--vacation'],
      extendedProps: { calendar_event_type: 'absence', source: 'vacation', slot: 'morning', type: 'approved' },
    })
  })

  it('maps each active special situation independently with differentiated metadata', () => {
    const absences = [
      { id: 7, source: 'special_situation', type: 'capacitacion', date: '2026-09-15', slot: 'afternoon' },
      { id: 8, source: 'special_situation', type: 'capacitacion', date: '2026-09-15', slot: 'afternoon' },
    ]

    expect(absencesToCalendarEvents(absences)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'absence-special_situation-7', title: 'Situación especial activa · Capacitación · Tarde', start: '2026-09-15', classNames: ['calendar-absence--special_situation'], extendedProps: expect.objectContaining({ source: 'special_situation', slot: 'afternoon', type: 'capacitacion' }) }),
      expect.objectContaining({ id: 'absence-special_situation-8', start: '2026-09-15', extendedProps: expect.objectContaining({ source: 'special_situation', slot: 'afternoon' }) }),
    ]))
  })

  it.each([
    ['morning', { known: true, jornada: 'morning' }, { known: true, jornada: 'afternoon' }],
    ['afternoon', { known: true, jornada: 'afternoon' }, { known: true, jornada: 'morning' }],
  ])('hides only known %s occurrences on the same effective date', (slot, coveredCoverage, visibleCoverage) => {
    const covered = { id: 1, effective_date: '2026-09-15', coverage_snapshot: coveredCoverage }
    const visible = { id: 2, effective_date: '2026-09-15', coverage_snapshot: visibleCoverage }
    const otherDate = { id: 3, effective_date: '2026-09-16', coverage_snapshot: coveredCoverage }

    expect(selectVisibleOccurrences([covered, visible, otherDate], [{ source: 'vacation', date: '2026-09-15', slot }])).toEqual([visible, otherDate])
  })

  it('hides every known coverage with a full-day absence', () => {
    const morning = { id: 1, effective_date: '2026-09-15', coverage_snapshot: { known: true, jornada: 'morning' } }
    const afternoon = { id: 2, effective_date: '2026-09-15', coverage_snapshot: { known: true, jornada: 'afternoon' } }
    const fullDay = { id: 3, effective_date: '2026-09-15', coverage_snapshot: { known: true, jornada: 'morning', aplica_ambas_jornadas: true } }

    expect(selectVisibleOccurrences([morning, afternoon, fullDay], [{ source: 'vacation', date: '2026-09-15', slot: 'full_day' }])).toEqual([])
  })

  it('keeps full-day tasks visible for partial absences and unknown or legacy coverage', () => {
    const occurrences = [
      { id: 1, effective_date: '2026-09-15', coverage_snapshot: { known: true, jornada: 'morning', aplica_ambas_jornadas: true } },
      { id: 2, effective_date: '2026-09-15', coverage_snapshot: { known: false, jornada: 'morning' } },
      { id: 3, effective_date: '2026-09-15' },
    ]

    expect(selectVisibleOccurrences(occurrences, [{ source: 'vacation', date: '2026-09-15', slot: 'morning' }])).toEqual(occurrences)
  })

  it('hides occurrences when any active supported absence source covers their shift', () => {
    const occurrence = { id: 1, effective_date: '2026-09-15', coverage_snapshot: { known: true, jornada: 'tarde' } }

    expect(selectVisibleOccurrences([occurrence], [
      { source: 'other', date: '2026-09-15', slot: 'afternoon' },
      { source: 'vacation', date: '2026-09-14', slot: 'afternoon' },
      { source: 'special_situation', date: '2026-09-15', slot: 'afternoon' },
    ])).toEqual([])
  })
})
