import { DidxIndex, MddList, Mdx } from '@dictol/mdict-native'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { createConcatenatedEntryDocument, rewriteDictionaryCss } from './concatenated-entry'
import { openReadonlyDrizzleDB, type DictolDatabase, type SqliteDatabase } from './db/drizzle'
import {
  dictionary,
  dictionaryFile,
  dictionaryGroup,
  dictionaryGroupMember,
  dictionaryIndex
} from './db/schema'
import { DidxQueryService } from './didx-query-service'
import { createWebEntryDocument } from './entry-document'
import { bytesResponse, getMimeType, stringResponse, textResponse } from './http-resource-response'
import { MdictResourceFiles } from './mdict-resource-files'
import { ResourceCache } from './resource-cache'

const AUTH_COOKIE_NAME = 'dictol_web_auth'
const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 days
const MDD_FILE_CACHE_THRESHOLD = 20n * 1024n
const MAX_SENSES_PER_WORD = 10
const ENTRY_SEPARATOR = '<hr class="dictol-entry-separator" />'
const STATIC_RESOURCE_CACHE_CONTROL = 'public, max-age=3600'
const CLOSE_RETRY_DELAY_MS = 25
const CLOSE_RETRY_LIMIT = 80
const MAX_SEARCH_LIMIT = 100
const DEFAULT_SEARCH_LIMIT = 50
const MAX_TERM_LENGTH = 200

const ALLOWED_ENTRY_ASSETS = new Map([
  ['dictionary-entry.css', { mimeType: 'text/css; charset=utf-8' }],
  ['web-entry.css', { mimeType: 'text/css; charset=utf-8' }],
  ['web-entry.js', { mimeType: 'text/javascript; charset=utf-8' }]
])

export type WebServerRuntimeConfig = {
  dictionaryGroupId: number | undefined
  authEnabled: boolean
  authToken: string
}

export type WebServerAppOptions = {
  databasePath: string
  indexRoot: string
  resourceCacheRoot: string
  resourcesRoot: string
  rendererRoot: string
  devRendererUrl?: string
  initialConfig: WebServerRuntimeConfig
}

type CatalogDictionary = {
  dictionaryId: number
  dictionaryUuid: string
  indexPath: string
  mdxPath: string
  mddPaths: string[]
  directory: string
}

type ActiveDictionary = CatalogDictionary & {
  name: string
  customCss: string
}

export type WebDictionaryAppHandle = {
  app: Hono
  updateConfig(config: WebServerRuntimeConfig): void
  releaseDictionary(dictionaryId: number): Promise<void>
  dispose(): Promise<void>
}

