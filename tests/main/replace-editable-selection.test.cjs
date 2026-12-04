/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')

const actionBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/action/replace-editable-selection.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', '@dictol/accessibility-native', '../output-path'],
  write: false
})

const serviceBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/translation/service.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', './providers'],
  write: false
})

const controllerBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/controller/translation.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', '@dictol/accessibility-native'],
  write: false
})

const appConfigBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/app-config.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  write: false
})

function loadBundle(code, filename, mocks = {}) {
  const mod = new Module(filename)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalRequire = mod.require.bind(mod)
  mod.require = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request]
    return originalRequire(request)
  }
  mod._compile(code, filename)
  return mod.exports
}

function createFakeStatusWindow() {
  const events = []
  return {
    events,
    async showProgress(anchor, message) {
      events.push({ type: 'progress', anchor, message })
    },
    showMessage(anchor, message, durationMs) {
      events.push({ type: 'message', anchor, message, durationMs })
    },
    close() {
      events.push({ type: 'close' })
    }
  }
}

test('ReplaceEditableSelectionAction: happy path confirms write, routes zh->en, and closes HUD', async () => {
  const { ReplaceEditableSelectionAction } = loadBundle(
    (await actionBundle).outputFiles[0].text,
    path.join(root, 'src/main/action/replace-editable-selection.ts'),
    {
      electron: { screen: { getCursorScreenPoint: () => ({ x: 10, y: 20 }) } },
      '@dictol/accessibility-native': {},
      '../output-path': { resolveRendererUrl: (u) => u }
    }
  )

  const statusWindow = createFakeStatusWindow()
  const replaceCalls = []
  const translateCalls = []
  const action = new ReplaceEditableSelectionAction(
    {
      appConfig: {
        load: () => ({
          translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en', providers: [] }
        })
      },
      translationService: {
        translateWithFallback: async (input) => {
          translateCalls.push(input)
          return { text: 'Hello world', providerId: 'p1', providerName: 'P1' }
        }
      }
    },
    {
      statusWindow,
      getCursorPoint: () => ({ x: 10, y: 20 }),
      platform: {
        captureEditableSelection: async () => ({
          result: {
            sessionId: 'sess-1',
            text: '你好世界',
            selectedWholeField: true,
            anchor: { x: 100, y: 200, width: 80, height: 24 }
          }
        }),
        replaceEditableSelection: async (sessionId, text) => {
          replaceCalls.push({ sessionId, text })
          return { status: 'confirmed' }
        },
        releaseEditableSelection: async () => {}
      }
    }
  )

  await action.trigger()

  assert.equal(translateCalls.length, 1)
  assert.equal(translateCalls[0].targetLanguage, 'en')
  assert.deepEqual(replaceCalls, [{ sessionId: 'sess-1', text: 'Hello world' }])
  assert.ok(statusWindow.events.some((e) => e.type === 'progress' && e.message === '翻译中…'))
  assert.equal(statusWindow.events.at(-1).type, 'close')
})

