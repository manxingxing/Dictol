/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { test } = require('node:test')
const BetterSqlite3 = require('better-sqlite3')
const esbuild = require('esbuild')

async function loadModules() {
  const root = path.resolve(__dirname, '../..')
  const result = await esbuild.build({
    stdin: {
      contents: [
        "export { parseWebServerConfigInput, DEFAULT_WEB_SERVER_CONFIG } from './src/shared/web-server'",
        "export { AppConfigStore } from './src/main/app-config'",
        "export { createConcatenatedEntryDocument, rewriteDictionaryCss } from './src/main/concatenated-entry'",
        "export { createWebEntryDocument } from './src/main/entry-document'",
        "export { createWebDictionaryApp } from './src/main/web-server-app'"
      ].join('\n'),
      resolveDir: root,
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['better-sqlite3'],
    write: false,
    plugins: [
      {
        name: 'mock-electron-and-mdict-native',
        setup(build) {
          build.onResolve({ filter: /^(electron|@dictol\/mdict-native)$/ }, ({ path: id }) => ({
            path: id,
            namespace: 'mock'
          }))
          build.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path: id }) => {
            if (id === 'electron') {
              return {
                contents: 'export const app = { getPath: () => "" }',
                loader: 'js'
              }
            }
            return {
              contents: `
                const getState = () => globalThis.__webServerNativeMock;
                export class DidxIndex {
                  constructor(indexPath, mdxPath) {
                    this.indexPath = indexPath;
                    this.mdxPath = mdxPath;
                    this.closed = false;
                    getState().openedIndexes.push(this);
                  }
                  static async openForMdx(indexPath, mdxPath) {
                    return new DidxIndex(indexPath, mdxPath);
                  }
                  async exact(query) {
                    const dict = getState().dictionariesByMdx.get(this.mdxPath);
                    if (!dict) return [];
                    const lower = query.trim().toLowerCase();
                    return dict.entries
                      .filter((item) => item.word.toLowerCase() === lower)
                      .map((item, idx) => ({
                        keyText: item.word,
                        normalizedKey: item.word.toLowerCase(),
                        locator: Buffer.from(item.word, 'utf8'),
                        keyOrdinal: BigInt(idx + 1),
                        matchKind: 'exact'
                      }));
                  }
                  async loose() { return []; }
                  async prefix(query) {
                    const dict = getState().dictionariesByMdx.get(this.mdxPath);
                    if (!dict) return [];
                    const lower = query.trim().toLowerCase();
                    return dict.entries
                      .filter((item) => item.word.toLowerCase().startsWith(lower))
                      .map((item, idx) => ({
                        keyText: item.word,
                        normalizedKey: item.word.toLowerCase(),
                        locator: Buffer.from(item.word, 'utf8'),
                        keyOrdinal: BigInt(idx + 1),
                        matchKind: 'prefix'
                      }));
                  }
                  async fuzzy() { return []; }
                  async wildcard() { return []; }
                  async candidates(query) { return this.prefix(query); }
                  close() {
                    this.closed = true;
                    return true;
                  }
                }
                export class Mdx {
                  constructor(filePath) {
                    this.filePath = filePath;
                    this.closed = false;
                    getState().openedMdx.push(this);
                  }
                  static open(filePath) {
                    return new Mdx(filePath);
                  }
                  async readIndexRecord(locator) {
                    const word = locator.toString('utf8');
                    const dict = getState().dictionariesByMdx.get(this.filePath);
                    const found = dict?.entries.find((item) => item.word === word);
                    return found ? found.html : '';
                  }
                  close() {
                    this.closed = true;
                    return true;
                  }
                }
                export class MddList {
                  constructor(paths) {
                    this.paths = paths;
                    this.closed = false;
                    getState().openedMdd.push(this);
                  }
                  static open(paths) {
                    return new MddList(paths);
                  }
                  async findKey(candidate) {
                    const normalized = candidate.replace(/^\\\\+/, '').replaceAll('\\\\', '/').toLowerCase();
                    for (const p of this.paths) {
                      const map = getState().mddByPath.get(p);
                      if (map && map.has(normalized)) {
                        const buf = map.get(normalized);
                        return { keyText: candidate, volume: 0, recordStart: 0n, recordEnd: BigInt(buf.length), _buf: buf };
                      }
                    }
                    return null;
                  }
                  async readRecord(_vol, _start, _end) {
                    return Buffer.alloc(0);
                  }
                  close() {
                    this.closed = true;
                    return true;
                  }
                }
                // Patch readRecord to return exact bytes stored on findKey lookup
                const origFindKey = MddList.prototype.findKey;
                MddList.prototype.findKey = async function(candidate) {
                  const res = await origFindKey.call(this, candidate);
                  if (res) this._lastBuf = res._buf;
                  return res;
                };
                MddList.prototype.readRecord = async function() {
                  return this._lastBuf || Buffer.alloc(0);
                };
              `,
              loader: 'js'
            }
          })
        }
      }
    ]
  })
  const compiled = new Module(path.join(root, 'test-web-server-bundle.cjs'), module)
  compiled.filename = path.join(root, 'test-web-server-bundle.cjs')
  compiled.paths = module.paths
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports
}