export function createWebDictionaryApp(options: WebServerAppOptions): WebDictionaryAppHandle {
  const { db: sqliteConnection, orm } = openReadonlyDrizzleDB(options.databasePath)
  const resourceCache = new ResourceCache(options.resourceCacheRoot)
  const signingSecret = randomBytes(32)
  const entryAssetCache = new Map<string, Promise<Buffer>>()
  let entryAssetVersionPromise: Promise<string> | null = null

  let runtimeConfig: WebServerRuntimeConfig = { ...options.initialConfig }
  let disposed = false

  // Startup snapshot of ready dictionaries: newly imported dictionaries require a server restart,
  // while group membership, dictionary names, enabled state, and customCss are read live from SQLite.
  const catalog = loadStartupCatalog(orm, options.indexRoot)
  const openIndexes = new Map<number, DidxIndex>()
  const openingIndexes = new Map<number, Promise<DidxIndex>>()
  const openResources = new Map<number, MdictResourceFiles>()
  const openingResources = new Map<number, Promise<MdictResourceFiles>>()
  const closingIds = new Set<number>()

  function getExpectedSessionCookie(): string {
    return createHmac('sha256', signingSecret).update(runtimeConfig.authToken).digest('hex')
  }

  function isTokenValid(candidate: string): boolean {
    if (!runtimeConfig.authEnabled || !runtimeConfig.authToken) return false
    const expectedDigest = createHash('sha256').update(runtimeConfig.authToken).digest()
    const candidateDigest = createHash('sha256').update(candidate).digest()
    return timingSafeEqual(expectedDigest, candidateDigest)
  }

  function isAuthenticated(cookieValue: string | undefined): boolean {
    if (!runtimeConfig.authEnabled) return true
    if (!cookieValue || !runtimeConfig.authToken) return false
    const expected = getExpectedSessionCookie()
    const expectedBuf = Buffer.from(expected, 'utf8')
    const actualBuf = Buffer.from(cookieValue, 'utf8')
    return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf)
  }

  function resolveActiveScope(): {
    groupName: string | null
    dictionaries: ActiveDictionary[]
  } {
    const readyRows = orm
      .select({
        id: dictionary.id,
        name: dictionary.name,
        customCss: dictionary.customCss
      })
      .from(dictionary)
      .innerJoin(dictionaryIndex, eq(dictionaryIndex.dictionaryId, dictionary.id))
      .where(
        and(
          eq(dictionary.status, 'ready'),
          eq(dictionary.enabled, true),
          eq(dictionaryIndex.status, 'ready')
        )
      )
      .orderBy(asc(dictionary.sortOrder), asc(dictionary.id))
      .all()

    const byId = new Map<number, ActiveDictionary>()
    const allActive: ActiveDictionary[] = []
    for (const row of readyRows) {
      if (closingIds.has(row.id)) continue
      const entry = catalog.get(row.id)
      if (!entry) continue
      const active: ActiveDictionary = {
        ...entry,
        name: row.name,
        customCss: row.customCss
      }
      byId.set(row.id, active)
      allActive.push(active)
    }

    const configuredGroupId = runtimeConfig.dictionaryGroupId
    if (configuredGroupId === undefined) {
      return { groupName: null, dictionaries: allActive }
    }

    const groupRow = orm
      .select({ id: dictionaryGroup.id, name: dictionaryGroup.name })
      .from(dictionaryGroup)
      .where(eq(dictionaryGroup.id, configuredGroupId))
      .limit(1)
      .all()[0]

    if (!groupRow) {
      return { groupName: null, dictionaries: allActive }
    }

    const memberRows = orm
      .select({ dictionaryId: dictionaryGroupMember.dictionaryId })
      .from(dictionaryGroupMember)
      .where(eq(dictionaryGroupMember.groupId, configuredGroupId))
      .orderBy(asc(dictionaryGroupMember.sortOrder), asc(dictionaryGroupMember.dictionaryId))
      .all()

    const scoped = memberRows
      .map(({ dictionaryId }) => byId.get(dictionaryId))
      .filter((item): item is ActiveDictionary => item !== undefined)

    return { groupName: groupRow.name, dictionaries: scoped }
  }

  async function acquireIndex(entry: CatalogDictionary): Promise<DidxIndex> {
    if (disposed || closingIds.has(entry.dictionaryId)) {
      throw new Error('词典索引不可用')
    }
    const existing = openIndexes.get(entry.dictionaryId)
    if (existing) return existing

    let pending = openingIndexes.get(entry.dictionaryId)
    if (!pending) {
      pending = DidxIndex.openForMdx(entry.indexPath, entry.mdxPath)
        .then((index) => {
          if (disposed || closingIds.has(entry.dictionaryId) || !catalog.has(entry.dictionaryId)) {
            index.close()
            throw new Error('词典索引已失效')
          }
          openIndexes.set(entry.dictionaryId, index)
          return index
        })
        .finally(() => {
          if (openingIndexes.get(entry.dictionaryId) === pending) {
            openingIndexes.delete(entry.dictionaryId)
          }
        })
      openingIndexes.set(entry.dictionaryId, pending)
    }
    return pending
  }

  async function acquireResourceFiles(entry: CatalogDictionary): Promise<MdictResourceFiles> {
    if (disposed || closingIds.has(entry.dictionaryId)) {
      throw new Error('词典资源不可用')
    }
    const existing = openResources.get(entry.dictionaryId)
    if (existing) return existing

    let pending = openingResources.get(entry.dictionaryId)
    if (!pending) {
      pending = Promise.resolve()
        .then(() => {
          const mdx = Mdx.open(entry.mdxPath)
          let mddList: MddList | null = null
          try {
            mddList =
              entry.mddPaths.length > 0
                ? MddList.open(entry.mddPaths, { recordBlocksCacheBytes: 0 })
                : null
          } catch (error) {
            mdx.close()
            throw error
          }
          const files = new MdictResourceFiles(entry.dictionaryId, mdx, mddList)
          if (disposed || closingIds.has(entry.dictionaryId) || !catalog.has(entry.dictionaryId)) {
            files.close()
            throw new Error('词典资源已失效')
          }
          openResources.set(entry.dictionaryId, files)
          return files
        })
        .finally(() => {
          if (openingResources.get(entry.dictionaryId) === pending) {
            openingResources.delete(entry.dictionaryId)
          }
        })
      openingResources.set(entry.dictionaryId, pending)
    }
    return pending
  }

  async function acquireActiveIndexes(
    dictionaries: readonly ActiveDictionary[]
  ): Promise<Array<{ dictionaryId: number; index: DidxIndex }>> {
    const settled = await Promise.allSettled(
      dictionaries.map(async (item) => ({
        dictionaryId: item.dictionaryId,
        index: await acquireIndex(item)
      }))
    )
    const results: Array<{ dictionaryId: number; index: DidxIndex }> = []
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        results.push(outcome.value)
      } else {
        console.warn('[WebServer] failed to open dictionary index', outcome.reason)
      }
    }
    return results
  }

  async function loadDictionaryResource(
    entry: ActiveDictionary,
    resourcePath: string
  ): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const mimeType = getMimeType(resourcePath)

    // 1. Local companion files always override MDD data
    const local = await readLocalCompanion(entry.directory, resourcePath)
    if (local) return { bytes: local, mimeType }

    // 2. MDD resource lookup
    const resourceFiles = await acquireResourceFiles(entry)
    const location = await resourceFiles.findResource(resourcePath)
    if (!location) return null

    // 3. Shared ResourceCache for files > 20 KiB
    const useCache = location.recordEnd - location.recordStart > MDD_FILE_CACHE_THRESHOLD
    if (useCache) {
      const cached = await resourceCache.read(entry.dictionaryId, resourcePath, mimeType)
      if (cached) return { bytes: cached, mimeType }
    }

    const extracted = await resourceFiles.readResource(location)
    if (useCache) {
      void resourceCache
        .write(entry.dictionaryId, resourcePath, mimeType, extracted)
        .catch((error) => console.warn('[WebServer] failed to cache resource', error))
    }
    return { bytes: extracted, mimeType }
  }

  async function loadEntryAsset(fileName: string): Promise<Buffer> {
    if (options.devRendererUrl) {
      return readFile(join(options.resourcesRoot, fileName))
    }
    let pending = entryAssetCache.get(fileName)
    if (!pending) {
      pending = readFile(join(options.resourcesRoot, fileName))
      entryAssetCache.set(fileName, pending)
    }
    try {
      return await pending
    } catch (error) {
      entryAssetCache.delete(fileName)
      throw error
    }
  }

  async function getEntryAssetVersion(): Promise<string> {
    const compute = async (): Promise<string> => {
      const hash = createHash('sha256')
      for (const fileName of ALLOWED_ENTRY_ASSETS.keys()) {
        try {
          hash.update(fileName)
          hash.update(await loadEntryAsset(fileName))
        } catch {
          // ignore missing optional asset
        }
      }
      return hash.digest('hex').slice(0, 12)
    }
    if (options.devRendererUrl) return compute()
    if (!entryAssetVersionPromise) entryAssetVersionPromise = compute()
    return entryAssetVersionPromise
  }

  async function releaseDictionary(dictionaryId: number): Promise<void> {
    closingIds.add(dictionaryId)
    catalog.delete(dictionaryId)
    try {
      await Promise.allSettled([
        openingIndexes.get(dictionaryId),
        openingResources.get(dictionaryId)
      ])
      const index = openIndexes.get(dictionaryId)
      if (index) {
        await closeWithRetry(() => index.close())
        openIndexes.delete(dictionaryId)
      }
      const files = openResources.get(dictionaryId)
      if (files) {
        await closeWithRetry(() => files.close())
        openResources.delete(dictionaryId)
      }
    } finally {
      closingIds.delete(dictionaryId)
    }
  }

  async function dispose(): Promise<void> {
    if (disposed) return
    disposed = true
    const ids = new Set<number>([
      ...catalog.keys(),
      ...openIndexes.keys(),
      ...openResources.keys(),
      ...openingIndexes.keys(),
      ...openingResources.keys()
    ])
    await Promise.allSettled([...ids].map((id) => releaseDictionary(id)))
    closeSqliteSafely(sqliteConnection)
  }

  const app = new Hono()

  // ── Public Auth Endpoints ──
  app.get('/api/auth/status', (c) => {
    return c.json({
      authRequired: runtimeConfig.authEnabled,
      authenticated: isAuthenticated(getCookie(c, AUTH_COOKIE_NAME))
    })
  })

  app.post('/api/auth/login', async (c) => {
    if (!runtimeConfig.authEnabled) {
      return c.json({ ok: true })
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式无效' }, 400)
    }
    const token =
      typeof body === 'object' &&
      body !== null &&
      typeof (body as { token?: unknown }).token === 'string'
        ? (body as { token: string }).token.trim()
        : ''
    if (!token || !isTokenValid(token)) {
      return c.json({ error: '访问密码不正确，请核对桌面端设置。' }, 401)
    }
    setCookie(c, AUTH_COOKIE_NAME, getExpectedSessionCookie(), {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: AUTH_COOKIE_MAX_AGE_SECONDS
    })
    return c.json({ ok: true })
  })

  app.post('/api/auth/logout', (c) => {
    deleteCookie(c, AUTH_COOKIE_NAME, { path: '/' })
    return c.json({ ok: true })
  })

  // ── Auth Middleware for Protected API Endpoints ──
  app.use('/api/*', async (c, next) => {
    if (c.req.path.startsWith('/api/auth/')) {
      return next()
    }
    if (!isAuthenticated(getCookie(c, AUTH_COOKIE_NAME))) {
      return c.json({ error: '需要验证访问密码' }, 401)
    }
    return next()
  })

  // ── Dictionary Info ──
  app.get('/api/info', (c) => {
    const scope = resolveActiveScope()
    return c.json({
      groupName: scope.groupName,
      dictionaryCount: scope.dictionaries.length
    })
  })

  // ── Candidate Search ──
  app.get('/api/search', async (c) => {
    const rawQuery = c.req.query('q') ?? ''
    const query = rawQuery.trim()
    if (!query) return c.json({ items: [] })
    if (query.length > MAX_TERM_LENGTH) {
      return c.json({ error: '查询词过长' }, 400)
    }

    const rawLimit = c.req.query('limit')
    const parsedLimit = rawLimit ? Number(rawLimit) : DEFAULT_SEARCH_LIMIT
    const limit =
      Number.isSafeInteger(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, MAX_SEARCH_LIMIT)
        : DEFAULT_SEARCH_LIMIT

    const scope = resolveActiveScope()
    if (scope.dictionaries.length === 0) return c.json({ items: [] })

    const activeIndexes = await acquireActiveIndexes(scope.dictionaries)
    const service = new DidxQueryService(activeIndexes, { getBaseForms: () => [] }, 8)
    const matches = await service.candidate(query, limit)
    return c.json({
      items: matches.map((match) => ({
        word: match.keyText,
        normalizedWord: match.normalizedKey
      }))
    })
  })

  // ── Exact Entry Lookup Metadata ──
  app.get('/api/lookup', async (c) => {
    const term = (c.req.query('term') ?? '').trim()
    if (!term || term.length > MAX_TERM_LENGTH) {
      return c.json({ error: '无效的查询词' }, 400)
    }

    const scope = resolveActiveScope()
    if (scope.dictionaries.length === 0) return c.json({ entry: null })

    const activeIndexes = await acquireActiveIndexes(scope.dictionaries)
    const service = new DidxQueryService(activeIndexes, { getBaseForms: () => [] }, 8)
    const exact = await service.exact(term)
    if (exact.length === 0) return c.json({ entry: null })

    const hitIds = new Set(exact.map((item) => item.dictionaryId))
    const matchedDictionaries = scope.dictionaries.filter((item) => hitIds.has(item.dictionaryId))
    return c.json({
      entry: {
        word: exact[0]!.keyText,
        normalizedWord: exact[0]!.normalizedKey,
        dictionaries: matchedDictionaries.map((item) => ({
          dictionaryId: String(item.dictionaryId),
          dictionaryName: item.name
        }))
      }
    })
  })

  // ── Aggregate HTML Document ──
  app.get('/api/aggregate', async (c) => {
    const term = (c.req.query('term') ?? '').trim()
    if (!term || term.length > MAX_TERM_LENGTH) {
      return textResponse('Invalid aggregate term', 400)
    }

    const scope = resolveActiveScope()
    if (scope.dictionaries.length === 0) return textResponse('Entries not found', 404)

    const entries = await Promise.all(
      scope.dictionaries.map(async (dict) => {
        try {
          const index = await acquireIndex(dict)
          const matches = await index.exact(term)
          if (matches.length === 0) return null
          const sortedLocators = matches
            .sort(sortByKeyPosition)
            .slice(0, MAX_SENSES_PER_WORD)
            .map((candidate) => candidate.locator)
          const resourceFiles = await acquireResourceFiles(dict)
          const texts = await resourceFiles.readIndexRecords(sortedLocators)
          const html = [...new Set(texts)].join(ENTRY_SEPARATOR)
          if (!html) return null
          return {
            dictionaryId: dict.dictionaryId,
            dictionaryName: dict.name,
            html,
            customCss: dict.customCss
          }
        } catch (error) {
          console.warn('[WebServer] failed to load entry from dictionary', {
            dictionaryId: dict.dictionaryId,
            error
          })
          return null
        }
      })
    )

    const validEntries = entries.filter((item): item is NonNullable<typeof item> => item !== null)
    if (validEntries.length === 0) return textResponse('Entries not found', 404)

    const assetVersion = await getEntryAssetVersion()
    const htmlDocument = createWebEntryDocument(
      createConcatenatedEntryDocument(validEntries, 'vertical', { target: 'web' }),
      assetVersion
    )
    return stringResponse(c.req.raw, htmlDocument, 'text/html; charset=utf-8')
  })

  // ── Entry Shared Assets (dictionary-entry.css / web-entry.css / web-entry.js) ──
  app.on(['GET', 'HEAD'], '/api/assets/:fileName', async (c) => {
    const fileName = c.req.param('fileName')
    const meta = ALLOWED_ENTRY_ASSETS.get(fileName)
    if (!meta) return textResponse('Asset not found', 404)
    try {
      const bytes = await loadEntryAsset(fileName)
      const cacheControl = options.devRendererUrl
        ? 'no-store'
        : c.req.query('v')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache'
      return bytesResponse(c.req.raw, bytes, meta.mimeType, cacheControl)
    } catch (error) {
      console.error('[WebServer] failed to load entry asset', { fileName, error })
      return textResponse('Failed to load entry asset', 500)
    }
  })

  // ── Dictionary Resource Serving (Companion File > ResourceCache > MDD + Range + Scoped CSS) ──
  app.on(['GET', 'HEAD'], '/api/dict/:dictionaryId/*', async (c) => {
    const rawId = c.req.param('dictionaryId')
    if (!/^[1-9]\d*$/.test(rawId)) return textResponse('Invalid dictionary ID', 400)
    const dictionaryId = Number(rawId)
    if (!Number.isSafeInteger(dictionaryId)) return textResponse('Invalid dictionary ID', 400)

    const prefix = `/api/dict/${rawId}/`
    const rawResourcePath = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : ''
    const resourcePath = decodeSafeResourcePath(rawResourcePath)
    if (!resourcePath) return textResponse('Invalid resource path', 400)

    const scope = resolveActiveScope()
    const entry = scope.dictionaries.find((item) => item.dictionaryId === dictionaryId)
    if (!entry) return textResponse('Dictionary not found', 404)

    try {
      const resource = await loadDictionaryResource(entry, resourcePath)
      if (!resource) return textResponse('Resource not found', 404)

      const isDictionaryCss = resource.mimeType.startsWith('text/css')
      if (isDictionaryCss) {
        const scopedCss = rewriteDictionaryCss(resource.bytes.toString('utf8'), dictionaryId, {
          target: 'web'
        })
        return bytesResponse(
          c.req.raw,
          Buffer.from(scopedCss, 'utf8'),
          resource.mimeType,
          options.devRendererUrl ? 'no-store' : STATIC_RESOURCE_CACHE_CONTROL
        )
      }

      return bytesResponse(
        c.req.raw,
        resource.bytes,
        resource.mimeType,
        STATIC_RESOURCE_CACHE_CONTROL
      )
    } catch (error) {
      console.error('[WebServer] failed to serve dictionary resource', {
        dictionaryId,
        resourcePath,
        error
      })
      return textResponse('Failed to load dictionary resource', 500)
    }
  })

  // ── QR Auto-Login Redirect on Root (`/?token=...` -> set HttpOnly cookie & strip token) ──
  app.get('/', async (c, next) => {
    const tokenParam = c.req.query('token')
    if (tokenParam !== undefined) {
      if (runtimeConfig.authEnabled && isTokenValid(tokenParam.trim())) {
        setCookie(c, AUTH_COOKIE_NAME, getExpectedSessionCookie(), {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
          maxAge: AUTH_COOKIE_MAX_AGE_SECONDS
        })
      }
      const nextUrl = new URL(c.req.url)
      nextUrl.searchParams.delete('token')
      const target = `${nextUrl.pathname}${nextUrl.search}`
      return c.redirect(target || '/', 302)
    }
    return next()
  })

  // ── Static Web Frontend (or Vite Dev Proxy in development) ──
  app.on(['GET', 'HEAD'], '*', async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Not found' }, 404)
    }

    if (options.devRendererUrl) {
      return proxyDevRenderer(c.req.raw, options.devRendererUrl)
    }

    return serveRendererStatic(c.req.raw, c.req.path, options.rendererRoot)
  })

  return {
    app,
    updateConfig(nextConfig) {
      runtimeConfig = { ...nextConfig }
    },
    releaseDictionary,
    dispose
  }
}