test('ReplaceEditableSelectionAction: handles unconfirmed without retrying, and rejected/capture errors cleanly', async () => {
  const { ReplaceEditableSelectionAction } = loadBundle(
    (await actionBundle).outputFiles[0].text,
    path.join(root, 'src/main/action/replace-editable-selection.ts'),
    {
      electron: { screen: { getCursorScreenPoint: () => ({ x: 10, y: 20 }) } },
      '@dictol/accessibility-native': {},
      '../output-path': { resolveRendererUrl: (u) => u }
    }
  )

  // 1. unconfirmed write: single replace call, truthful prompt, no retry
  const status1 = createFakeStatusWindow()
  let replaceCount = 0
  const action1 = new ReplaceEditableSelectionAction(
    {
      appConfig: {
        load: () => ({
          translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en', providers: [] }
        })
      },
      translationService: {
        translateWithFallback: async () => ({ text: '注释', providerId: 'p1', providerName: 'P1' })
      }
    },
    {
      statusWindow: status1,
      getCursorPoint: () => ({ x: 10, y: 20 }),
      platform: {
        captureEditableSelection: async () => ({
          result: { sessionId: 's1', text: 'annotation', selectedWholeField: false }
        }),
        replaceEditableSelection: async () => {
          replaceCount++
          return { status: 'unconfirmed', failure: 'write-failed' }
        },
        releaseEditableSelection: async () => {}
      }
    }
  )

  await action1.trigger()
  assert.equal(replaceCount, 1)
  const lastMsg1 = status1.events.filter((e) => e.type === 'message').at(-1)
  assert.equal(lastMsg1.message, '已发送替换，但无法确认写入结果，请检查当前输入框')

  // 2. elevated-target capture failure: never calls translationService
  const status2 = createFakeStatusWindow()
  let translated = false
  const action2 = new ReplaceEditableSelectionAction(
    {
      appConfig: {
        load: () => ({
          translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en', providers: [] }
        })
      },
      translationService: {
        translateWithFallback: async () => {
          translated = true
          return { text: 'x', providerId: 'p1', providerName: 'P1' }
        }
      }
    },
    {
      statusWindow: status2,
      getCursorPoint: () => ({ x: 10, y: 20 }),
      platform: {
        captureEditableSelection: async () => ({ failure: 'elevated-target' }),
        replaceEditableSelection: async () => ({ status: 'confirmed' }),
        releaseEditableSelection: async () => {}
      }
    }
  )

  await action2.trigger()
  assert.equal(translated, false)
  assert.equal(
    status2.events.filter((e) => e.type === 'message').at(-1).message,
    '目标应用权限更高，无法写入译文'
  )

  // 3. rejected due to clipboard-changed
  const status3 = createFakeStatusWindow()
  const action3 = new ReplaceEditableSelectionAction(
    {
      appConfig: {
        load: () => ({
          translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en', providers: [] }
        })
      },
      translationService: {
        translateWithFallback: async () => ({ text: '译文', providerId: 'p1', providerName: 'P1' })
      }
    },
    {
      statusWindow: status3,
      getCursorPoint: () => ({ x: 10, y: 20 }),
      platform: {
        captureEditableSelection: async () => ({
          result: { sessionId: 's3', text: 'hello', selectedWholeField: false }
        }),
        replaceEditableSelection: async () => ({
          status: 'rejected',
          failure: 'clipboard-changed'
        }),
        releaseEditableSelection: async () => {}
      }
    }
  )

  await action3.trigger()
  assert.equal(
    status3.events.filter((e) => e.type === 'message').at(-1).message,
    '剪贴板已被更新，已停止替换以保留新内容'
  )
})

test('ReplaceEditableSelectionAction: cancels previous run on re-trigger and ignores re-trigger while writing', async () => {
  const { ReplaceEditableSelectionAction } = loadBundle(
    (await actionBundle).outputFiles[0].text,
    path.join(root, 'src/main/action/replace-editable-selection.ts'),
    {
      electron: { screen: { getCursorScreenPoint: () => ({ x: 10, y: 20 }) } },
      '@dictol/accessibility-native': {},
      '../output-path': { resolveRendererUrl: (u) => u }
    }
  )

  let captureSeq = 0
  const released = []
  const replaced = []
  let resolveFirstTranslate
  let resolveSecondWrite

  const action = new ReplaceEditableSelectionAction(
    {
      appConfig: {
        load: () => ({
          translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en', providers: [] }
        })
      },
      translationService: {
        translateWithFallback: ({ text, signal }) =>
          new Promise((resolve, reject) => {
            if (text === 'first') {
              signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
              resolveFirstTranslate = () =>
                resolve({ text: '第一', providerId: 'p1', providerName: 'P1' })
            } else {
              resolve({ text: '第二', providerId: 'p1', providerName: 'P1' })
            }
          })
      }
    },
    {
      statusWindow: createFakeStatusWindow(),
      getCursorPoint: () => ({ x: 0, y: 0 }),
      platform: {
        captureEditableSelection: async () => {
          captureSeq++
          return {
            result: {
              sessionId: `sess-${captureSeq}`,
              text: captureSeq === 1 ? 'first' : 'second',
              selectedWholeField: false
            }
          }
        },
        replaceEditableSelection: (sessionId, text) =>
          new Promise((resolve) => {
            replaced.push({ sessionId, text })
            resolveSecondWrite = () => resolve({ status: 'confirmed' })
          }),
        releaseEditableSelection: async (id) => {
          released.push(id)
        }
      }
    }
  )

  const run1 = action.trigger()
  await new Promise((r) => setImmediate(r))
  // Re-trigger during first translation: cancels run1 and releases sess-1
  const run2 = action.trigger()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(released, ['sess-1'])

  // Trigger while run2 is in writing phase: must be ignored
  const run3 = action.trigger()
  await run3
  assert.equal(captureSeq, 2)

  resolveFirstTranslate?.()
  resolveSecondWrite?.()
  await Promise.all([run1, run2])
  assert.deepEqual(replaced, [{ sessionId: 'sess-2', text: '第二' }])
})