function createTestDatabase(dbPath) {
  const db = new BetterSqlite3(dbPath)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE dictionary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      record_count INTEGER,
      dict_path TEXT,
      external INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      custom_css TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      created_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z'
    );
    CREATE TABLE dictionary_index (
      dictionary_id INTEGER PRIMARY KEY REFERENCES dictionary(id) ON DELETE CASCADE,
      format_version INTEGER NOT NULL DEFAULT 3,
      source_fingerprint TEXT,
      normalization_version INTEGER NOT NULL DEFAULT 2,
      comparison_version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ready',
      entry_count INTEGER,
      term_count INTEGER,
      file_size INTEGER,
      built_at TEXT,
      created_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z'
    );
    CREATE TABLE dictionary_file (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dictionary_id INTEGER NOT NULL REFERENCES dictionary(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL UNIQUE,
      file_type TEXT NOT NULL,
      file_size INTEGER,
      last_modified INTEGER,
      checksum TEXT,
      format_version TEXT,
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z'
    );
    CREATE TABLE dictionary_group (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z'
    );
    CREATE TABLE dictionary_group_member (
      group_id INTEGER NOT NULL REFERENCES dictionary_group(id) ON DELETE CASCADE,
      dictionary_id INTEGER NOT NULL REFERENCES dictionary(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      updated_at TEXT NOT NULL DEFAULT '2026-11-30T00:00:00.000Z',
      PRIMARY KEY (group_id, dictionary_id)
    );
  `)
  return db
}

test('web server config validation and AppConfigStore persistence', async () => {
  const { parseWebServerConfigInput, AppConfigStore } = await loadModules()

  assert.throws(
    () =>
      parseWebServerConfigInput({
        port: 80,
        allowLan: false,
        authEnabled: false,
        authToken: ''
      }),
    /1024/
  )

  assert.throws(
    () =>
      parseWebServerConfigInput({
        port: 8765,
        allowLan: true,
        authEnabled: true,
        authToken: '   '
      }),
    /访问密码/
  )

  const parsed = parseWebServerConfigInput({
    port: 9090,
    allowLan: true,
    dictionaryGroupId: 2,
    authEnabled: true,
    authToken: '  SECRET-123  '
  })
  assert.deepEqual(parsed, {
    port: 9090,
    allowLan: true,
    dictionaryGroupId: 2,
    authEnabled: true,
    authToken: 'SECRET-123'
  })

  const dir = mkdtempSync(path.join(tmpdir(), 'dictol-web-cfg-'))
  try {
    const store = new AppConfigStore(path.join(dir, 'config.json'))
    const initial = store.load()
    assert.equal(initial.webServer.port, 8765)
    assert.equal(initial.webServer.allowLan, false)
    assert.equal(initial.webServer.authEnabled, false)

    store.save({ ...initial, webServer: parsed })
    const reloaded = store.load()
    assert.deepEqual(reloaded.webServer, parsed)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('concatenated-entry web target rewrites CSS, media, sound://, file://, and entry:// URLs', async () => {
  const { createConcatenatedEntryDocument, createWebEntryDocument, rewriteDictionaryCss } =
    await loadModules()

  const html = createConcatenatedEntryDocument(
    [
      {
        dictionaryId: 7,
        dictionaryName: 'Oxford Test',
        html: `
          <link rel="stylesheet" href="oald.css" />
          <style>body { background: url(bg.png); min-height: 100vh; }</style>
          <div style="min-height: 50dvh; padding-top: 2vh;">content</div>
          <img src="file:///pics/bird.png" />
          <a href="sound://uk/wren.mp3">UK</a>
          <a href="entry://ephemera#s1">See ephemera</a>
        `,
        customCss: '.hw { color: #356a4d; background: url(icon.svg); }'
      }
    ],
    'vertical',
    { target: 'web' }
  )

  assert.match(html, /href="\/api\/dict\/7\/oald\.css\?dictol-aggregate=1&amp;v=2"/)
  assert.match(html, /src="\/api\/dict\/7\/pics\/bird\.png"/)
  assert.match(html, /href="\/api\/dict\/7\/uk\/wren\.mp3"/)
  assert.match(html, /data-dictol-audio="1"/)
  assert.match(html, /href="entry:\/\/dictionary-7\/ephemera#s1"/)
  assert.match(html, /\.dictol-dictionary-7 \.hw/)
  assert.match(html, /url\(\/api\/dict\/7\/icon\.svg\)/)
  assert.match(html, /url\(\/api\/dict\/7\/bg\.png\)/)
  assert.match(html, /min-height:\s*calc\(100 \* var\(--dictol-vh, 8px\)\)/)
  assert.match(
    html,
    /style="min-height: calc\(50 \* var\(--dictol-vh, 8px\)\); padding-top: calc\(2 \* var\(--dictol-vh, 8px\)\);"/
  )

  const doc = createWebEntryDocument(html, 'abc12345')
  assert.match(doc, /^<!DOCTYPE html>/i)
  assert.match(doc, /\/api\/assets\/dictionary-entry\.css\?v=abc12345/)
  assert.match(doc, /\/api\/assets\/web-entry\.css\?v=abc12345/)
  assert.match(doc, /\/api\/assets\/web-entry\.js\?v=abc12345/)

  const scopedExternal = rewriteDictionaryCss(
    '@import "sub.css"; body .title { font-size: 16px; }',
    7,
    { target: 'web' }
  )
  assert.match(scopedExternal, /sub\.css\?dictol-aggregate=1&v=2/)
  assert.match(scopedExternal, /\.dictol-dictionary-7/)

  const viewportCssInput = `
    .wrap { min-height: 100vh; max-height: calc(100dvh - 20px); padding: 2svh 4vmin; width: 50vmax; }
    .icon { background: url(100vh.png); }
  `
  const electronCss = rewriteDictionaryCss(viewportCssInput, 7)
  assert.match(electronCss, /min-height:\s*100vh/)
  assert.doesNotMatch(electronCss, /--dictol-vh/)

  const webCss = rewriteDictionaryCss(viewportCssInput, 7, { target: 'web' })
  assert.match(webCss, /min-height:\s*calc\(100 \* var\(--dictol-vh, 8px\)\)/)
  assert.match(webCss, /max-height:\s*calc\(calc\(100 \* var\(--dictol-vh, 8px\)\) - 20px\)/)
  assert.match(
    webCss,
    /padding:\s*calc\(2 \* var\(--dictol-vh, 8px\)\) min\(calc\(4 \* 1vw\), calc\(4 \* var\(--dictol-vh, 8px\)\)\)/
  )
  assert.match(webCss, /width:\s*max\(calc\(50 \* 1vw\), calc\(50 \* var\(--dictol-vh, 8px\)\)\)/)
  assert.match(webCss, /url\(100vh\.png\)/)
})

test('Hono web app reads SQLite readonly, live-updates groups, enforces startup snapshot, serves companion/MDD/Range, and protects auth', async () => {
  const { createWebDictionaryApp } = await loadModules()
  const rootDir = mkdtempSync(path.join(tmpdir(), 'dictol-web-app-'))
  const dbPath = path.join(rootDir, 'dictol.db')
  const dict1Dir = path.join(rootDir, 'dict1')
  const dict2Dir = path.join(rootDir, 'dict2')
  const dict3Dir = path.join(rootDir, 'dict3')
  const indexRoot = path.join(rootDir, 'indexes')
  const cacheRoot = path.join(rootDir, 'cache')
  const rendererRoot = path.join(rootDir, 'renderer')
  const resourcesRoot = path.resolve(__dirname, '../../resources')

  mkdirSync(dict1Dir, { recursive: true })
  mkdirSync(dict2Dir, { recursive: true })
  mkdirSync(dict3Dir, { recursive: true })
  mkdirSync(rendererRoot, { recursive: true })
  writeFileSync(path.join(rendererRoot, 'web.html'), '<!doctype html><title>Dictol Web</title>')
  writeFileSync(path.join(rendererRoot, 'favicon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  writeFileSync(path.join(rendererRoot, 'favicon.ico'), Buffer.from([0x00, 0x00, 0x01, 0x00]))
  writeFileSync(path.join(dict1Dir, 'style.css'), '.sense { color: green; }')
  writeFileSync(path.join(dict1Dir, 'override.txt'), 'companion-override')

  const mdx1 = path.join(dict1Dir, 'dict1.mdx')
  const mdd1 = path.join(dict1Dir, 'dict1.mdd')
  const mdx2 = path.join(dict2Dir, 'dict2.mdx')
  const mdx3 = path.join(dict3Dir, 'dict3.mdx')

  const audioBytes = Buffer.from('0123456789ABCDEF', 'utf8')
  globalThis.__webServerNativeMock = {
    openedIndexes: [],
    openedMdx: [],
    openedMdd: [],
    dictionariesByMdx: new Map([
      [
        mdx1,
        {
          entries: [
            {
              word: 'ephemeral',
              html: '<link rel="stylesheet" href="style.css" /><a href="sound://uk/ephemeral.mp3">UK</a><p>short-lived</p>'
            }
          ]
        }
      ],
      [
        mdx2,
        {
          entries: [
            { word: 'ephemeral', html: '<p>lasting a very short time</p>' },
            { word: 'wren', html: '<p>small brown bird</p>' }
          ]
        }
      ],
      [
        mdx3,
        {
          entries: [{ word: 'ephemeral', html: '<p>newly imported after startup</p>' }]
        }
      ]
    ]),
    mddByPath: new Map([
      [
        mdd1,
        new Map([
          ['override.txt', Buffer.from('mdd-version')],
          ['uk/ephemeral.mp3', audioBytes]
        ])
      ]
    ])
  }

  const db = createTestDatabase(dbPath)
  db.prepare(
    `INSERT INTO dictionary (id, uuid, name, dict_path, enabled, custom_css, sort_order, status)
     VALUES (1, 'uuid-1', 'Oxford', ?, 1, '.custom { opacity: 1; }', 0, 'ready'),
            (2, 'uuid-2', 'Longman', ?, 1, '', 1, 'ready')`
  ).run(dict1Dir, dict2Dir)
  db.prepare(
    `INSERT INTO dictionary_index (dictionary_id, status) VALUES (1, 'ready'), (2, 'ready')`
  ).run()
  db.prepare(
    `INSERT INTO dictionary_file (dictionary_id, file_name, file_path, file_type)
     VALUES (1, 'dict1.mdx', ?, 'mdx'),
            (1, 'dict1.mdd', ?, 'mdd'),
            (2, 'dict2.mdx', ?, 'mdx')`
  ).run(mdx1, mdd1, mdx2)
  db.prepare(
    `INSERT INTO dictionary_group (id, name, sort_order) VALUES (10, '英语学习组', 0)`
  ).run()
  db.prepare(
    `INSERT INTO dictionary_group_member (group_id, dictionary_id, sort_order) VALUES (10, 1, 0)`
  ).run()

  const handle = createWebDictionaryApp({
    databasePath: dbPath,
    indexRoot,
    resourceCacheRoot: cacheRoot,
    resourcesRoot,
    rendererRoot,
    initialConfig: {
      dictionaryGroupId: 10,
      authEnabled: true,
      authToken: 'PASS-2026'
    }
  })

  try {
    // 1. Auth required blocks /api/search, /api/info, /api/dict
    const unauthStatus = await (await handle.app.request('/api/auth/status')).json()
    assert.deepEqual(unauthStatus, { authRequired: true, authenticated: false })

    const blockedSearch = await handle.app.request('/api/search?q=eph')
    assert.equal(blockedSearch.status, 401)

    // Wrong password rejected
    const badLogin = await handle.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'WRONG' })
    })
    assert.equal(badLogin.status, 401)

    // QR auto-login redirect sets HttpOnly cookie and strips ?token=
    const qrRedirect = await handle.app.request('/?q=ephemeral&token=PASS-2026')
    assert.equal(qrRedirect.status, 302)
    assert.equal(qrRedirect.headers.get('location'), '/?q=ephemeral')
    const setCookieHeader = qrRedirect.headers.get('set-cookie')
    assert.ok(setCookieHeader && setCookieHeader.includes('dictol_web_auth='))
    assert.ok(setCookieHeader.includes('HttpOnly'))
    const cookiePair = setCookieHeader.split(';')[0]

    // 2. Authenticated requests respect group 10 (only dictionary 1 initially)
    const info1 = await (
      await handle.app.request('/api/info', { headers: { cookie: cookiePair } })
    ).json()
    assert.deepEqual(info1, { groupName: '英语学习组', dictionaryCount: 1 })

    const lookup1 = await (
      await handle.app.request('/api/lookup?term=ephemeral', { headers: { cookie: cookiePair } })
    ).json()
    assert.equal(lookup1.entry.dictionaries.length, 1)
    assert.equal(lookup1.entry.dictionaries[0].dictionaryId, '1')

    // Dictionary 2 is outside group 10 -> resource blocked with 404
    const blockedDict2 = await handle.app.request('/api/dict/2/style.css', {
      headers: { cookie: cookiePair }
    })
    assert.equal(blockedDict2.status, 404)

    // 3. Live group update in main SQLite takes effect WITHOUT restarting worker
    db.prepare(
      `INSERT INTO dictionary_group_member (group_id, dictionary_id, sort_order) VALUES (10, 2, 1)`
    ).run()
    const lookup2 = await (
      await handle.app.request('/api/lookup?term=ephemeral', { headers: { cookie: cookiePair } })
    ).json()
    assert.equal(lookup2.entry.dictionaries.length, 2)
    assert.deepEqual(
      lookup2.entry.dictionaries.map((d) => d.dictionaryId),
      ['1', '2']
    )

    // 4. Newly imported dictionary after startup is NOT exposed until server restart
    db.prepare(
      `INSERT INTO dictionary (id, uuid, name, dict_path, enabled, custom_css, sort_order, status)
       VALUES (3, 'uuid-3', 'Collins', ?, 1, '', 2, 'ready')`
    ).run(dict3Dir)
    db.prepare(`INSERT INTO dictionary_index (dictionary_id, status) VALUES (3, 'ready')`).run()
    db.prepare(
      `INSERT INTO dictionary_file (dictionary_id, file_name, file_path, file_type)
       VALUES (3, 'dict3.mdx', ?, 'mdx')`
    ).run(mdx3)
    db.prepare(
      `INSERT INTO dictionary_group_member (group_id, dictionary_id, sort_order) VALUES (10, 3, 2)`
    ).run()
    const lookupAfterImport = await (
      await handle.app.request('/api/lookup?term=ephemeral', { headers: { cookie: cookiePair } })
    ).json()
    assert.deepEqual(
      lookupAfterImport.entry.dictionaries.map((d) => d.dictionaryId),
      ['1', '2']
    )

    // 5. Companion file overrides MDD, scoped CSS works, MDD audio supports Range 206 & 416
    const companionResp = await handle.app.request('/api/dict/1/override.txt', {
      headers: { cookie: cookiePair }
    })
    assert.equal(companionResp.status, 200)
    assert.equal(await companionResp.text(), 'companion-override')

    const cssResp = await handle.app.request('/api/dict/1/style.css?dictol-aggregate=1', {
      headers: { cookie: cookiePair }
    })
    assert.equal(cssResp.status, 200)
    assert.match(await cssResp.text(), /\.dictol-dictionary-1 \.sense/)

    const rangeResp = await handle.app.request('/api/dict/1/uk/ephemeral.mp3', {
      headers: { cookie: cookiePair, range: 'bytes=0-3' }
    })
    assert.equal(rangeResp.status, 206)
    assert.equal(rangeResp.headers.get('content-range'), 'bytes 0-3/16')
    assert.equal(Buffer.from(await rangeResp.arrayBuffer()).toString('utf8'), '0123')

    const badRange = await handle.app.request('/api/dict/1/uk/ephemeral.mp3', {
      headers: { cookie: cookiePair, range: 'bytes=999-1000' }
    })
    assert.equal(badRange.status, 416)

    // Path traversal rejected
    const traversal = await handle.app.request('/api/dict/1/..%2Fdictol.db', {
      headers: { cookie: cookiePair }
    })
    assert.equal(traversal.status, 400)

    // Aggregate document renders both dictionaries & versioned web entry assets
    const aggResp = await handle.app.request('/api/aggregate?term=ephemeral', {
      headers: { cookie: cookiePair }
    })
    assert.equal(aggResp.status, 200)
    const aggHtml = await aggResp.text()
    assert.match(aggHtml, /dictol-dictionary-section-1/)
    assert.match(aggHtml, /dictol-dictionary-section-2/)
    assert.match(aggHtml, /\/api\/dict\/1\/uk\/ephemeral\.mp3/)
    const assetMatch = aggHtml.match(/\/api\/assets\/web-entry\.js\?v=[a-f0-9]+/)
    assert.ok(assetMatch, 'expected versioned web-entry.js asset URL')

    const assetResp = await handle.app.request(assetMatch[0], {
      headers: { cookie: cookiePair }
    })
    assert.equal(assetResp.status, 200)
    assert.match(assetResp.headers.get('cache-control') ?? '', /immutable/)

    // 6. releaseDictionary closes handles and excludes dictionary from active scope
    await handle.releaseDictionary(1)
    assert.ok(
      globalThis.__webServerNativeMock.openedIndexes.some(
        (idx) => idx.mdxPath === mdx1 && idx.closed
      )
    )
    assert.ok(
      globalThis.__webServerNativeMock.openedMdx.some((m) => m.filePath === mdx1 && m.closed)
    )
    assert.ok(globalThis.__webServerNativeMock.openedMdd.some((m) => m.closed))

    const afterRelease = await (
      await handle.app.request('/api/lookup?term=ephemeral', { headers: { cookie: cookiePair } })
    ).json()
    assert.deepEqual(
      afterRelease.entry.dictionaries.map((d) => d.dictionaryId),
      ['2']
    )

    // Static web.html & public favicons served without auth
    const homeResp = await handle.app.request('/')
    assert.equal(homeResp.status, 200)
    assert.match(await homeResp.text(), /Dictol Web/)

    const faviconPngResp = await handle.app.request('/favicon.png')
    assert.equal(faviconPngResp.status, 200)
    assert.equal(faviconPngResp.headers.get('content-type'), 'image/png')

    const faviconIcoResp = await handle.app.request('/favicon.ico')
    assert.equal(faviconIcoResp.status, 200)
    assert.equal(faviconIcoResp.headers.get('content-type'), 'image/x-icon')
  } finally {
    await handle.dispose()
    db.close()
    delete globalThis.__webServerNativeMock
    rmSync(rootDir, { recursive: true, force: true })
  }
})
