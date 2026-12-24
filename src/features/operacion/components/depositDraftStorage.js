const prefix = 'deposit-draft:v1:'

export function buildDraftKey(context, ...ids) {
  if (ids.some((id) => id === null || id === undefined || id === '')) return null
  return `${prefix}${context}:${ids.map((id) => encodeURIComponent(String(id))).join(':')}`
}

// The backend signs opaque ids as payload:timestamp:signature, so the token of one record changes on
// every response while its payload does not. Requests must keep sending the whole token.
const SIGNED_TOKEN = /^(.+):[0-9A-Za-z]+:[\w-]{43}$/

/** Return an identity of a deposit record that survives renewed tokens, only for local form state. */
export function stableIdentity(id) {
  const value = String(id ?? '')
  return SIGNED_TOKEN.exec(value)?.[1] ?? value
}

export function sameIdentity(first, second) {
  return stableIdentity(first) === stableIdentity(second)
}

export function loadDraft(key) {
  if (!key) return null
  try {
    const value = JSON.parse(sessionStorage.getItem(key))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

export function saveDraft(key, draft) {
  if (!key) return
  try { sessionStorage.setItem(key, JSON.stringify(draft)) } catch { /* Storage is optional. */ }
}

export function clearDraft(key) {
  if (!key) return
  try { sessionStorage.removeItem(key) } catch { /* Storage is optional. */ }
}

export function pruneDraft(draft, section, id) {
  const entries = { ...draft[section] }
  delete entries[id]
  return { ...draft, [section]: entries }
}

export function clearAllDepositDrafts() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key)
    }
  } catch { /* Storage is optional. */ }
}
