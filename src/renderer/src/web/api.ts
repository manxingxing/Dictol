export type AuthStatusResponse = {
  authRequired: boolean
  authenticated: boolean
}

export type WebInfoResponse = {
  groupName: string | null
  dictionaryCount: number
}

export type WebSearchCandidate = {
  word: string
  normalizedWord: string
}

export type WebLookupMatch = {
  dictionaryId: string
  dictionaryName: string
}

export type WebLookupEntry = {
  word: string
  normalizedWord: string
  dictionaries: WebLookupMatch[]
}

export class UnauthorizedError extends Error {
  constructor(message = '需要验证访问密码') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init
  })
  if (response.status === 401) {
    throw new UnauthorizedError()
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try {
      const payload = (await response.json()) as { error?: unknown }
      if (typeof payload.error === 'string' && payload.error) message = payload.error
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message)
  }
  return (await response.json()) as T
}

export function getAuthStatus(): Promise<AuthStatusResponse> {
  return fetchJson<AuthStatusResponse>('/api/auth/status')
}

export async function loginWithToken(token: string): Promise<void> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token })
  })
  if (!response.ok) {
    let message = '访问密码不正确，请核对桌面端设置。'
    try {
      const payload = (await response.json()) as { error?: unknown }
      if (typeof payload.error === 'string' && payload.error) message = payload.error
    } catch {
      // ignore
    }
    throw new Error(message)
  }
}

export function getWebInfo(signal?: AbortSignal): Promise<WebInfoResponse> {
  return fetchJson<WebInfoResponse>('/api/info', { signal })
}

export async function searchCandidates(
  query: string,
  limit = 50,
  signal?: AbortSignal
): Promise<WebSearchCandidate[]> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  const data = await fetchJson<{ items: WebSearchCandidate[] }>(`/api/search?${params}`, { signal })
  return data.items
}

export async function lookupTerm(
  term: string,
  signal?: AbortSignal
): Promise<WebLookupEntry | null> {
  const params = new URLSearchParams({ term })
  const data = await fetchJson<{ entry: WebLookupEntry | null }>(`/api/lookup?${params}`, {
    signal
  })
  return data.entry
}

export function createAggregateIframeUrl(term: string, anchor?: string): string {
  const params = new URLSearchParams({ term })
  const hash = anchor ? `#${encodeURIComponent(anchor)}` : ''
  return `/api/aggregate?${params}${hash}`
}
