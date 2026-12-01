import { useEffect } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { WindowTitleBar } from '@/components/WindowTitleBar'
import { Sidebar } from '@/components/Sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useWindowWidthThreshold } from '@/hooks/use-window-width-threshold'
import { useAppChrome } from '@/hooks/use-app-chrome'
import { useMainWindowChrome } from '@/hooks/use-main-window-chrome'
import { useAppStore } from '@/stores/app-store'
import type { AppMenuAction } from '../../../shared/app-menu'

const menuRoutes: Partial<Record<AppMenuAction, string>> = {
  search: '/search',
  translation: '/translation',
  history: '/history',
  wordbooks: '/wordbooks',
  excerpts: '/excerpts',
  'local-dictionaries': '/dictionaries/local',
  'online-dictionaries': '/dictionaries/online',
  'dictionary-groups': '/dictionaries/groups',
  settings: '/settings',
  about: '/settings/about'
}

export function AppLayout(): React.JSX.Element {
  const navigate = useNavigate()
  const sidebarOpen = useAppStore((state) => state.sidebarOpen)
  const setSearchQuery = useAppStore((state) => state.setSearchQuery)
  const setDictionaryLayout = useAppStore((state) => state.setDictionaryLayout)
  const setDictionaryDisplay = useAppStore((state) => state.setDictionaryDisplay)

  useWindowWidthThreshold()
  useAppChrome()
  useMainWindowChrome()

  useEffect(
    () =>
      window.dictol.app.onMenuAction((action) => {
        const route = menuRoutes[action]
        if (route) void navigate(route)
        else if (action === 'back') void navigate(-1)
        else if (action === 'forward') void navigate(1)
        else if (action === 'toggle-sidebar') useAppStore.getState().toggleSidebar()
        else if (action === 'toggle-compact-mode') useAppStore.getState().toggleCompactMode()
      }),
    [navigate]
  )

  useEffect(() => {
    let active = true
    void window.dictol.app.getRunningDictionaryLayout().then((layout) => {
      if (active && layout) setDictionaryLayout(layout)
    })
    void window.dictol.app.getDictionaryDisplay().then((display) => {
      if (active && display) setDictionaryDisplay(display)
    })
    return () => {
      active = false
    }
  }, [setDictionaryDisplay, setDictionaryLayout])

  useEffect(() => {
    return window.dictol.wordCapture.onEvent((event) => {
      if (event.type === 'permission-required') {
        toast.warning('需要开启辅助功能权限，才能读取其他软件中选中的文字。')
        void navigate(
          window.dictol.platform === 'darwin' ? '/settings/permissions' : '/settings/capture'
        )
        return
      }
      if (event.type === 'empty') {
        toast.info('没有检测到选中的文字，请先选择一个单词。')
        return
      }
      toast.error(event.message)
    })
  }, [navigate])

  // deeplink, 'open in main window from explanation window', 'goto word from dictionary browser'
  useEffect(() => {
    return window.dictol.app.onSearchRequest((request) => {
      console.log(
        `received search request ${request.term} in dictionary(#${request.dictionaryId}) from ${request.source}`
      )
      if (!request.term) return

      setSearchQuery(request.term)
      const params = new URLSearchParams()
      if (request.dictionaryId) {
        params.set('dictionaryId', request.dictionaryId)
        params.set('focusDictionaryId', request.dictionaryId)
      }
      const query = params.toString() ? `?${params}` : ''
      void navigate(`/search/${encodeURIComponent(request.term)}${query}`)
    })
  }, [navigate, setSearchQuery])

  return (
    <TooltipProvider>
      <div className="relative flex h-screen min-h-0 flex-col text-foreground">
        <WindowTitleBar />

        <div className="app-chrome-surface flex min-h-0 flex-1 flex-row overflow-hidden">
          {sidebarOpen && <Sidebar />}

          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-t-lg border-t border-l bg-background">
            <Outlet />
          </main>
        </div>
      </div>
    </TooltipProvider>
  )
}
