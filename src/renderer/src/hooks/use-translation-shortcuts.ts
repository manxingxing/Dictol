import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'

import type {
  ClipboardTranslationSettingResult,
  ClipboardTranslationStatus,
  ReplaceEditableSelectionShortcutResult,
  ReplaceEditableSelectionShortcutStatus,
  ScreenshotTranslationSettingResult,
  ScreenshotTranslationStatus,
  SelectionTranslationShortcutResult,
  SelectionTranslationShortcutStatus
} from '../../../shared/translation'

export const screenshotStatusQueryKey = ['translation', 'screenshot-status'] as const
export const selectionShortcutStatusQueryKey = ['translation', 'selection-shortcut-status'] as const
export const clipboardStatusQueryKey = ['translation', 'clipboard-status'] as const
export const replaceShortcutStatusQueryKey = ['translation', 'replace-shortcut-status'] as const

// 截图翻译
export function useScreenshotTranslationStatus(): UseQueryResult<
  ScreenshotTranslationStatus,
  Error
> {
  return useQuery({
    queryKey: screenshotStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.translation.getScreenshotStatus()
      if (!status) throw new Error('无法读取截图翻译设置。')
      return status
    },
    refetchOnWindowFocus: true,
    retry: false
  })
}

export function useUpdateScreenshotShortcut(): UseMutationResult<
  ScreenshotTranslationSettingResult,
  Error,
  string
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shortcut: string) => {
      const result = await window.dictol.translation.setScreenshotShortcut(shortcut)
      if (!result) throw new Error('无法保存截图翻译设置。')
      return result
    },
    onSuccess: (result) => {
      if (result.ok) queryClient.setQueryData(screenshotStatusQueryKey, result.status)
    }
  })
}

// 剪贴板翻译
export function useClipboardTranslationStatus(): UseQueryResult<ClipboardTranslationStatus, Error> {
  return useQuery({
    queryKey: clipboardStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.translation.getClipboardShortcutStatus()
      if (!status) throw new Error('无法读取剪贴板翻译设置。')
      return status
    },
    refetchOnWindowFocus: true,
    retry: false
  })
}

export function useUpdateClipboardShortcut(): UseMutationResult<
  ClipboardTranslationSettingResult,
  Error,
  string
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shortcut: string) => {
      const result = await window.dictol.translation.setClipboardShortcut(shortcut)
      if (!result) throw new Error('无法保存剪贴板翻译设置。')
      return result
    },
    onSuccess: (result) => {
      if (result.ok) queryClient.setQueryData(clipboardStatusQueryKey, result.status)
    }
  })
}

// 划词翻译
export function useSelectionTranslationShortcutStatus(): UseQueryResult<
  SelectionTranslationShortcutStatus,
  Error
> {
  return useQuery({
    queryKey: selectionShortcutStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.translation.getSelectionShortcutStatus()
      if (!status) throw new Error('无法读取选区翻译快捷键设置。')
      return status
    },
    refetchOnWindowFocus: true,
    retry: false
  })
}

export function useUpdateSelectionTranslationShortcut(): UseMutationResult<
  SelectionTranslationShortcutResult,
  Error,
  string
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shortcut: string) => {
      const result = await window.dictol.translation.setSelectionShortcut(shortcut)
      if (!result) throw new Error('无法保存选区翻译快捷键设置。')
      return result
    },
    onSuccess: (result) => {
      if (result.ok) queryClient.setQueryData(selectionShortcutStatusQueryKey, result.status)
    }
  })
}

// 翻译并替换
export function useReplaceEditableSelectionShortcutStatus(): UseQueryResult<
  ReplaceEditableSelectionShortcutStatus,
  Error
> {
  return useQuery({
    queryKey: replaceShortcutStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.translation.getReplaceShortcutStatus()
      if (!status) throw new Error('无法读取翻译并替换快捷键设置。')
      return status
    },
    refetchOnWindowFocus: true,
    retry: false
  })
}

export function useUpdateReplaceEditableSelectionShortcut(): UseMutationResult<
  ReplaceEditableSelectionShortcutResult,
  Error,
  string
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shortcut: string) => {
      const result = await window.dictol.translation.setReplaceShortcut(shortcut)
      if (!result) throw new Error('无法保存翻译并替换快捷键设置。')
      return result
    },
    onSuccess: (result) => {
      if (result.ok) queryClient.setQueryData(replaceShortcutStatusQueryKey, result.status)
    }
  })
}