function loadStartupCatalog(
  orm: DictolDatabase,
  indexRoot: string
): Map<number, CatalogDictionary> {
  const readyDictionaries = orm
    .select({
      dictionaryId: dictionary.id,
      dictionaryUuid: dictionary.uuid,
      dictionaryName: dictionary.name,
      dictPath: dictionary.dictPath
    })
    .from(dictionary)
    .innerJoin(dictionaryIndex, eq(dictionaryIndex.dictionaryId, dictionary.id))
    .where(and(eq(dictionary.status, 'ready'), eq(dictionaryIndex.status, 'ready')))
    .orderBy(asc(dictionary.sortOrder), asc(dictionary.id))
    .all()

  const catalog = new Map<number, CatalogDictionary>()
  if (readyDictionaries.length === 0) return catalog

  const dictionaryIds = readyDictionaries.map((item) => item.dictionaryId)
  const fileRows = orm
    .select({
      dictionaryId: dictionaryFile.dictionaryId,
      fileName: dictionaryFile.fileName,
      filePath: dictionaryFile.filePath,
      fileType: dictionaryFile.fileType
    })
    .from(dictionaryFile)
    .where(inArray(dictionaryFile.dictionaryId, dictionaryIds))
    .orderBy(asc(dictionaryFile.id))
    .all()

  const filesByDict = new Map<number, typeof fileRows>()
  for (const file of fileRows) {
    const list = filesByDict.get(file.dictionaryId) ?? []
    list.push(file)
    filesByDict.set(file.dictionaryId, list)
  }

  for (const item of readyDictionaries) {
    if (!item.dictionaryUuid) continue
    const files = filesByDict.get(item.dictionaryId) ?? []
    const mdx = files.find((file) => file.fileType === 'mdx')
    if (!mdx) continue
    const mddPaths = files
      .filter((file) => file.fileType === 'mdd')
      .sort((left, right) => mddOrder(left.fileName) - mddOrder(right.fileName))
      .map((file) => file.filePath)

    catalog.set(item.dictionaryId, {
      dictionaryId: item.dictionaryId,
      dictionaryUuid: item.dictionaryUuid,
      indexPath: join(indexRoot, item.dictionaryUuid, 'index.didx'),
      mdxPath: mdx.filePath,
      mddPaths,
      directory: item.dictPath ?? dirname(mdx.filePath)
    })
  }

  return catalog
}

