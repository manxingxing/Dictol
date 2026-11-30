import { List, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle
} from '@/components/ui/drawer'
import type { WebLookupMatch } from './api'

type DictionaryDirectoryDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dictionaries: readonly WebLookupMatch[]
  activeDictionaryId: string | null
  onSelectDictionary: (dictionaryId: string) => void
}

export function DictionaryDirectoryDrawer({
  open,
  onOpenChange,
  dictionaries,
  activeDictionaryId,
  onSelectDictionary
}: DictionaryDirectoryDrawerProps): React.JSX.Element | null {
  if (dictionaries.length < 2) return null

  return (
    <>
      <Button
        aria-label="打开词典目录"
        className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 h-10 gap-1.5 rounded-full border border-[var(--border-strong)] bg-card px-3.5 text-[13px] font-medium text-foreground shadow-lg hover:border-primary hover:bg-[var(--surface-hover)]"
        onClick={() => onOpenChange(true)}
        type="button"
        variant="outline"
      >
        <List className="size-4 shrink-0" />
        <span>目录</span>
        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-soft)] px-1.5 text-[11px] font-semibold tabular-nums text-primary">
          {dictionaries.length}
        </span>
      </Button>

      <Drawer onOpenChange={onOpenChange} open={open} showSwipeHandle swipeDirection="down">
        <DrawerContent className="mx-auto max-w-[540px] rounded-t-2xl border-t border-border bg-card shadow-2xl sm:border-x">
          <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[var(--border-strong)]" />
          <DrawerHeader className="flex flex-row items-center justify-between border-b border-border px-4 pb-3 pt-2">
            <div className="flex items-baseline gap-2">
              <DrawerTitle className="text-sm font-semibold">词典目录</DrawerTitle>
              <span className="text-xs tabular-nums text-muted-foreground">
                {dictionaries.length} 本命中
              </span>
            </div>
            <DrawerClose
              render={
                <Button
                  aria-label="关闭词典目录"
                  className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <X className="size-4" />
                </Button>
              }
            />
          </DrawerHeader>

          <ul className="max-h-[60dvh] overflow-y-auto overscroll-contain px-2 py-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {dictionaries.map((dictionary, index) => {
              const isActive = dictionary.dictionaryId === activeDictionaryId
              return (
                <li key={dictionary.dictionaryId}>
                  <button
                    className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                      isActive
                        ? 'bg-[var(--accent-soft)] font-semibold text-primary'
                        : 'text-foreground hover:bg-[var(--surface-hover)] active:bg-[var(--surface-pressed)]'
                    }`}
                    onClick={() => {
                      onSelectDictionary(dictionary.dictionaryId)
                      onOpenChange(false)
                    }}
                    type="button"
                  >
                    <span
                      className={`w-6 shrink-0 text-xs font-semibold tabular-nums ${
                        isActive ? 'text-primary' : 'text-muted-foreground'
                      }`}
                    >
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{dictionary.dictionaryName}</span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                      />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </DrawerContent>
      </Drawer>
    </>
  )
}
