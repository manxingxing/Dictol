import { useMemo, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronsUpDown,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  LoaderCircle,
  RefreshCw,
  Shuffle
} from 'lucide-react'
import { toast } from 'sonner'

import { SettingsList, SettingsRow, SettingsSection } from '@/components/settings/SettingsSection'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useDictionarySearchGroups } from '@/hooks/use-dictionary-entries'
import {
  useOpenWebServerUrl,
  useRestartWebServer,
  useSaveWebServerConfig,
  useStartWebServer,
  useStopWebServer,
  useWebServerStatus
} from '@/hooks/use-web-server'
import { encodeQrCode, qrMatrixToSvgPath } from '@/lib/qr-code'
import {
  MAX_WEB_SERVER_AUTH_TOKEN_LENGTH,
  MAX_WEB_SERVER_PORT,
  MIN_WEB_SERVER_PORT,
  type WebServerConfig
} from '../../../../shared/web-server'

function generateAccessToken(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  const chars = Array.from(bytes, (value) => alphabet[value % alphabet.length]!)
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

export function WebServerSettingsPage(): React.JSX.Element {
  const { data: status, isLoading, isError, error } = useWebServerStatus()
  const { data: groups = [] } = useDictionarySearchGroups()
  const saveConfig = useSaveWebServerConfig()
  const startServer = useStartWebServer()
  const stopServer = useStopWebServer()
  const restartServer = useRestartWebServer()
  const openUrl = useOpenWebServerUrl()

  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [tokenDraft, setTokenDraft] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [selectedLanUrl, setSelectedLanUrl] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)

  const busy =
    saveConfig.isPending || startServer.isPending || stopServer.isPending || restartServer.isPending

  const config = status?.config
  const selectedGroupId = config?.dictionaryGroupId?.toString()
  const selectedGroup = groups.find((group) => group.id === selectedGroupId)
  const portValue = portDraft ?? (config ? String(config.port) : '')
  const tokenValue = tokenDraft ?? config?.authToken ?? ''
  const portDirty = config !== undefined && portDraft !== null && portDraft !== String(config.port)
  const tokenDirty =
    config !== undefined && tokenDraft !== null && tokenDraft.trim() !== config.authToken

  const activeLanUrl = (() => {
    const urls = status?.lanUrls ?? []
    if (urls.length === 0) return null
    if (selectedLanUrl && urls.includes(selectedLanUrl)) return selectedLanUrl
    return urls[0] ?? null
  })()

  const qrTargetUrl = (() => {
    if (!status?.running || !config?.allowLan || !activeLanUrl) return null
    if (!config.authEnabled || !config.authToken) return activeLanUrl
    const url = new URL(activeLanUrl)
    url.searchParams.set('token', config.authToken)
    return url.href
  })()

  const qrSvg = useMemo(() => {
    if (!qrTargetUrl) return null
    try {
      const matrix = encodeQrCode(qrTargetUrl)
      return { size: matrix.size, path: qrMatrixToSvgPath(matrix) }
    } catch {
      return null
    }
  }, [qrTargetUrl])

  const commitConfig = async (next: WebServerConfig, successMessage?: string): Promise<boolean> => {
    try {
      await saveConfig.mutateAsync(next)
      if (successMessage) toast.success(successMessage)
      return true
    } catch (err) {
      toast.error(getErrorMessage(err, '保存 Web 服务配置失败'))
      return false
    }
  }

  const handleToggleRunning = async (): Promise<void> => {
    if (!status) return
    try {
      if (status.running) {
        await stopServer.mutateAsync()
        toast.success('Web 词典服务已停止')
      } else {
        await startServer.mutateAsync()
        toast.success('Web 词典服务已启动')
      }
    } catch (err) {
      toast.error(getErrorMessage(err, status.running ? '停止服务失败' : '启动服务失败'))
    }
  }

  const handleRestart = async (): Promise<void> => {
    try {
      await restartServer.mutateAsync()
      toast.success('Web 词典服务已重启')
    } catch (err) {
      toast.error(getErrorMessage(err, '重启 Web 服务失败'))
    }
  }

  const handleSavePort = async (): Promise<void> => {
    if (!config) return
    const parsed = Number(portValue.trim())
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < MIN_WEB_SERVER_PORT ||
      parsed > MAX_WEB_SERVER_PORT
    ) {
      toast.error(`端口号必须是 ${MIN_WEB_SERVER_PORT}–${MAX_WEB_SERVER_PORT} 之间的整数`)
      return
    }
    const ok = await commitConfig({ ...config, port: parsed }, `监听端口已更新为 ${parsed}`)
    if (ok) setPortDraft(null)
  }

  const handleToggleAllowLan = async (checked: boolean): Promise<void> => {
    if (!config) return
    await commitConfig(
      { ...config, allowLan: checked },
      checked ? '已开启局域网访问' : '已切换为仅本机访问'
    )
  }

  const handleGroupChange = async (groupId: string | undefined): Promise<void> => {
    if (!config) return
    const dictionaryGroupId = groupId === undefined ? undefined : Number(groupId)
    const ok = await commitConfig({ ...config, dictionaryGroupId }, '开放词典范围已更新')
    if (ok) setGroupPickerOpen(false)
  }

  const handleToggleAuth = async (checked: boolean): Promise<void> => {
    if (!config) return
    const nextToken = checked && !config.authToken ? generateAccessToken() : config.authToken
    const ok = await commitConfig(
      { ...config, authEnabled: checked, authToken: nextToken },
      checked ? '已启用访问密码保护' : '已关闭访问密码保护'
    )
    if (ok) setTokenDraft(null)
  }

  const handleSaveToken = async (): Promise<void> => {
    if (!config) return
    const normalized = tokenValue.trim()
    if (config.authEnabled && !normalized) {
      toast.error('启用访问保护时必须填写访问密码')
      return
    }
    if (normalized.length > MAX_WEB_SERVER_AUTH_TOKEN_LENGTH) {
      toast.error(`访问密码长度不能超过 ${MAX_WEB_SERVER_AUTH_TOKEN_LENGTH} 个字符`)
      return
    }
    const ok = await commitConfig({ ...config, authToken: normalized }, '访问密码已更新')
    if (ok) setTokenDraft(null)
  }

  const handleGenerateToken = async (): Promise<void> => {
    if (!config) return
    const generated = generateAccessToken()
    const ok = await commitConfig({ ...config, authToken: generated }, '已生成新的访问密码')
    if (ok) {
      setTokenDraft(null)
      setShowToken(true)
    }
  }

  const handleCopy = async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      toast.success('已复制到剪贴板')
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1500)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        <span>正在读取 Web 服务状态…</span>
      </div>
    )
  }

  if (isError || !status || !config) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        {getErrorMessage(error, '无法加载 Web 服务设置，请稍后重试。')}
      </div>
    )
  }

  return (
    <div>
      <SettingsSection
        title="服务状态"
        description=""
      >
        <SettingsList>
          <SettingsRow
            label="Web 词典服务"
            description="在本机启动一个 Web 服务，允许其他设备通过浏览器访问查词功能"
          >
            <Switch
              aria-label="Web 词典服务"
              checked={status.running}
              disabled={busy}
              onCheckedChange={() => void handleToggleRunning()}
            />
          </SettingsRow>

          {status.needsRestart && status.running && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/50 px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-foreground">
                <AlertCircle className="size-4 shrink-0 text-primary" />
                <span>词典列表已变动，重启 Web 服务后新导入或删除的词典才会生效。</span>
              </div>
              <Button
                disabled={busy}
                onClick={() => void handleRestart()}
                size="sm"
                type="button"
                variant="outline"
              >
                <RefreshCw
                  className={`mr-1.5 size-3.5 ${restartServer.isPending ? 'animate-spin' : ''}`}
                />
                重启服务
              </Button>
            </div>
          )}

          {status.error && (
            <div className="border-b border-border bg-destructive/5 px-4 py-3 text-xs text-destructive">
              {status.error}
            </div>
          )}

          {status.running && status.localUrl && (
            <div
              className={`grid gap-4 bg-muted/30 px-4 py-4 ${
                config.allowLan && qrSvg ? 'sm:grid-cols-[minmax(0,1fr)_136px] sm:items-center' : ''
              }`}
            >
              <div className="min-w-0 space-y-3">
                <div>
                  <p className="text-[11px] font-semibold text-muted-foreground">本机访问地址</p>
                  <p className="mt-1 break-all font-mono text-sm font-medium text-foreground">
                    {status.localUrl}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      onClick={() => void handleCopy('local', status.localUrl!)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      {copiedKey === 'local' ? (
                        <Check className="mr-1.5 size-3.5 text-primary" />
                      ) : (
                        <Copy className="mr-1.5 size-3.5" />
                      )}
                      复制地址
                    </Button>
                    <Button
                      onClick={() => void openUrl.mutateAsync(status.localUrl!)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <ExternalLink className="mr-1.5 size-3.5" />
                      浏览器打开
                    </Button>
                  </div>
                </div>

                {config.allowLan && (
                  <div className="border-t border-border pt-3">
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      局域网访问地址
                    </p>
                    {activeLanUrl ? (
                      <>
                        {status.lanUrls.length > 1 ? (
                          <select
                            aria-label="选择局域网地址"
                            className="mt-1 h-8 max-w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-ring"
                            onChange={(event) => setSelectedLanUrl(event.target.value)}
                            value={activeLanUrl}
                          >
                            {status.lanUrls.map((url) => (
                              <option key={url} value={url}>
                                {url}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <p className="mt-1 break-all font-mono text-sm font-medium text-foreground">
                            {activeLanUrl}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            onClick={() => void handleCopy('lan', activeLanUrl)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            {copiedKey === 'lan' ? (
                              <Check className="mr-1.5 size-3.5 text-primary" />
                            ) : (
                              <Copy className="mr-1.5 size-3.5" />
                            )}
                            复制局域网地址
                          </Button>
                        </div>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">
                        未检测到可用的局域网 IPv4 地址，请确认当前已连接 Wi-Fi 或以太网。
                      </p>
                    )}
                  </div>
                )}
              </div>

              {config.allowLan && qrSvg && (
                <div className="flex flex-col items-center text-center">
                  <div
                    aria-label="局域网访问二维码"
                    className="size-[120px] rounded-lg border border-border bg-white p-2"
                  >
                    <svg
                      aria-hidden="true"
                      className="size-full"
                      fill="#191919"
                      shapeRendering="crispEdges"
                      viewBox={`0 0 ${qrSvg.size} ${qrSvg.size}`}
                    >
                      <path d={qrSvg.path} />
                    </svg>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {config.authEnabled ? '手机扫码自动登录' : '手机扫码直达查词'}
                  </p>
                </div>
              )}
            </div>
          )}
        </SettingsList>
      </SettingsSection>

      <SettingsSection title="网络与词典范围">
        <SettingsList>
          <SettingsRow
            label="监听端口"
            description={`有效范围 ${MIN_WEB_SERVER_PORT}–${MAX_WEB_SERVER_PORT}`}
          >
            <div className="flex items-center gap-2">
              <Input
                aria-label="监听端口"
                className="h-9 w-24 font-mono tabular-nums"
                disabled={busy}
                max={MAX_WEB_SERVER_PORT}
                min={MIN_WEB_SERVER_PORT}
                onChange={(event) => setPortDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && portDirty) {
                    event.preventDefault()
                    void handleSavePort()
                  }
                }}
                type="number"
                value={portValue}
              />
              {portDirty && (
                <Button
                  disabled={busy}
                  onClick={() => void handleSavePort()}
                  size="sm"
                  type="button"
                >
                  保存
                </Button>
              )}
            </div>
          </SettingsRow>

          <SettingsRow
            label="允许局域网访问"
            description={ config.allowLan ? '同一局域网内的设备均可访问' : '仅本机可访问' }
          >
            <Switch
              aria-label="允许局域网访问"
              checked={config.allowLan}
              disabled={busy}
              onCheckedChange={(checked) => void handleToggleAllowLan(checked)}
            />
          </SettingsRow>

          <SettingsRow label="开放的词典组">
            <Popover open={groupPickerOpen} onOpenChange={setGroupPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  aria-expanded={groupPickerOpen}
                  aria-label="开放的词典组"
                  className="w-56 max-w-[60vw] min-w-20 justify-between border border-input bg-background font-normal shadow-xs hover:bg-background"
                  disabled={busy}
                  role="combobox"
                  variant="outline"
                >
                  <span className="truncate">
                    {selectedGroup
                      ? `${selectedGroup.name}（${selectedGroup.dictionaryCount} 本）`
                      : '全部词典'}
                  </span>
                  <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput disabled={busy} placeholder="搜索词典组..." />
                  <CommandList className="max-h-[min(18rem,50vh)]">
                    <CommandEmpty>没有找到匹配的词典组。</CommandEmpty>
                    <CommandGroup>
                      <CommandItem
                        disabled={busy}
                        value="全部词典"
                        onSelect={() => void handleGroupChange(undefined)}
                      >
                        <Check
                          className={
                            config.dictionaryGroupId === undefined
                              ? 'size-4 opacity-100'
                              : 'size-4 opacity-0'
                          }
                        />
                        全部词典
                      </CommandItem>
                      {groups.map((group) => (
                        <CommandItem
                          key={group.id}
                          disabled={busy}
                          keywords={[group.name]}
                          value={group.id}
                          onSelect={() => void handleGroupChange(group.id)}
                        >
                          <Check
                            className={
                              selectedGroupId === group.id
                                ? 'size-4 opacity-100'
                                : 'size-4 opacity-0'
                            }
                          />
                          <span className="truncate">
                            {group.name}（{group.dictionaryCount} 本）
                          </span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </SettingsRow>
        </SettingsList>
      </SettingsSection>

      <SettingsSection title="访问保护">
        <SettingsList>
          <SettingsRow
            label="启用访问密码"
            // description="开启后局域网设备打开 Web 页面需先验证密码，修改后即时生效"
          >
            <Switch
              aria-label="启用访问密码"
              checked={config.authEnabled}
              disabled={busy}
              onCheckedChange={(checked) => void handleToggleAuth(checked)}
            />
          </SettingsRow>

          {config.authEnabled && (
            <SettingsRow
              className="flex-wrap sm:flex-nowrap"
              label="访问密码 / Token"
              description="在其他设备上输入访问密码，或者扫描上方二维码可自动完成验证"
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Input
                    aria-label="访问密码"
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect="off"
                    className="h-9 w-44 pr-8 font-mono text-xs"
                    disabled={busy}
                    maxLength={MAX_WEB_SERVER_AUTH_TOKEN_LENGTH}
                    onChange={(event) => setTokenDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && tokenDirty) {
                        event.preventDefault()
                        void handleSaveToken()
                      }
                    }}
                    placeholder="输入访问密码"
                    spellCheck={false}
                    type={showToken ? 'text' : 'password'}
                    value={tokenValue}
                  />
                  <button
                    aria-label={showToken ? '隐藏密码' : '显示密码'}
                    className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                    onClick={() => setShowToken((prev) => !prev)}
                    type="button"
                  >
                    {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>

                {tokenDirty && (
                  <Button
                    disabled={busy}
                    onClick={() => void handleSaveToken()}
                    size="sm"
                    type="button"
                  >
                    保存
                  </Button>
                )}

                <Button
                  disabled={busy}
                  onClick={() => void handleGenerateToken()}
                  size="sm"
                  title="随机生成访问密码"
                  type="button"
                  variant="outline"
                >
                  <Shuffle className="mr-1 size-3.5" />
                  随机
                </Button>

                {config.authToken && (
                  <Button
                    disabled={busy}
                    onClick={() => void handleCopy('token', config.authToken)}
                    size="sm"
                    title="复制访问密码"
                    type="button"
                    variant="outline"
                  >
                    {copiedKey === 'token' ? (
                      <Check className="size-3.5 text-primary" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                )}
              </div>
            </SettingsRow>
          )}
        </SettingsList>
      </SettingsSection>
    </div>
  )
}
