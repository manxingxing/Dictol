const STORAGE_KEY = 'dictol-web-history-v1'
const MAX_HISTORY_ITEMS = 50

export function readLocalHistory(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_HISTORY_ITEMS)
  } catch {
    return []
  }
}

export function writeLocalHistory(items: readonly string[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)))
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordLocalHistory(current: readonly string[], word: string): string[] {
  const trimmed = word.trim()
  if (!trimmed) return [...current]
  const lower = trimmed.toLowerCase()
  const next = [trimmed, ...current.filter((item) => item.toLowerCase() !== lower)].slice(
    0,
    MAX_HISTORY_ITEMS
  )
  writeLocalHistory(next)
  return next
}

export function removeLocalHistoryItem(current: readonly string[], word: string): string[] {
  const lower = word.toLowerCase()
  const next = current.filter((item) => item.toLowerCase() !== lower)
  writeLocalHistory(next)
  return next
}

export function clearLocalHistory(): string[] {
  writeLocalHistory([])
  return []
}
