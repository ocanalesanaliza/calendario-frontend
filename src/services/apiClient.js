import { clearTokens, getAccessToken, getRefreshToken, setAccessToken } from './tokenStorage'
import { getOrganizationContext } from './organizationContext'
import { clearAllDepositDrafts } from '../features/operacion/components/depositDraftStorage'

const BASE_URL = import.meta.env.VITE_API_URL

let isRefreshing = false
let failedQueue = []

async function parseJsonResponse(res, parse = res.json.bind(res)) {
  try {
    return await parse()
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(
        `The server returned a non-JSON response (HTTP ${res.status}). Please try again later.`,
        { cause: error },
      )
    }
    throw error
  }
}

function withSafeJson(res) {
  const parse = res.json.bind(res)
  res.json = () => parseJsonResponse(res, parse)
  return res
}

function processQueue(error, token = null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error)
    else resolve(token)
  })
  failedQueue = []
}

function logout() {
  clearAllDepositDrafts()
  clearTokens()
  window.location.href = '/Login'
}

async function doRefresh() {
  const refresh = getRefreshToken()
  if (!refresh) throw new Error('No refresh token')

  const res = await fetch(`${BASE_URL}/api/auth/refresh/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh }),
  })

  if (!res.ok) throw new Error('Refresh failed')

  const data = await parseJsonResponse(res)
  setAccessToken(data.access)
  return data.access
}

export async function apiRequest(path, options = {}) {
  const access = getAccessToken()
  const organizationContext = getOrganizationContext()
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const requestHeaders = Object.fromEntries(
    Object.entries(options.headers ?? {}).filter(([name]) => !isFormData || name.toLowerCase() !== 'content-type'),
  )

  const headers = {
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(access ? { Authorization: `Bearer ${access}` } : {}),
    ...(organizationContext ? {
      'X-Calendar-Company-ID': String(organizationContext.company_id),
      'X-Calendar-Country-ID': String(organizationContext.country_id),
    } : {}),
    ...requestHeaders,
  }

  let res = await fetch(`${BASE_URL}${path}`, { ...options, headers })

  if (res.status !== 401) return withSafeJson(res)

  if (isRefreshing) {
    return new Promise((resolve, reject) => {
      failedQueue.push({ resolve, reject })
    }).then((newToken) => {
      return fetch(`${BASE_URL}${path}`, {
        ...options,
        headers: { ...headers, Authorization: `Bearer ${newToken}` },
      }).then(withSafeJson)
    })
  }

  isRefreshing = true

  try {
    const newToken = await doRefresh()
    processQueue(null, newToken)
    res = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: { ...headers, Authorization: `Bearer ${newToken}` },
    })
    return withSafeJson(res)
  } catch (err) {
    processQueue(err)
    logout()
    throw err
  } finally {
    isRefreshing = false
  }
}
