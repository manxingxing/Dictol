/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')

const languageBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/translation/language.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false
})

const configAndServiceBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/translation/service.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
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

const controllerBundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/controller/translation.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', '@dictol/accessibility-native'],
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

test('detectLanguage & resolveTargetLanguage: zh/en preference fallback and mixed script', async () => {
  const built = await languageBundle
  const { detectLanguage, resolveTargetLanguage } = loadBundle(
    built.outputFiles[0].text,
    path.join(root, 'src/main/translation/language.ts')
  )

  // Short ambiguous Latin words prefer user's en preference under zh/en
  assert.equal(detectLanguage('annotation', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('do', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('Gift', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('Tapping', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('tapping', ['zh', 'en']), 'en')
  assert.equal(resolveTargetLanguage('annotation', 'zh', 'en'), 'zh')
  assert.equal(resolveTargetLanguage('do', 'zh', 'en'), 'zh')
  assert.equal(resolveTargetLanguage('Gift', 'zh', 'en'), 'zh')
  assert.equal(resolveTargetLanguage('Tapping', 'zh', 'en'), 'zh')

  // Chinese & Chinese-dominant mixed text route to secondary language (en)
  assert.equal(detectLanguage('今天天气很好', ['zh', 'en']), 'zh')
  assert.equal(detectLanguage('这个 API 的 timeout 设置得太短了', ['zh', 'en']), 'zh')
  assert.equal(resolveTargetLanguage('今天天气很好', 'zh', 'en'), 'en')
  assert.equal(resolveTargetLanguage('这个 API 的 timeout 设置得太短了', 'zh', 'en'), 'en')

  // English-dominant mixed text stays en -> zh
  assert.equal(detectLanguage('Use 微信 to pay', ['zh', 'en']), 'en')
  assert.equal(resolveTargetLanguage('Use 微信 to pay', 'zh', 'en'), 'zh')

  // Kana & Hangul
  assert.equal(detectLanguage('こんにちは', ['zh', 'en']), 'ja')
  assert.equal(detectLanguage('안녕하세요', ['zh', 'en']), 'ko')
  assert.equal(resolveTargetLanguage('こんにちは', 'zh', 'en'), 'zh')

  // Empty or non-letter text returns null and defaults to primary targetLanguage
  assert.equal(detectLanguage('   ', ['zh', 'en']), null)
  assert.equal(detectLanguage('123456 !@#', ['zh', 'en']), null)
  assert.equal(resolveTargetLanguage('123456', 'zh', 'en'), 'zh')
})

test('single Latin words use the supported Latin languages and sentences keep the full detector', async () => {
  const built = await languageBundle
  const { detectLanguage, resolveTargetLanguage } = loadBundle(
    built.outputFiles[0].text,
    path.join(root, 'src/main/translation/language.ts')
  )

  assert.equal(detectLanguage('barcodes', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('“barcodes!”', ['zh', 'en']), 'en')
  assert.equal(detectLanguage('barcode', ['zh', 'en']), 'en')
  assert.equal(resolveTargetLanguage('barcodes', 'en', 'zh'), 'zh')
  assert.equal(detectLanguage('développement', ['zh', 'en']), 'fr')
  assert.equal(detectLanguage('Geschwindigkeit', ['zh', 'en']), 'de')

  assert.equal(detectLanguage('Hola, ¿cómo estás hoy?', ['en', 'zh']), 'es')
  assert.equal(detectLanguage('Привет, как дела?', ['en', 'zh']), 'ru')
})

test('detectLanguage & resolveTargetLanguage: zh/de, en/zh, ja/en and non-6 languages', async () => {
  const built = await languageBundle
  const { detectLanguage, resolveTargetLanguage } = loadBundle(
    built.outputFiles[0].text,
    path.join(root, 'src/main/translation/language.ts')
  )

  // zh/de: Gift leans toward de -> zh
  assert.equal(detectLanguage('Gift', ['zh', 'de']), 'de')
  assert.equal(detectLanguage('Guten Tag', ['zh', 'de']), 'de')
  assert.equal(resolveTargetLanguage('Gift', 'zh', 'de'), 'zh')

  // en/zh: Spanish & Russian are NOT forced into the 6 configured languages
  assert.equal(detectLanguage('Hola, ¿cómo estás hoy?', ['en', 'zh']), 'es')
  assert.equal(resolveTargetLanguage('Hola, ¿cómo estás hoy?', 'en', 'zh'), 'en')
  assert.equal(detectLanguage('Привет, как дела?', ['en', 'zh']), 'ru')
  assert.equal(resolveTargetLanguage('Привет, как дела?', 'en', 'zh'), 'en')

  // en/zh: English switches to zh, Chinese goes to en
  assert.equal(resolveTargetLanguage('Hello world, how are you today?', 'en', 'zh'), 'zh')
  assert.equal(resolveTargetLanguage('今天天气很好', 'en', 'zh'), 'en')

  // ja/en: Kanji-only respects ja preference when zh is not configured
  assert.equal(detectLanguage('東京', ['ja', 'en']), 'ja')
  assert.equal(resolveTargetLanguage('東京', 'ja', 'en'), 'en')
})

test('AppConfigStore & TranslationService keep targetLanguage and secondaryTargetLanguage distinct by swapping', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-lang-config-'))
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
    const { TranslationService } = loadBundle(
      (await configAndServiceBundle).outputFiles[0].text,
      path.join(root, 'src/main/translation/service.ts'),
      { electron: electronMock }
    )

    const store = new AppConfigStore(path.join(tempDir, 'config.json'))
    const service = new TranslationService(store)

    const initial = service.getConfig()
    assert.equal(initial.targetLanguage, 'zh')
    assert.equal(initial.secondaryTargetLanguage, 'en')
    assert.equal(service.resolveTargetLanguage('barcodes'), 'zh')
    assert.equal(service.resolveTargetLanguage('今天天气很好'), 'en')
    assert.equal(store.load().shortcuts.replaceEditableSelection, '')

    // Setting targetLanguage equal to secondaryTargetLanguage swaps them automatically
    const swapped1 = service.setTargetLanguage('en')
    assert.equal(swapped1.targetLanguage, 'en')
    assert.equal(swapped1.secondaryTargetLanguage, 'zh')

    // Setting secondaryTargetLanguage equal to targetLanguage swaps them back
    const swapped2 = service.setSecondaryTargetLanguage('en')
    assert.equal(swapped2.targetLanguage, 'zh')
    assert.equal(swapped2.secondaryTargetLanguage, 'en')

    // Setting secondaryTargetLanguage to distinct language preserves targetLanguage
    const updated = service.setSecondaryTargetLanguage('ja')
    assert.equal(updated.targetLanguage, 'zh')
    assert.equal(updated.secondaryTargetLanguage, 'ja')
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('TranslationController resolves target language for authorized senders and validates input', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-lang-controller-'))
  try {
    const handlers = new Map()
    const electronMock = {
      app: { getPath: () => tempDir, isPackaged: false, getAppPath: () => root },
      safeStorage: { isEncryptionAvailable: () => false },
      ipcMain: {
        handle: (channel, fn) => handlers.set(channel, fn),
        on: () => undefined
      },
      shell: { openExternal: async () => undefined }
    }
    const { AppConfigStore } = loadBundle(
      (await appConfigBundle).outputFiles[0].text,
      path.join(root, 'src/main/app-config.ts'),
      { electron: electronMock }
    )
    const { TranslationService } = loadBundle(
      (await configAndServiceBundle).outputFiles[0].text,
      path.join(root, 'src/main/translation/service.ts'),
      { electron: electronMock }
    )
    const { TranslationController } = loadBundle(
      (await controllerBundle).outputFiles[0].text,
      path.join(root, 'src/main/controller/translation.ts'),
      { electron: electronMock, '@dictol/accessibility-native': {} }
    )

    const store = new AppConfigStore(path.join(tempDir, 'config.json'))
    const service = new TranslationService(store)
    const mainSender = { id: 1 }
    const popupSender = { id: 2 }
    const controller = new TranslationController({
      mainWindow: { isDestroyed: () => false, webContents: mainSender },
      windowManager: {
        selectionTranslationWindow: { isDestroyed: () => false, webContents: popupSender }
      },
      translationService: service
    })
    controller.mount()

    const resolveHandler = handlers.get('translation:resolve-target-language')
    assert.equal(typeof resolveHandler, 'function')
    assert.equal(resolveHandler({ sender: mainSender }, 'barcodes'), 'zh')
    assert.equal(resolveHandler({ sender: popupSender }, '今天天气很好'), 'en')
    assert.equal(resolveHandler({ sender: { id: 99 } }, 'barcodes'), null)
    assert.throws(() => resolveHandler({ sender: mainSender }, '   '), /待识别的翻译文本无效/)
    assert.throws(() => resolveHandler({ sender: mainSender }, 123), /待识别的翻译文本无效/)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})
