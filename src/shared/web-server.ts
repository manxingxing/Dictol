export const DEFAULT_WEB_SERVER_PORT = 8765
export const MIN_WEB_SERVER_PORT = 1024
export const MAX_WEB_SERVER_PORT = 65535
export const MAX_WEB_SERVER_AUTH_TOKEN_LENGTH = 128

export type WebServerConfig = {
  port: number
  allowLan: boolean
  dictionaryGroupId: number | undefined
  authEnabled: boolean
  authToken: string
}

export type WebServerStatus = {
  running: boolean
  config: WebServerConfig
  localUrl: string | null
  lanUrls: string[]
  needsRestart: boolean
  error: string | null
}

export const DEFAULT_WEB_SERVER_CONFIG: WebServerConfig = {
  port: DEFAULT_WEB_SERVER_PORT,
  allowLan: false,
  dictionaryGroupId: undefined,
  authEnabled: false,
  authToken: ''
}

export function isValidWebServerPort(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= MIN_WEB_SERVER_PORT &&
    value <= MAX_WEB_SERVER_PORT
  )
}

export function parseWebServerConfigInput(value: unknown): WebServerConfig {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Web 服务配置格式无效')
  }
  const input = value as Record<string, unknown>

  if (!isValidWebServerPort(input.port)) {
    throw new Error(`端口号必须是 ${MIN_WEB_SERVER_PORT}–${MAX_WEB_SERVER_PORT} 之间的整数`)
  }
  if (typeof input.allowLan !== 'boolean') {
    throw new Error('无效的局域网访问设置')
  }
  if (typeof input.authEnabled !== 'boolean') {
    throw new Error('无效的访问密码开关设置')
  }
  if (typeof input.authToken !== 'string') {
    throw new Error('访问密码必须是字符串')
  }

  let dictionaryGroupId: number | undefined
  if (input.dictionaryGroupId !== undefined && input.dictionaryGroupId !== null) {
    if (
      typeof input.dictionaryGroupId !== 'number' ||
      !Number.isSafeInteger(input.dictionaryGroupId) ||
      input.dictionaryGroupId <= 0
    ) {
      throw new Error('无效的词典组 ID')
    }
    dictionaryGroupId = input.dictionaryGroupId
  }

  const authToken = input.authToken.trim()
  if (authToken.length > MAX_WEB_SERVER_AUTH_TOKEN_LENGTH) {
    throw new Error(`访问密码长度不能超过 ${MAX_WEB_SERVER_AUTH_TOKEN_LENGTH} 个字符`)
  }
  if (input.authEnabled && !authToken) {
    throw new Error('启用访问保护时必须填写访问密码')
  }

  return {
    port: input.port,
    allowLan: input.allowLan,
    dictionaryGroupId,
    authEnabled: input.authEnabled,
    authToken
  }
}
