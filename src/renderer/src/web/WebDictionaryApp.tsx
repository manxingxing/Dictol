import { useCallback, useEffect, useRef, useState } from 'react'
import { Clock, LoaderCircle, Search, X } from 'lucide-react'

import appIconUrl from '@/assets/icon_320x320.png'
import { Button } from '@/components/ui/button'
import {
  createAggregateIframeUrl,
  getAuthStatus,
  getWebInfo,
  lookupTerm,
  searchCandidates,
  UnauthorizedError,
  type WebInfoResponse,
  type WebLookupEntry,
  type WebSearchCandidate
} from './api'
import { AuthGate } from './AuthGate'
import { DictionaryDirectoryDrawer } from './DictionaryDirectoryDrawer'
import {
  clearLocalHistory,
  readLocalHistory,
  recordLocalHistory,
  removeLocalHistoryItem
} from './history'
import { SearchOverlay } from './SearchOverlay'

type AuthState = 'checking' | 'required' | 'ready'

type SectionOffset = {
  dictionaryId: string
  top: number
}

type LookupResponse =
  | { requestKey: string; status: 'found'; term: string; anchor?: string; entry: WebLookupEntry }
  | { requestKey: string; status: 'not-found'; term: string; suggestions: WebSearchCandidate[] }
  | { requestKey: string; status: 'error'; term: string; message: string }

const DEFAULT_IFRAME_HEIGHT = 360

function readQueryFromLocation(): { term: string; anchor?: string } {
  const params = new URLSearchParams(window.location.search)
  const term = (params.get('q') ?? '').trim()
  const anchor = window.location.hash
    ? decodeURIComponent(window.location.hash.slice(1))
    : undefined
  return { term, anchor }
}

function writeQueryToLocation(
  term: string,
  anchor?: string,
  mode: 'push' | 'replace' = 'push'
): void {
  const url = new URL(window.location.href)
  if (term) url.searchParams.set('q', term)
  else url.searchParams.delete('q')
  url.hash = anchor ? `#${encodeURIComponent(anchor)}` : ''
  if (mode === 'replace') window.history.replaceState(null, '', url)
  else window.history.pushState(null, '', url)
}