test('TranslationService.translateWithFallback: follows configured provider order, skips disabled, and falls back', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-fallback-'))
  try {
    const electronMock = {
      app: { getPath: () => tempDir, isPackaged: false, getAppPath: () => root },
      safeStorage: { isEncryptionAvailable: () => false }
    }
    const { AppConfigStore } = loadBundle(
      (await appConfigBundle).outputFiles[0].text,
      path.join(root, 'src/main/app-config.ts'),
      { electron: electronMock }
    )

    const attempts = []
    const fakeAdapters = {
      'google-web': async () => {
        attempts.push('google-web')
        throw new Error('网络超时')
      },
      'bing-web': async () => {
        attempts.push('bing-web')
        return { text: '   ' } // blank output triggers fallback
      },
      'youdao-web': async () => {
        attempts.push('youdao-web')
        return { text: '成功译文', detectedSourceLanguage: 'en' }
      },
      system: async () => {
        attempts.push('system')
        throw new Error('系统翻译尚未下载对应语言包')
      }
    }

    const { TranslationService } = loadBundle(
      (await serviceBundle).outputFiles[0].text,
      path.join(root, 'src/main/translation/service.ts'),
      {
        electron: electronMock,
        './providers': { adapters: fakeAdapters }
      }
    )

    const store = new AppConfigStore(path.join(tempDir, 'config.json'))
    const base = store.load()
    store.save({
      ...base,
      translation: {
        targetLanguage: 'zh',
        secondaryTargetLanguage: 'en',
        providers: [
          {
            id: 'system-translation',
            kind: 'system',
            name: '系统翻译',
            enabled: false,
            options: {}
          },
          { id: 'disabled-1', kind: 'youdao-web', name: '禁用', enabled: false, options: {} },
          { id: 'p-google', kind: 'google-web', name: 'Google', enabled: true, options: {} },
          { id: 'p-bing', kind: 'bing-web', name: 'Bing', enabled: true, options: {} },
          { id: 'p-youdao', kind: 'youdao-web', name: '有道', enabled: true, options: {} }
        ]
      }
    })

    const service = new TranslationService(store)
    const result = await service.translateWithFallback({
      text: 'hello',
      targetLanguage: 'zh',
      signal: new AbortController().signal
    })
    assert.deepEqual(attempts, ['google-web', 'bing-web', 'youdao-web'])
    assert.equal(result.text, '成功译文')
    assert.equal(result.providerId, 'p-youdao')

    // Aborted signal stops immediately without trying providers
    attempts.length = 0
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(
      () =>
        service.translateWithFallback({
          text: 'hello',
          targetLanguage: 'zh',
          signal: aborted.signal
        }),
      /abort/i
    )
    assert.deepEqual(attempts, [])

    // No enabled providers gives clear error
    store.save({
      ...store.load(),
      translation: {
        targetLanguage: 'zh',
        secondaryTargetLanguage: 'en',
        providers: [
          {
            id: 'system-translation',
            kind: 'system',
            name: '系统翻译',
            enabled: false,
            options: {}
          },
          { id: 'disabled-1', kind: 'youdao-web', name: '禁用', enabled: false, options: {} }
        ]
      }
    })
    await assert.rejects(
      () =>
        service.translateWithFallback({
          text: 'hello',
          targetLanguage: 'zh',
          signal: new AbortController().signal
        }),
      /启用并配置至少一个翻译服务/
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('TranslationController: replace shortcut defaults to empty, saves, clears, and rolls back on conflict', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-replace-shortcut-'))
  try {
    const handlers = new Map()
    const electronMock = {
      app: { getPath: () => tempDir, isPackaged: false, getAppPath: () => root },
      ipcMain: {
        handle: (channel, fn) => handlers.set(channel, fn),
        on: () => {}
      },
      shell: { openExternal: async () => {} }
    }
    const { AppConfigStore } = loadBundle(
      (await appConfigBundle).outputFiles[0].text,
      path.join(root, 'src/main/app-config.ts'),
      { electron: electronMock }
    )
    const { TranslationController } = loadBundle(
      (await controllerBundle).outputFiles[0].text,
      path.join(root, 'src/main/controller/translation.ts'),
      {
        electron: electronMock,
        '@dictol/accessibility-native': {}
      }
    )

    const store = new AppConfigStore(path.join(tempDir, 'config.json'))
    let registeredShortcut = ''
    const blockedShortcuts = new Set(['Alt+Conflict'])
    const runtime = {
      appConfig: store,
      mainWindow: { isDestroyed: () => false, webContents: { id: 1 } },
      windowManager: {},
      shortcutRegister: {
        isRegistered: (cmd) => cmd === 'replaceEditableSelection' && Boolean(registeredShortcut)
      },
      restartReplaceEditableSelectionShortcut: () => {
        const current = store.load().shortcuts.replaceEditableSelection
        if (!current) {
          registeredShortcut = ''
          return false
        }
        if (blockedShortcuts.has(current)) {
          registeredShortcut = ''
          return false
        }
        registeredShortcut = current
        return true
      }
    }

    const controller = new TranslationController(runtime)
    controller.mount()

    const event = { sender: { id: 1 } }
    const getStatus = handlers.get('translation:replace-shortcut-status')
    const setShortcut = handlers.get('translation:set-replace-shortcut')

    assert.equal(getStatus(event).shortcut, '')
    assert.equal(getStatus(event).registered, false)

    // Save valid shortcut
    const okRes = setShortcut(event, 'Alt+Shift+R')
    assert.equal(okRes.ok, true)
    assert.equal(okRes.status.shortcut, 'Alt+Shift+R')
    assert.equal(okRes.status.registered, true)

    // Conflict rolls back to previous shortcut
    const conflictRes = setShortcut(event, 'Alt+Conflict')
    assert.equal(conflictRes.ok, false)
    assert.equal(conflictRes.status.shortcut, 'Alt+Shift+R')
    assert.equal(conflictRes.status.registered, true)
    assert.equal(store.load().shortcuts.replaceEditableSelection, 'Alt+Shift+R')

    // Clear shortcut
    const clearRes = setShortcut(event, '')
    assert.equal(clearRes.ok, true)
    assert.equal(clearRes.status.shortcut, '')
    assert.equal(clearRes.status.registered, false)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('ReplaceEditableSelectionAction: serializes captures so an earlier slow capture cannot clobber a newer single-slot native session', async () => {
  const { ReplaceEditableSelectionAction } = loadBundle(
    (await actionBundle).outputFiles[0].text,
    path.join(root, 'src/main/action/replace-editable-selection.ts'),
    {
      electron: { screen: { getCursorScreenPoint: () => ({ x: 1, y: 2 }) } },
      '@dictol/accessibility-native': {},
      '../output-path': { resolveRendererUrl: (u) => u }
    }
  )
  const status = createFakeStatusWindow()

  // Simulate single-slot native session semantics
  let nativeSlot = null
  let inFlightCaptures = 0
  let maxConcurrentCaptures = 0
  let captureCount = 0
  let releaseFirstCapture
  const firstCaptureStarted = new Promise((resolve) => {
    releaseFirstCapture = resolve
  })
  let finishFirstCapture
  const released = []
  const replaced = []

  const platform = {
    captureEditableSelection: async () => {
      captureCount++
      inFlightCaptures++
      maxConcurrentCaptures = Math.max(maxConcurrentCaptures, inFlightCaptures)
      const id = `s-${captureCount}`
      if (captureCount === 1) {
        releaseFirstCapture()
        await new Promise((resolve) => {
          finishFirstCapture = resolve
        })
      }
      nativeSlot = id
      inFlightCaptures--
      return { result: { sessionId: id, text: `hello ${captureCount}`, selectedWholeField: false } }
    },
    replaceEditableSelection: async (sessionId, text) => {
      if (nativeSlot !== sessionId) {
        return { status: 'rejected', failure: 'session-invalid' }
      }
      nativeSlot = null
      replaced.push({ sessionId, text })
      return { status: 'confirmed' }
    },
    releaseEditableSelection: async (sessionId) => {
      released.push(sessionId)
      if (nativeSlot === sessionId) nativeSlot = null
    }
  }

  const runtime = {
    appConfig: {
      load: () => ({ translation: { targetLanguage: 'zh', secondaryTargetLanguage: 'en' } })
    },
    translationService: {
      translateWithFallback: async ({ text }) => ({ text: `译:${text}`, providerId: 'p1' })
    }
  }

  const action = new ReplaceEditableSelectionAction(runtime, {
    platform,
    statusWindow: status,
    getCursorPoint: () => ({ x: 1, y: 2 })
  })

  const first = action.trigger()
  await firstCaptureStarted

  // Second and third triggers arrive while first capture is still running
  const second = action.trigger()
  const third = action.trigger()

  // Only the first capture should be running right now
  assert.equal(captureCount, 1)
  assert.equal(maxConcurrentCaptures, 1)

  finishFirstCapture()
  await Promise.all([first, second, third])

  assert.equal(maxConcurrentCaptures, 1)
  // Second trigger was superseded before running capture; only first (released) and third (active) ran
  assert.equal(captureCount, 2)
  assert.deepEqual(released, ['s-1'])
  assert.deepEqual(replaced, [{ sessionId: 's-2', text: '译:hello 2' }])
  assert.equal(
    status.events.some((e) => e.type === 'message'),
    false
  )
})
