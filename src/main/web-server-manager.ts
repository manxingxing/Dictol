import { is } from '@electron-toolkit/utils'
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'

import type { WebServerConfig, WebServerStatus } from '../shared/web-server'
import type { AppConfigStore } from './app-config'
import { getDatabasePath, getDictionaryIndexRoot } from './db/paths'
import { resolveRendererPath } from './output-path'
import type {
  WebServerWorkerCommand,
  WebServerWorkerData,
  WebServerWorkerEvent
} from './web-server-worker'

const WORKER_CONTROL_TIMEOUT_MS = 5000

type StatusListener = (status: WebServerStatus) => void

export class WebServerManager {
  private worker: Worker | null = null
  private running = false
  private runningPort: number | null = null
  private runningAllowLan = false
  private needsRestart = false
  private lastError: string | null = null
  private transition: Promise<void> = Promise.resolve()
  private readonly pendingAcks = new Map<string, () => void>()
  private readonly listeners = new Set<StatusListener>()

  constructor(
    private readonly appConfig: AppConfigStore,
    private readonly getResourceCacheRoot: () => string
  ) {}

  getStatus(): WebServerStatus {
    const config = this.appConfig.load().webServer
    const port = this.running ? (this.runningPort ?? config.port) : config.port
    const allowLan = this.running ? this.runningAllowLan : config.allowLan
    return {
      running: this.running,
      config,
      localUrl: this.running ? `http://127.0.0.1:${port}` : null,
      lanUrls:
        this.running && allowLan ? getLanAddresses().map((ip) => `http://${ip}:${port}`) : [],
      needsRestart: this.running && this.needsRestart,
      error: this.lastError
    }
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async start(): Promise<WebServerStatus> {
    return this.enqueue(async () => {
      if (this.running && this.worker) return this.getStatus()
      const config = this.appConfig.load().webServer
      if (config.authEnabled && !config.authToken.trim()) {
        throw new Error('启用访问保护时必须填写访问密码')
      }
      await this.startWorkerLocked(config)
      return this.getStatus()
    })
  }

  async stop(): Promise<WebServerStatus> {
    return this.enqueue(async () => {
      await this.stopWorkerLocked()
      this.lastError = null
      this.emitStatus()
      return this.getStatus()
    })
  }

  async restart(): Promise<WebServerStatus> {
    return this.enqueue(async () => {
      await this.stopWorkerLocked()
      const config = this.appConfig.load().webServer
      if (config.authEnabled && !config.authToken.trim()) {
        throw new Error('启用访问保护时必须填写访问密码')
      }
      await this.startWorkerLocked(config)
      return this.getStatus()
    })
  }

  async saveConfig(nextConfig: WebServerConfig): Promise<WebServerStatus> {
    return this.enqueue(async () => {
      const current = this.appConfig.load()
      const prev = current.webServer
      this.appConfig.save({ ...current, webServer: nextConfig })

      if (this.running && this.worker) {
        const needsRebind = prev.port !== nextConfig.port || prev.allowLan !== nextConfig.allowLan
        if (needsRebind) {
          await this.stopWorkerLocked()
          await this.startWorkerLocked(nextConfig)
        } else {
          const command: WebServerWorkerCommand = {
            type: 'update-config',
            config: {
              dictionaryGroupId: nextConfig.dictionaryGroupId,
              authEnabled: nextConfig.authEnabled,
              authToken: nextConfig.authToken
            }
          }
          this.worker.postMessage(command)
          this.emitStatus()
        }
      } else {
        this.lastError = null
        this.emitStatus()
      }

      return this.getStatus()
    })
  }

  markNeedsRestart(): void {
    if (!this.running || this.needsRestart) return
    this.needsRestart = true
    this.emitStatus()
  }

  async releaseDictionary(dictionaryId: number): Promise<void> {
    if (!this.running || !this.worker) return
    const worker = this.worker
    const requestId = randomUUID()
    await new Promise<void>((resolveAck) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(requestId)
        resolveAck()
      }, WORKER_CONTROL_TIMEOUT_MS)

      this.pendingAcks.set(requestId, () => {
        clearTimeout(timer)
        this.pendingAcks.delete(requestId)
        resolveAck()
      })

      try {
        worker.postMessage({
          type: 'release-dictionary',
          requestId,
          dictionaryId
        } satisfies WebServerWorkerCommand)
      } catch {
        clearTimeout(timer)
        this.pendingAcks.delete(requestId)
        resolveAck()
      }
    })
    this.markNeedsRestart()
  }

  dispose(): void {
    const worker = this.worker
    this.worker = null
    this.running = false
    this.runningPort = null
    this.needsRestart = false
    this.flushPendingAcks()
    this.listeners.clear()
    if (worker) {
      try {
        worker.postMessage({
          type: 'stop',
          requestId: randomUUID()
        } satisfies WebServerWorkerCommand)
      } catch {
        // Ignore errors during shutdown
      }
      void worker.terminate().catch(() => undefined)
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.transition.then(task, task)
    this.transition = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async startWorkerLocked(config: WebServerConfig): Promise<void> {
    const host = config.allowLan ? '0.0.0.0' : '127.0.0.1'
    const workerPath =
      process.env.DICTOL_WEB_SERVER_WORKER_PATH ?? join(__dirname, 'web-server-worker.js')

    const workerData: WebServerWorkerData = {
      host,
      port: config.port,
      databasePath: getDatabasePath(),
      indexRoot: getDictionaryIndexRoot(),
      resourceCacheRoot: this.getResourceCacheRoot(),
      resourcesRoot: resolveResourcesRoot(),
      rendererRoot: dirname(resolveRendererPath('web.html')),
      devRendererUrl: is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined,
      initialConfig: {
        dictionaryGroupId: config.dictionaryGroupId,
        authEnabled: config.authEnabled,
        authToken: config.authToken
      }
    }

    const worker = new Worker(workerPath, { workerData })
    this.worker = worker
    this.lastError = null

    await new Promise<void>((resolveStart, rejectStart) => {
      let settled = false

      const finishStartError = (message: string): void => {
        if (settled) return
        settled = true
        this.cleanupDetachedWorker(worker, message)
        rejectStart(new Error(message))
      }

      worker.on('message', (event: WebServerWorkerEvent) => {
        if (event.type === 'started') {
          if (settled) return
          settled = true
          this.running = true
          this.runningPort = event.port
          this.runningAllowLan = config.allowLan
          this.needsRestart = false
          this.lastError = null
          this.emitStatus()
          resolveStart()
          return
        }

        if (event.type === 'ack') {
          this.pendingAcks.get(event.requestId)?.()
          return
        }

        if (event.type === 'stopped') {
          if (event.requestId) this.pendingAcks.get(event.requestId)?.()
          return
        }

        if (event.type === 'error') {
          if (!settled) {
            finishStartError(event.message)
          } else if (this.worker === worker) {
            this.lastError = event.message
            this.emitStatus()
          }
        }
      })

      worker.on('error', (error) => {
        const message = error instanceof Error ? error.message : String(error)
        if (!settled) {
          finishStartError(message)
        } else if (this.worker === worker) {
          this.cleanupDetachedWorker(worker, message)
        }
      })

      worker.on('exit', (code) => {
        if (!settled) {
          finishStartError(`Web 服务进程异常退出（代码 ${code}）`)
          return
        }
        if (this.worker === worker) {
          this.cleanupDetachedWorker(worker, code === 0 ? null : `Web 服务已停止（退出码 ${code}）`)
        }
      })
    })
  }

  private async stopWorkerLocked(): Promise<void> {
    const worker = this.worker
    if (!worker) {
      this.running = false
      this.runningPort = null
      this.needsRestart = false
      return
    }

    this.worker = null
    this.running = false
    this.runningPort = null
    this.needsRestart = false

    const requestId = randomUUID()
    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(requestId)
        resolveStop()
      }, WORKER_CONTROL_TIMEOUT_MS)

      this.pendingAcks.set(requestId, () => {
        clearTimeout(timer)
        this.pendingAcks.delete(requestId)
        resolveStop()
      })

      try {
        worker.postMessage({ type: 'stop', requestId } satisfies WebServerWorkerCommand)
      } catch {
        clearTimeout(timer)
        this.pendingAcks.delete(requestId)
        resolveStop()
      }
    })

    this.flushPendingAcks()
    await worker.terminate().catch(() => undefined)
  }

  private cleanupDetachedWorker(worker: Worker, error: string | null): void {
    if (this.worker === worker) this.worker = null
    this.running = false
    this.runningPort = null
    this.needsRestart = false
    this.lastError = error
    this.flushPendingAcks()
    this.emitStatus()
    void worker.terminate().catch(() => undefined)
  }

  private flushPendingAcks(): void {
    for (const resolve of this.pendingAcks.values()) resolve()
    this.pendingAcks.clear()
  }

  private emitStatus(): void {
    const status = this.getStatus()
    for (const listener of this.listeners) {
      try {
        listener(status)
      } catch (error) {
        console.warn('[WebServerManager] status listener failed', error)
      }
    }
  }
}

function resolveResourcesRoot(): string {
  const candidates = [
    join(app.getAppPath(), 'resources'),
    join(app.getAppPath(), '..', 'resources')
  ]
  return candidates.find((dir) => existsSync(join(dir, 'dictionary-entry.css'))) ?? candidates[0]!
}

export function getLanAddresses(): string[] {
  const interfaces = networkInterfaces()
  const addresses: string[] = []
  const seen = new Set<string>()

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      if (entry.address.startsWith('169.254.')) continue
      if (seen.has(entry.address)) continue
      seen.add(entry.address)
      addresses.push(entry.address)
    }
  }

  return addresses.sort((a, b) => lanPriority(a) - lanPriority(b) || a.localeCompare(b))
}

function lanPriority(ip: string): number {
  if (ip.startsWith('192.168.')) return 0
  if (ip.startsWith('10.')) return 1
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2
  return 3
}
