import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Clock, LoaderCircle, Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { searchCandidates, UnauthorizedError, type WebSearchCandidate } from './api'

type SearchOverlayProps = {
  initialQuery: string
  selectInitialText: boolean
  history: readonly string[]
  onSelectWord: (word: string) => void
  onClose: () => void
  onRemoveHistory: (word: string) => void
  onClearHistory: () => void
  onUnauthorized: () => void
}

type SearchResponseState = {
  query: string
  items: WebSearchCandidate[]
  error: string | null
}

export function SearchOverlay({
  initialQuery,
  selectInitialText,
  history,
  onSelectWord,
  onClose,
  onRemoveHistory,
  onClearHistory,
  onUnauthorized
}: SearchOverlayProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [query, setQuery] = useState(initialQuery)
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim())
  const [responseState, setResponseState] = useState<SearchResponseState>({
    query: '',
    items: [],
    error: null
  })
  const [selectedIndex, setSelectedIndex] = useState(-1)

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      if (selectInitialText && initialQuery) {
        input.select()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [initialQuery, selectInitialText])

  useEffect(() => {
    const trimmed = query.trim()
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed)
    }, 60)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!debouncedQuery) return

    const controller = new AbortController()
    void searchCandidates(debouncedQuery, 50, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setResponseState({ query: debouncedQuery, items, error: null })
        setSelectedIndex(-1)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof UnauthorizedError) {
          onUnauthorized()
          return
        }
        setResponseState({
          query: debouncedQuery,
          items: [],
          error: error instanceof Error ? error.message : '检索失败，请稍后重试。'
        })
      })

    return () => controller.abort()
  }, [debouncedQuery, onUnauthorized])

  useLayoutEffect(() => {
    if (selectedIndex < 0) return
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  const normalizedQuery = query.trim()
  const hasQuery = normalizedQuery.length > 0
  const loading = Boolean(debouncedQuery) && responseState.query !== debouncedQuery
  const candidates = hasQuery && responseState.query === debouncedQuery ? responseState.items : []
  const errorMessage =
    hasQuery && responseState.query === debouncedQuery ? responseState.error : null
  const isFreshResults =
    hasQuery && !loading && debouncedQuery.toLowerCase() === normalizedQuery.toLowerCase()
  const activeCount = hasQuery ? candidates.length : history.length

  const isFuzzyFallback =
    hasQuery &&
    candidates.length > 0 &&
    !candidates[0]!.word.toLowerCase().startsWith(normalizedQuery.toLowerCase())

  const submitQuery = async (): Promise<void> => {
    if (!hasQuery) {
      const pickedHistory = history[selectedIndex]
      if (pickedHistory) onSelectWord(pickedHistory)
      return
    }

    if (selectedIndex >= 0 && isFreshResults && candidates[selectedIndex]) {
      onSelectWord(candidates[selectedIndex]!.word)
      return
    }

    if (isFreshResults && candidates[0]) {
      onSelectWord(candidates[0].word)
      return
    }

    try {
      const quick = await searchCandidates(normalizedQuery, 1)
      onSelectWord(quick[0]?.word ?? normalizedQuery)
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      onSelectWord(normalizedQuery)
    }
  }

  return (
    <div
      aria-label="查词搜索"
      aria-modal="true"
      className="fixed inset-0 z-40 flex flex-col bg-background"
      role="dialog"
    >
      <header className="shrink-0 border-b border-border bg-[var(--surface-toolbar)] px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-[760px] items-center gap-2">
          <div className="relative flex flex-1 items-center">
            {loading ? (
              <LoaderCircle className="pointer-events-none absolute left-3 size-4 animate-spin text-muted-foreground" />
            ) : (
              <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            )}
            <Input
              ref={inputRef}
              aria-label="搜索单词"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              className="h-[42px] rounded-[10px] border-[var(--ring)] bg-card pl-9 pr-10 text-base shadow-none ring-2 ring-ring/20 focus-visible:ring-2 focus-visible:ring-ring/30"
              enterKeyHint="search"
              inputMode="search"
              onChange={(event) => {
                setQuery(event.target.value)
                setSelectedIndex(-1)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  onClose()
                  return
                }
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  if (activeCount === 0) return
                  event.preventDefault()
                  const direction = event.key === 'ArrowDown' ? 1 : -1
                  setSelectedIndex((current) =>
                    current < 0
                      ? direction === 1
                        ? 0
                        : activeCount - 1
                      : (current + direction + activeCount) % activeCount
                  )
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void submitQuery()
                }
              }}
              placeholder="输入单词或词组…"
              spellCheck={false}
              type="search"
              value={query}
            />
            {query.length > 0 && (
              <Button
                aria-label="清空输入"
                className="absolute right-1 size-8 rounded-lg text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setQuery('')
                  setSelectedIndex(-1)
                  inputRef.current?.focus({ preventScroll: true })
                }}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X className="size-4" />
              </Button>
            )}
          </div>

          <Button
            className="h-[42px] shrink-0 px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
            onClick={onClose}
            type="button"
            variant="ghost"
          >
            取消
          </Button>
        </div>
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        onTouchMove={() => {
          // 移动端滑动候选词列表时自动收起软键盘，方便单手浏览更多候选词
          if (document.activeElement === inputRef.current) {
            inputRef.current?.blur()
          }
        }}
      >
        <div className="mx-auto max-w-[760px]">
          {!hasQuery ? (
            history.length > 0 ? (
              <div>
                <div className="flex items-center justify-between px-1 pb-1.5 pt-3">
                  <span className="text-xs font-semibold text-muted-foreground">最近查询</span>
                  <Button
                    className="h-7 px-2 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary"
                    onClick={onClearHistory}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    清空
                  </Button>
                </div>
                <ul className="divide-y divide-border border-t border-border">
                  {history.map((word, index) => (
                    <li className="flex items-center" key={word.toLowerCase()}>
                      <button
                        ref={(element) => {
                          itemRefs.current[index] = element
                        }}
                        className={`flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left text-[15px] transition-colors ${
                          selectedIndex === index
                            ? 'bg-primary/12 font-medium text-primary'
                            : 'text-foreground hover:bg-[var(--surface-hover)] active:bg-[var(--surface-pressed)]'
                        }`}
                        onClick={() => onSelectWord(word)}
                        type="button"
                      >
                        <Clock className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{word}</span>
                      </button>
                      <Button
                        aria-label={`移除 ${word}`}
                        className="size-10 shrink-0 text-muted-foreground hover:text-foreground"
                        onClick={() => onRemoveHistory(word)}
                        size="icon"
                        type="button"
                        variant="ghost"
                      >
                        <X className="size-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="px-3 py-12 text-center text-sm text-muted-foreground">
                输入英文或中文开始检索词条。
              </p>
            )
          ) : errorMessage ? (
            <p className="px-3 py-10 text-center text-sm text-destructive" role="alert">
              {errorMessage}
            </p>
          ) : !loading && candidates.length === 0 ? (
            <p className="px-3 py-12 text-center text-sm text-muted-foreground">
              没有找到与「{normalizedQuery}」匹配的候选词。
            </p>
          ) : (
            <div>
              {isFuzzyFallback && (
                <div className="px-1 pb-1.5 pt-3 text-xs font-semibold text-muted-foreground">
                  相近拼写
                </div>
              )}
              <ul className="divide-y divide-border">
                {candidates.map((candidate, index) => (
                  <li key={candidate.word.toLowerCase()}>
                    <button
                      ref={(element) => {
                        itemRefs.current[index] = element
                      }}
                      className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[15px] transition-colors ${
                        selectedIndex === index
                          ? 'bg-primary/12 font-medium text-primary'
                          : 'text-foreground hover:bg-[var(--surface-hover)] active:bg-[var(--surface-pressed)]'
                      }`}
                      onClick={() => onSelectWord(candidate.word)}
                      type="button"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <HighlightedCandidate query={normalizedQuery} word={candidate.word} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function HighlightedCandidate({ word, query }: { word: string; query: string }): React.JSX.Element {
  if (!query || !word.toLowerCase().startsWith(query.toLowerCase())) {
    return <>{word}</>
  }
  return (
    <>
      <span className="font-semibold text-primary">{word.slice(0, query.length)}</span>
      {word.slice(query.length)}
    </>
  )
}