async function readLocalCompanion(directory: string, resourcePath: string): Promise<Buffer | null> {
  const root = resolve(directory)
  const target = resolve(root, ...resourcePath.split('/'))
  if (target !== root && !target.startsWith(`${root}${sep}`)) return null

  try {
    return await readFile(target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'EISDIR') return null
    throw error
  }
}

async function serveRendererStatic(
  request: Request,
  requestPath: string,
  rendererRoot: string
): Promise<Response> {
  const relative = requestPath === '/' || requestPath === '/index.html' ? 'web.html' : requestPath
  const safePath = decodeSafeResourcePath(relative)
  if (!safePath) return textResponse('Not found', 404)

  const root = resolve(rendererRoot)
  const target = resolve(root, ...safePath.split('/'))
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    return textResponse('Forbidden', 403)
  }

  try {
    const bytes = await readFile(target)
    const isHtml = safePath.toLowerCase().endsWith('.html')
    return bytesResponse(
      request,
      bytes,
      getMimeType(safePath),
      isHtml ? 'no-cache' : 'public, max-age=31536000, immutable'
    )
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'EISDIR') {
      // Fallback to web.html for non-asset SPA paths
      if (!safePath.includes('.')) {
        try {
          const htmlBytes = await readFile(join(root, 'web.html'))
          return bytesResponse(request, htmlBytes, 'text/html; charset=utf-8', 'no-cache')
        } catch {
          return textResponse('Web frontend bundle not found', 500)
        }
      }
      return textResponse('Not found', 404)
    }
    console.error('[WebServer] failed to serve static asset', { safePath, error })
    return textResponse('Internal server error', 500)
  }
}

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
]

