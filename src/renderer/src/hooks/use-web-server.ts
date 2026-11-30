import { useEffect } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'

import type { WebServerConfig, WebServerStatus } from '../../../shared/web-server'

export const webServerStatusQueryKey = ['web-server', 'status'] as const

export function useWebServerStatus(): UseQueryResult<WebServerStatus, Error> {
  const queryClient = useQueryClient()

  useEffect(() => {
    return window.dictol.webServer.onStatusChanged((status) => {
      queryClient.setQueryData(webServerStatusQueryKey, status)
    })
  }, [queryClient])

  return useQuery({
    queryKey: webServerStatusQueryKey,
    queryFn: async () => {
      const status = await window.dictol.webServer.getStatus()
      if (!status) throw new Error('无法读取 Web 服务状态。')
      return status
    }
  })
}

export function useSaveWebServerConfig(): UseMutationResult<
  WebServerStatus,
  Error,
  WebServerConfig
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (config: WebServerConfig) => {
      const status = await window.dictol.webServer.saveConfig(config)
      if (!status) throw new Error('无法保存 Web 服务配置。')
      return status
    },
    onSuccess: (status) => {
      queryClient.setQueryData(webServerStatusQueryKey, status)
    }
  })
}

export function useStartWebServer(): UseMutationResult<WebServerStatus, Error, void> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const status = await window.dictol.webServer.start()
      if (!status) throw new Error('无法启动 Web 服务。')
      return status
    },
    onSuccess: (status) => {
      queryClient.setQueryData(webServerStatusQueryKey, status)
    }
  })
}

export function useStopWebServer(): UseMutationResult<WebServerStatus, Error, void> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const status = await window.dictol.webServer.stop()
      if (!status) throw new Error('无法停止 Web 服务。')
      return status
    },
    onSuccess: (status) => {
      queryClient.setQueryData(webServerStatusQueryKey, status)
    }
  })
}

export function useRestartWebServer(): UseMutationResult<WebServerStatus, Error, void> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const status = await window.dictol.webServer.restart()
      if (!status) throw new Error('无法重启 Web 服务。')
      return status
    },
    onSuccess: (status) => {
      queryClient.setQueryData(webServerStatusQueryKey, status)
    }
  })
}

export function useOpenWebServerUrl(): UseMutationResult<void, Error, string> {
  return useMutation({
    mutationFn: (url: string) => window.dictol.webServer.openUrl(url)
  })
}
