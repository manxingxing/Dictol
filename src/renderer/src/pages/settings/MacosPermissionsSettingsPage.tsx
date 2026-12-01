import { CheckCircle2, ShieldAlert } from 'lucide-react'
import { Navigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { SettingsList, SettingsSection } from '@/components/settings/SettingsSection'
import {
  useOpenInputMonitoringSettings,
  useOpenScreenCaptureSettings,
  useRequestWordCaptureAccess,
  useWordCaptureStatus
} from '@/hooks/use-word-capture-shortcuts'

export function MacosPermissionsSettingsPage(): React.JSX.Element {
  const isMac = typeof window !== 'undefined' && window.dictol?.platform === 'darwin'
  if (!isMac) {
    return <Navigate to="/settings/appearance" replace />
  }

  return <MacosPermissionsContent />
}

function MacosPermissionsContent(): React.JSX.Element {
  const captureStatusQuery = useWordCaptureStatus()
  const requestAccessMutation = useRequestWordCaptureAccess()
  const openInputMonitoringMutation = useOpenInputMonitoringSettings()
  const openScreenCaptureMutation = useOpenScreenCaptureSettings()
  const captureStatus = captureStatusQuery.data

  return (
    <SettingsSection
      title="系统权限"
      description="需要以下权限读取选区、鼠标下文字，并响应跨应用取词"
    >
      {!captureStatus && captureStatusQuery.isError ? (
        <SettingsList>
          <div className="bg-card px-4 py-5 text-sm text-destructive" role="alert">
            {captureStatusQuery.error.message}
          </div>
        </SettingsList>
      ) : !captureStatus ? (
        <SettingsList>
          <div className="bg-card px-4 py-5 text-sm text-muted-foreground">正在检查权限状态…</div>
        </SettingsList>
      ) : (
        <SettingsList>
          <div className="flex items-start justify-between gap-6 border-b border-border bg-card px-4 py-4">
            <div className="flex min-w-0 gap-3">
              {captureStatus.trusted ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
              ) : (
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-sm font-medium">辅助功能</p>
                  <span className="text-xs text-muted-foreground">
                    {captureStatus.trusted ? '已开启' : '尚未开启'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  用于读取其他应用中的选中文本，以及鼠标下的文字和位置。
                </p>
                {!captureStatus.trusted && (
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">
                    点击“开启辅助功能”，然后在系统设置中允许 Dictol。
                  </p>
                )}
                {requestAccessMutation.isError && (
                  <FieldError className="mt-2 text-xs leading-5">
                    {requestAccessMutation.error.message}
                  </FieldError>
                )}
              </div>
            </div>
            {!captureStatus.trusted && (
              <Button
                className="shrink-0"
                disabled={requestAccessMutation.isPending}
                onClick={() => requestAccessMutation.mutate()}
                size="sm"
                variant="outline"
              >
                开启辅助功能
              </Button>
            )}
          </div>

          <div className="flex items-start justify-between gap-6 border-b border-border bg-card px-4 py-4">
            <div className="flex min-w-0 gap-3">
              <ShieldAlert className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">输入监控</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  用于感知划词结束和弹窗外点击，改善划词工具栏与解释弹窗体验。
                  <span className="mt-1 block">Dictol 不保存或上传键盘输入。</span>
                </p>
                <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-xs leading-5 text-muted-foreground">
                  <li>打开“输入监控”设置。</li>
                  <li>在应用列表中开启 Dictol。</li>
                  <li>退出并重新打开 Dictol。</li>
                </ol>
                {openInputMonitoringMutation.isError && (
                  <FieldError className="mt-2 text-xs leading-5">
                    {openInputMonitoringMutation.error.message}
                  </FieldError>
                )}
              </div>
            </div>
            <Button
              className="shrink-0"
              disabled={openInputMonitoringMutation.isPending}
              onClick={() => openInputMonitoringMutation.mutate()}
              size="sm"
              variant="outline"
            >
              {openInputMonitoringMutation.isPending ? '正在打开…' : '打开输入监控设置'}
            </Button>
          </div>

          <div className="flex items-start justify-between gap-6 bg-card px-4 py-4">
            <div className="flex min-w-0 gap-3">
              {captureStatus.screenCapturePermission === 'granted' ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
              ) : (
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-sm font-medium">屏幕录制</p>
                  <span className="text-xs text-muted-foreground">
                    {captureStatus.screenCapturePermission === 'granted' ? '已开启' : '未开启'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  用于识别图片或者视频中的文字和位置
                </p>
                {openScreenCaptureMutation.isError && (
                  <p className="mt-2 text-xs text-destructive" role="alert">
                    {openScreenCaptureMutation.error.message}
                  </p>
                )}
              </div>
            </div>
            <Button
              className="shrink-0"
              disabled={openScreenCaptureMutation.isPending}
              onClick={() => openScreenCaptureMutation.mutate()}
              size="sm"
              variant="outline"
            >
              打开屏幕录制设置
            </Button>
          </div>
        </SettingsList>
      )}
    </SettingsSection>
  )
}