async function proxyDevRenderer(request: Request, devRendererUrl: string): Promise<Response> {
  if (request.headers.get('upgrade')) {
    return textResponse('WebSocket upgrade is not proxied in dev mode', 426)
  }

  const incomingUrl = new URL(request.url)
  const targetPath = incomingUrl.pathname === '/' ? '/web.html' : incomingUrl.pathname
  const upstreamUrl = new URL(`${targetPath}${incomingUrl.search}`, devRendererUrl)

  const upstreamHeaders = new Headers(request.headers)
  upstreamHeaders.delete('host')
  for (const header of HOP_BY_HOP_HEADERS) upstreamHeaders.delete(header)

  const upstreamResponse = await fetch(upstreamUrl, {
    method: request.method,
    headers: upstreamHeaders
  })
  const responseHeaders = new Headers(upstreamResponse.headers)
  responseHeaders.delete('content-encoding')
  responseHeaders.delete('content-length')
  return new Response(request.method === 'HEAD' ? null : upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders
  })
}

function decodeSafeResourcePath(rawPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return null
  }

  if (
    decoded.includes('\\') ||
    Array.from(decoded).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 0x1f || codePoint === 0x7f
    }) ||
    decoded.split('/').some((part) => part === '.' || part === '..')
  ) {
    return null
  }

  const normalized = decoded.split('/').filter(Boolean).join('/')
  return normalized || null
}

function sortByKeyPosition<T extends { keyOrdinal: bigint }>(a: T, b: T): number {
  if (a.keyOrdinal > b.keyOrdinal) return 1
  if (a.keyOrdinal < b.keyOrdinal) return -1
  return 0
}

function mddOrder(fileName: string): number {
  const part = /\.(\d+)\.mdd$/i.exec(fileName)?.[1]
  return part === undefined ? 0 : Number(part) + 1
}

async function closeWithRetry(closeFn: () => boolean): Promise<void> {
  for (let attempt = 0; attempt <= CLOSE_RETRY_LIMIT; attempt += 1) {
    if (closeFn()) return
    if (attempt < CLOSE_RETRY_LIMIT) await delay(CLOSE_RETRY_DELAY_MS)
  }
}

function closeSqliteSafely(connection: SqliteDatabase): void {
  try {
    connection.close()
  } catch (error) {
    console.warn('[WebServer] failed to close readonly SQLite connection', error)
  }
}
