import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildDraftKey, clearAllDepositDrafts, loadDraft, pruneDraft, saveDraft } from './depositDraftStorage'

function createStorage() {
  const values = new Map()
  return {
    get length() { return values.size },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

describe('deposit draft storage', () => {
  beforeEach(() => vi.stubGlobal('sessionStorage', createStorage()))
  afterEach(() => vi.unstubAllGlobals())

  it('isolates drafts by context', () => {
    const first = buildDraftKey('normal', 44)
    const second = buildDraftKey('overdue', 44)
    saveDraft(first, { sales: { 1: { total_sales: '10' } } })
    saveDraft(second, { reasons: { 1: 'Bank closed' } })
    expect(loadDraft(first)).toEqual({ sales: { 1: { total_sales: '10' } } })
    expect(loadDraft(second)).toEqual({ reasons: { 1: 'Bank closed' } })
  })

  it('ignores absent, corrupt and unavailable storage', () => {
    expect(loadDraft('missing')).toBeNull()
    sessionStorage.setItem('broken', '{')
    expect(loadDraft('broken')).toBeNull()
    vi.stubGlobal('sessionStorage', { getItem: () => { throw Error('denied') } })
    expect(loadDraft('broken')).toBeNull()
  })

  it('prunes only the requested entry', () => {
    const draft = { sales: { 1: 'a', 2: 'b' }, reasons: { 1: 'c' } }
    expect(pruneDraft(draft, 'sales', 1)).toEqual({ sales: { 2: 'b' }, reasons: { 1: 'c' } })
    expect(draft.sales[1]).toBe('a')
  })

  it('clears only deposit drafts', () => {
    sessionStorage.setItem(buildDraftKey('normal', 1), '{}')
    sessionStorage.setItem(buildDraftKey('overdue', 2), '{}')
    sessionStorage.setItem('access', 'token')
    clearAllDepositDrafts()
    expect(sessionStorage.length).toBe(1)
    expect(sessionStorage.getItem('access')).toBe('token')
  })
})
