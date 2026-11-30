import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
  type UseMutationResult
} from '@tanstack/react-query'
import type { OcrConfig } from '../../../shared/ocr-settings'
import type { SilentOcrSettingResult, SilentOcrStatus } from '../../../shared/ocr'

const ocrConfigQueryKey = ['ocr', 'config'] as const
const silentOcrStatusQueryKey = ['ocr', 'silent-status'] as const

export function useOcrConfig(): UseQueryResult<OcrConfig, Error> {
  return useQuery({
    queryKey: ocrConfigQueryKey,
    queryFn: async () => {
      const config = await window.dictol.ocr.getConfig()
      if (!config) throw new Error('无法读取 OCR 设置。')
      return config
    }
  })
}

export function useSaveOcrConfig(): UseMutationResult<OcrConfig, Error, OcrConfig> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (config: OcrConfig) => {
      const saved = await window.dictol.ocr.saveConfig(config)
      if (!saved) throw new Error('无法保存 OCR 设置。')
      return saved
    },
    onSuccess: (config) => queryClient.setQueryData(ocrConfigQueryKey, config)
  })
}

// 静默 OCR
export function useSilentOcrStatus(): UseQueryResult<SilentOcrStatus, Error> {
  return useQuery({
    queryKey: silentOcrStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.ocr.getSilentOcrStatus()
      if (!status) throw new Error('无法读取静默 OCR 设置。')
      return status
    },
    refetchOnWindowFocus: true,
    retry: false
  })
}

export function useUpdateSilentOcrShortcut(): UseMutationResult<
  SilentOcrSettingResult,
  Error,
  string
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (shortcut: string) => {
      const result = await window.dictol.ocr.setSilentOcrShortcut(shortcut)
      if (!result) throw new Error('无法保存静默 OCR 设置。')
      return result
    },
    onSuccess: (result) => {
      if (result.ok) queryClient.setQueryData(silentOcrStatusQueryKey, result.status)
    }
  })
}