export function WebDictionaryApp(): React.JSX.Element {
  const [authState, setAuthState] = useState<AuthState>('checking')
  const [info, setInfo] = useState<WebInfoResponse | null>(null)
  const [history, setHistory] = useState<string[]>(() => readLocalHistory())
  const [activeTerm, setActiveTerm] = useState<string>(() => readQueryFromLocation().term)
  const [activeAnchor, setActiveAnchor] = useState<string | undefined>(
    () => readQueryFromLocation().anchor
  )
  const [reloadNonce, setReloadNonce] = useState(0)
  const [lookupResponse, setLookupResponse] = useState<LookupResponse | null>(null)
  const [loadedIframeKey, setLoadedIframeKey] = useState<string | null>(null)
  const [iframeLayout, setIframeLayout] = useState<{
    requestKey: string
    height: number
    sections: SectionOffset[]
  } | null>(null)
  const [activeDictionaryState, setActiveDictionaryState] = useState<{
    requestKey: string
    dictionaryId: string
  } | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [searchSession, setSearchSession] = useState<{
    open: boolean
    id: number
    initialQuery: string
    selectInitialText: boolean
  }>({ open: false, id: 0, initialQuery: '', selectInitialText: false })

  const headerRef = useRef<HTMLElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const currentRequestKey = activeTerm ? `${activeTerm}#${activeAnchor ?? ''}@${reloadNonce}` : ''

  const handleUnauthorized = useCallback(() => {
    setAuthState('required')
    setSearchSession((prev) => ({ ...prev, open: false }))
    setDrawerOpen(false)
  }, [])

  // Lock background page scroll only while full-screen search overlay is open
  useEffect(() => {
    if (!searchSession.open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [searchSession.open])

  useEffect(() => {
    let active = true
    void getAuthStatus()
      .then((status) => {
        if (!active) return
        setAuthState(status.authRequired && !status.authenticated ? 'required' : 'ready')
      })
      .catch(() => {
        if (active) setAuthState('ready')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (authState !== 'ready') return
    const controller = new AbortController()
    void getWebInfo(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setInfo(data)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof UnauthorizedError) handleUnauthorized()
      })
    return () => controller.abort()
  }, [authState, handleUnauthorized])

  const openTerm = useCallback(
    (
      rawTerm: string,
      options: { anchor?: string; historyMode?: 'push' | 'replace' | 'none' } = {}
    ) => {
      const term = rawTerm.trim()
      setSearchSession((prev) => ({ ...prev, open: false }))
      setDrawerOpen(false)
      window.scrollTo({ top: 0, behavior: 'instant' })
      if (!term) {
        setActiveTerm('')
        setActiveAnchor(undefined)
        if (options.historyMode !== 'none') writeQueryToLocation('', undefined, options.historyMode)
        return
      }
      setActiveTerm(term)
      setActiveAnchor(options.anchor)
      if (options.historyMode === 'none') {
        setReloadNonce((n) => n + 1)
      } else {
        writeQueryToLocation(term, options.anchor, options.historyMode ?? 'push')
      }
    },
    []
  )

  useEffect(() => {
    const onPopState = (): void => {
      const { term, anchor } = readQueryFromLocation()
      setSearchSession((prev) => ({ ...prev, open: false }))
      setDrawerOpen(false)
      window.scrollTo({ top: 0, behavior: 'instant' })
      setActiveTerm(term)
      setActiveAnchor(anchor)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    document.title = activeTerm ? `${activeTerm} · Dictol` : 'Dictol 词典'
  }, [activeTerm])

  useEffect(() => {
    if (authState !== 'ready' || !activeTerm) return

    const controller = new AbortController()
    void lookupTerm(activeTerm, controller.signal)
      .then(async (entry) => {
        if (controller.signal.aborted) return
        if (entry) {
          setLookupResponse({
            requestKey: currentRequestKey,
            status: 'found',
            term: activeTerm,
            anchor: activeAnchor,
            entry
          })
          setHistory((current) => recordLocalHistory(current, entry.word))
          return
        }
        const suggestions = await searchCandidates(activeTerm, 12, controller.signal).catch(
          () => []
        )
        if (controller.signal.aborted) return
        setLookupResponse({
          requestKey: currentRequestKey,
          status: 'not-found',
          term: activeTerm,
          suggestions
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof UnauthorizedError) {
          handleUnauthorized()
          return
        }
        setLookupResponse({
          requestKey: currentRequestKey,
          status: 'error',
          term: activeTerm,
          message: error instanceof Error ? error.message : '无法加载词条，请稍后重试。'
        })
      })

    return () => controller.abort()
  }, [activeAnchor, activeTerm, authState, currentRequestKey, handleUnauthorized])

  const scrollWindowToIframeOffset = useCallback(
    (iframeLocalTop: number, behavior: ScrollBehavior = 'smooth') => {
      const iframe = iframeRef.current
      if (!iframe) return
      const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 0
      const iframeDocTop = window.scrollY + iframe.getBoundingClientRect().top
      const targetTop = Math.max(0, Math.round(iframeDocTop + iframeLocalTop - headerHeight - 8))
      window.scrollTo({ top: targetTop, behavior })
    },
    []
  )

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return
      const payload = event.data as {
        source?: unknown
        type?: unknown
        word?: unknown
        anchor?: unknown
        dictionaryId?: unknown
        height?: unknown
        top?: unknown
        behavior?: unknown
        sections?: unknown
      } | null
      if (!payload || payload.source !== 'dictol-web-entry') return

      if (payload.type === 'lookup' && typeof payload.word === 'string') {
        const anchor = typeof payload.anchor === 'string' ? payload.anchor : undefined
        openTerm(payload.word, { anchor, historyMode: 'push' })
        return
      }

      if (payload.type === 'layout' && typeof payload.height === 'number') {
        const sections: SectionOffset[] = Array.isArray(payload.sections)
          ? payload.sections.filter(
              (item): item is SectionOffset =>
                typeof item === 'object' &&
                item !== null &&
                typeof (item as SectionOffset).dictionaryId === 'string' &&
                typeof (item as SectionOffset).top === 'number'
            )
          : []
        setIframeLayout({
          requestKey: currentRequestKey,
          height: Math.max(DEFAULT_IFRAME_HEIGHT, Math.ceil(payload.height)),
          sections
        })
        return
      }

      if (payload.type === 'scroll-target' && typeof payload.top === 'number') {
        if (typeof payload.dictionaryId === 'string') {
          setActiveDictionaryState({
            requestKey: currentRequestKey,
            dictionaryId: payload.dictionaryId
          })
        }
        scrollWindowToIframeOffset(
          payload.top,
          payload.behavior === 'instant' ? 'instant' : 'smooth'
        )
        return
      }

      if (payload.type === 'scroll-to-y' && typeof payload.top === 'number') {
        scrollWindowToIframeOffset(
          payload.top,
          payload.behavior === 'instant' ? 'instant' : 'smooth'
        )
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [currentRequestKey, openTerm, scrollWindowToIframeOffset])

  // Sync active dictionary in Bottom Sheet drawer directly from outer window scroll
  useEffect(() => {
    const sections = iframeLayout?.requestKey === currentRequestKey ? iframeLayout.sections : []
    if (sections.length < 2) return

    const updateActive = (): void => {
      const iframe = iframeRef.current
      if (!iframe) return
      const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 0
      const iframeViewportTop = iframe.getBoundingClientRect().top
      const activeLine = headerHeight + 24

      let currentId = sections[0]!.dictionaryId
      for (const section of sections) {
        if (iframeViewportTop + section.top <= activeLine) {
          currentId = section.dictionaryId
        } else {
          break
        }
      }
      setActiveDictionaryState((prev) =>
        prev?.requestKey === currentRequestKey && prev.dictionaryId === currentId
          ? prev
          : { requestKey: currentRequestKey, dictionaryId: currentId }
      )
    }

    window.addEventListener('scroll', updateActive, { passive: true })
    window.addEventListener('resize', updateActive, { passive: true })
    return () => {
      window.removeEventListener('scroll', updateActive)
      window.removeEventListener('resize', updateActive)
    }
  }, [currentRequestKey, iframeLayout])

  const openSearchOverlay = (initial: string, selectText: boolean): void => {
    setDrawerOpen(false)
    setSearchSession((prev) => ({
      open: true,
      id: prev.id + 1,
      initialQuery: initial,
      selectInitialText: selectText
    }))
  }

  const handleJumpToDictionary = (dictionaryId: string): void => {
    setActiveDictionaryState({ requestKey: currentRequestKey, dictionaryId })
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dictol-web:scroll-to-dictionary', dictionaryId, behavior: 'smooth' },
      window.location.origin
    )
  }

  const postViewportToIframe = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dictol-web:set-viewport', height: window.innerHeight },
      window.location.origin
    )
  }, [])

  useEffect(() => {
    window.addEventListener('resize', postViewportToIframe, { passive: true })
    return () => window.removeEventListener('resize', postViewportToIframe)
  }, [postViewportToIframe])

  if (authState === 'checking') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    )
  }

  if (authState === 'required') {
    return <AuthGate onAuthenticated={() => setAuthState('ready')} />
  }

  const scopeLabel = info
    ? info.groupName
      ? `${info.groupName} · ${info.dictionaryCount} 本词典`
      : `${info.dictionaryCount} 本词典`
    : ''

  const currentLookup =
    activeTerm && lookupResponse?.requestKey === currentRequestKey ? lookupResponse : null
  const isLookupLoading = Boolean(activeTerm) && currentLookup === null
  const matchedDictionaries =
    currentLookup?.status === 'found' ? currentLookup.entry.dictionaries : []
  const iframeKey =
    currentLookup?.status === 'found' ? `${currentRequestKey}:${currentLookup.entry.word}` : ''
  const isIframeLoading = Boolean(iframeKey) && loadedIframeKey !== iframeKey
  const iframeHeight =
    iframeLayout?.requestKey === currentRequestKey ? iframeLayout.height : DEFAULT_IFRAME_HEIGHT
  const activeDictionaryId =
    activeDictionaryState?.requestKey === currentRequestKey
      ? activeDictionaryState.dictionaryId
      : (matchedDictionaries[0]?.dictionaryId ?? null)

  return (
    <div
      className={`relative flex min-h-dvh flex-col text-foreground ${
        activeTerm ? 'bg-[var(--surface-reading)]' : 'bg-background'
      }`}
    >
      {!activeTerm ? (
        /* ── Home / Empty State (Natural outer window scroll) ── */
        <>
          <header className="sticky top-0 z-20 bg-[var(--surface-toolbar)] px-4 pb-2 pt-[calc(0.875rem+env(safe-area-inset-top))]">
            <div className="mx-auto flex max-w-[760px] items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img alt="" className="size-7 rounded-lg" src={appIconUrl} />
                <span className="text-[15px] font-semibold tracking-tight">Dictol</span>
              </div>
              {scopeLabel && (
                <span className="truncate text-xs tabular-nums text-muted-foreground">
                  {scopeLabel}
                </span>
              )}
            </div>
          </header>

          <main className="flex-1 px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-4">
            <div className="mx-auto max-w-[760px]">
              <button
                aria-label="打开查词搜索"
                className="flex h-12 w-full items-center gap-2.5 rounded-[10px] border border-[var(--border-strong)] bg-card px-3.5 text-left text-[15px] text-muted-foreground transition-colors hover:border-ring active:bg-[var(--surface-hover)]"
                onClick={() => openSearchOverlay('', false)}
                type="button"
              >
                <Search className="size-[17px] shrink-0" />
                <span>搜索单词或词组…</span>
              </button>

              {history.length > 0 ? (
                <section aria-label="最近查询" className="mt-6">
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <h2 className="text-xs font-semibold text-muted-foreground">最近查询</h2>
                    <Button
                      className="h-7 px-2 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary"
                      onClick={() => setHistory(clearLocalHistory())}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      清空
                    </Button>
                  </div>
                  <ul className="divide-y divide-border border-t border-border">
                    {history.map((word) => (
                      <li className="flex items-center" key={word.toLowerCase()}>
                        <button
                          className="flex h-12 min-w-0 flex-1 items-center gap-2.5 px-1 text-left text-[15px] text-foreground transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-pressed)]"
                          onClick={() => openTerm(word)}
                          type="button"
                        >
                          <Clock className="size-4 shrink-0 text-muted-foreground" />
                          <span className="truncate">{word}</span>
                        </button>
                        <Button
                          aria-label={`移除 ${word}`}
                          className="size-10 shrink-0 text-muted-foreground hover:text-foreground"
                          onClick={() =>
                            setHistory((current) => removeLocalHistoryItem(current, word))
                          }
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : (
                <p className="px-4 py-12 text-center text-sm text-muted-foreground">
                  点击上方搜索框输入单词，结果将自动聚合所有开放词典。
                </p>
              )}
            </div>
          </main>
        </>
      ) : (
        /* ── Reading View: Sticky Search Bar + Outer Window Scroll + Auto-Resizing Iframe ── */
        <>
          <header
            ref={headerRef}
            className="sticky top-0 z-30 border-b border-border bg-[var(--surface-toolbar)]/95 px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-sm"
          >
            <div className="mx-auto flex max-w-[760px] items-center gap-1.5">
              <div className="flex h-[42px] min-w-0 flex-1 items-center gap-1 rounded-[10px] border border-[var(--border-strong)] bg-card pl-3 pr-1 transition-colors hover:border-ring">
                <button
                  aria-label="修改搜索词"
                  className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => openSearchOverlay(activeTerm, true)}
                  type="button"
                >
                  <Search className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate text-[15px] font-medium text-foreground">
                    {activeTerm}
                  </span>
                </button>
                <Button
                  aria-label="清空并搜索新词"
                  className="size-8 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
                  onClick={() => openSearchOverlay('', false)}
                  size="icon"
                  title="清空并搜索新词"
                  type="button"
                  variant="ghost"
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            {(isLookupLoading || isIframeLoading) && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden"
              >
                <div className="web-loading-bar h-full bg-primary" />
              </div>
            )}
          </header>

          <main className="relative flex-1 bg-[var(--surface-reading)]">
            {currentLookup?.status === 'found' && (
              <iframe
                ref={iframeRef}
                className="block w-full border-0 bg-[var(--surface-reading)]"
                key={iframeKey}
                onLoad={() => {
                  setLoadedIframeKey(iframeKey)
                  postViewportToIframe()
                }}
                scrolling="no"
                src={createAggregateIframeUrl(currentLookup.entry.word, currentLookup.anchor)}
                style={{ height: `${iframeHeight}px` }}
                title={`${currentLookup.entry.word} 释义`}
              />
            )}

            {currentLookup?.status === 'not-found' && (
              <div className="px-4 py-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
                <div className="mx-auto max-w-[760px]">
                  <div className="py-4 text-center">
                    <h2 className="text-base font-semibold text-foreground">
                      未找到「{currentLookup.term}」
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      当前开放词典中无精确词条
                      {currentLookup.suggestions.length > 0 ? '，可从下方相近拼写继续查找。' : '。'}
                    </p>
                  </div>

                  {currentLookup.suggestions.length > 0 && (
                    <div className="mt-4 overflow-hidden rounded-[10px] border border-border bg-card">
                      <div className="border-b border-border px-3.5 py-2.5 text-xs font-semibold text-muted-foreground">
                        相近拼写建议
                      </div>
                      <ul className="divide-y divide-border px-1.5 py-1">
                        {currentLookup.suggestions.map((item) => (
                          <li key={item.word.toLowerCase()}>
                            <button
                              className="flex min-h-12 w-full items-center rounded-lg px-2.5 text-left text-[15px] text-foreground transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-pressed)]"
                              onClick={() => openTerm(item.word)}
                              type="button"
                            >
                              <span className="truncate">{item.word}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {currentLookup?.status === 'error' && (
              <div className="flex min-h-[50dvh] flex-col items-center justify-center gap-3 px-6 text-center">
                <p className="text-sm text-destructive">{currentLookup.message}</p>
                <Button
                  onClick={() => openTerm(currentLookup.term, { historyMode: 'none' })}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  重试
                </Button>
              </div>
            )}
          </main>

          <DictionaryDirectoryDrawer
            activeDictionaryId={activeDictionaryId}
            dictionaries={matchedDictionaries}
            onOpenChange={setDrawerOpen}
            onSelectDictionary={handleJumpToDictionary}
            open={drawerOpen}
          />
        </>
      )}

      {searchSession.open && (
        <SearchOverlay
          history={history}
          initialQuery={searchSession.initialQuery}
          key={searchSession.id}
          onClearHistory={() => setHistory(clearLocalHistory())}
          onClose={() => setSearchSession((prev) => ({ ...prev, open: false }))}
          onRemoveHistory={(word) => setHistory((current) => removeLocalHistoryItem(current, word))}
          onSelectWord={(word) => openTerm(word, { historyMode: 'push' })}
          onUnauthorized={handleUnauthorized}
          selectInitialText={searchSession.selectInitialText}
        />
      )}
    </div>
  )
}
