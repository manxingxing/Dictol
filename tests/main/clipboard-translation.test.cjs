/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')
const sharp = require('sharp')

const root = path.resolve(__dirname, '../..')
const bundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/action/clipboard-translation.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', '@dictol/ocr-native', 'sharp', '../output-path'],
  write: false
})

const png = sharp({ create: { width: 10, height: 10, channels: 3, background: '#fa0010' } })
  .png()
  .toBuffer()
const jpeg = sharp({ create: { width: 20, height: 20, channels: 3, background: '#f0a820' } })
  .jpeg()
  .toBuffer()
const macConfig = { engine: 'system', recognitionMode: 'fast' }
const windowsConfig = { engine: 'system', language: 'ja-JP', captureEngine: 'wgc' }
const cursor = { x: -100, y: 60 }

function ocrResult(text) {
  return { observations: [{ x: 0.1, y: 0.1, width: 0.8, height: 0.2, text }] }
}

function clipboardItem(entries) {
  const reads = []
  return {
    reads,
    types: Object.keys(entries),
    async getType(type) {
      reads.push(type)
      const value = entries[type]
      if (value instanceof Error) throw value
      return new Blob([await value], { type })
    }
  }
}

async function setup({ read, config = macConfig, recognize = async () => ocrResult('识别文本') }) {
  const translations = []
  const ocrCalls = []
  const sharpCalls = []
  const messages = []
  let readCount = 0
  let pointer = cursor

  class StatusWindow {
    constructor(options) {
      assert.equal(options.focusable, false)
    }
    destroyed = false
    source = ''
    webContents = {
      executeJavaScript: async (source) => {
        this.source = source
      }
    }
    setAlwaysOnTop() {
      return undefined
    }
    setVisibleOnAllWorkspaces() {
      return undefined
    }
    setBounds(bounds) {
      this.bounds = bounds
    }
    async loadURL(url) {
      assert.equal(url, 'screenshot-progress.html')
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return false
    }
    showInactive() {
      messages.push({ source: this.source, bounds: this.bounds })
    }
    destroy() {
      this.destroyed = true
    }
  }

  const recordOcr =
    (platform) =>
    async (bytes, ...options) => {
      ocrCalls.push({ platform, bytes, options })
      return recognize()
    }
  const mocks = {
    electron: {
      BrowserWindow: StatusWindow,
      clipboard: { read: () => read(++readCount) },
      screen: {
        getCursorScreenPoint: () => pointer,
        getDisplayNearestPoint: (point) => {
          assert.deepEqual(point, cursor)
          return { workArea: { x: -1200, y: 0, width: 1200, height: 1000 } }
        }
      }
    },
    '@dictol/ocr-native': {
      recognizeMacText: recordOcr('darwin'),
      recognizeWindowsText: recordOcr('win32')
    },
    sharp: (bytes) => {
      sharpCalls.push(bytes)
      return sharp(bytes)
    },
    '../output-path': { resolveRendererUrl: (url) => url }
  }
  const result = await bundle
  const filename = path.join(root, 'clipboard-translation.test-bundle.cjs')
  const compiled = new Module(filename, module)
  const originalRequire = compiled.require.bind(compiled)
  compiled.filename = filename
  compiled.require = (name) => mocks[name] ?? originalRequire(name)
  compiled._compile(result.outputFiles[0].text, filename)
  const action = new compiled.exports.ClipboardTranslationAction({
    appConfig: { load: () => ({ ocr: config }) },
    actions: { translation: { showSelection: (text) => translations.push(text) } }
  })
  return {
    action,
    translations,
    ocrCalls,
    sharpCalls,
    messages,
    getReadCount: () => readCount,
    movePointer: () => (pointer = { x: 125, y: 720 })
  }
}

const settleFeedback = () => new Promise((resolve) => setImmediate(resolve))

test('uses the first image item and passes its first PNG through unchanged', async () => {
  const text = clipboardItem({ 'text/plain': 'ignore' })
  const first = clipboardItem({ 'text/plain': 'ignore', 'image/png': png, 'image/jpeg': jpeg })
  const second = clipboardItem({ 'image/jpeg': jpeg })
  const run = await setup({ read: async () => [text, first, second] })

  await run.action.translateFromClipboard()

  assert.equal(run.getReadCount(), 1)
  assert.deepEqual([text.reads, first.reads, second.reads], [[], ['image/png'], []])
  assert.deepEqual(run.sharpCalls, [])
  assert.deepEqual(run.ocrCalls, [
    { platform: 'darwin', bytes: await png, options: [['en-US', 'fr-FR', 'de-DE'], 'fast'] }
  ])
  assert.deepEqual(run.translations, ['识别文本'])
})

test('converts the first JPEG to PNG once and uses the configured Windows OCR language', async () => {
  const first = clipboardItem({ 'image/jpeg': jpeg, 'image/png': png })
  const second = clipboardItem({ 'image/png': png })
  const run = await setup({
    read: async () => [first, second],
    config: windowsConfig,
    recognize: async () => ocrResult(` ${'x'.repeat(10_001)} `)
  })

  await run.action.translateFromClipboard()

  assert.deepEqual([first.reads, second.reads], [['image/jpeg'], []])
  assert.deepEqual(run.sharpCalls, [await jpeg])
  const [call] = run.ocrCalls
  assert.equal(call.platform, 'win32')
  assert.deepEqual(call.options, ['ja-JP'])
  const metadata = await sharp(call.bytes).metadata()
  assert.equal(metadata.format, 'png')
  assert.equal(metadata.width, 20)
  assert.deepEqual(run.translations, ['x'.repeat(10_000)])
})

test('trims and translates the first nonblank plain text with no images', async () => {
  const blank = clipboardItem({ 'text/plain': ' \n\t' })
  const first = clipboardItem({ 'text/plain': ' first line\nsecond line  ' })
  const second = clipboardItem({ 'text/plain': 'ignore' })
  const run = await setup({ read: async () => [blank, first, second] })

  await run.action.translateFromClipboard()

  assert.deepEqual(run.translations, ['first line\nsecond line'])
  assert.deepEqual([blank.reads, first.reads, second.reads], [['text/plain'], ['text/plain'], []])
  assert.deepEqual(run.ocrCalls, [])
})

test('ignores missing input, whitespace, file references and HTML-only images', async () => {
  const file = clipboardItem({
    'text/uri-list': 'file:///tmp/image.png',
    'text/html': '<img src="https://example.com/image.png">'
  })
  const blank = clipboardItem({ 'text/plain': ' \t' })
  const run = await setup({ read: async (count) => (count === 1 ? [] : [file, blank]) })

  await run.action.translateFromClipboard()
  await run.action.translateFromClipboard()

  assert.deepEqual(file.reads, [])
  assert.deepEqual([run.translations, run.ocrCalls, run.messages], [[], [], []])
})

for (const input of [new Error('data unavailable'), 'invalid JPEG']) {
  const scenario = input instanceof Error ? 'unreadable' : 'undecodable'
  test(`shows image feedback for ${scenario} data without trying another format or item`, async () => {
    const first = clipboardItem({ 'image/jpeg': input, 'image/png': png, 'text/plain': 'ignore' })
    const second = clipboardItem({ 'image/png': png })
    const run = await setup({ read: async () => [first, second] })

    const pending = run.action.translateFromClipboard()
    run.movePointer()
    await pending
    await settleFeedback()

    assert.deepEqual([first.reads, second.reads], [['image/jpeg'], []])
    assert.deepEqual([run.translations, run.ocrCalls], [[], []])
    assert.equal(run.messages.length, 1)
    assert.match(run.messages[0].source, /无法读取剪贴板图片/)
    assert.equal(run.messages[0].bounds.y, cursor.y + 10)
    assert.ok(run.messages[0].bounds.x < 0)
    run.action.dispose()
  })
}

test('reuses OCR feedback for blank text, corrupt PNG and OCR engine failure', async () => {
  const valid = await png
  const truncated = valid.subarray(0, 48)
  const cases = [
    { bytes: valid, recognize: async () => ocrResult('   '), message: /没有识别到文字/ },
    {
      bytes: truncated,
      recognize: async () => {
        throw new Error('decode failed in native OCR')
      },
      message: /无法读取剪贴板图片/
    },
    {
      bytes: valid,
      recognize: async () => {
        throw new Error('OCR engine unavailable')
      },
      message: /剪贴板图片识别失败/
    }
  ]
  for (const { bytes, recognize, message } of cases) {
    const run = await setup({
      read: async () => [clipboardItem({ 'image/png': bytes })],
      recognize
    })
    await run.action.translateFromClipboard()
    await settleFeedback()
    assert.deepEqual(run.translations, [])
    assert.equal(run.messages.length, 1)
    assert.match(run.messages[0].source, message)
    run.action.dispose()
  }
})

const oldCompletions = {
  success: (result) => result.resolve(ocrResult('old image')),
  failure: (result) => result.reject(new Error('old failure'))
}
for (const [outcome, completeOldRequest] of Object.entries(oldCompletions)) {
  test(`a newer text request suppresses the previous OCR ${outcome}`, async () => {
    const started = Promise.withResolvers()
    const result = Promise.withResolvers()
    const run = await setup({
      read: async (count) =>
        count === 1
          ? [clipboardItem({ 'image/png': png })]
          : [clipboardItem({ 'text/plain': 'latest' })],
      recognize: () => {
        started.resolve()
        return result.promise
      }
    })
    const pending = run.action.translateFromClipboard()
    await started.promise
    await run.action.translateFromClipboard()
    completeOldRequest(result)
    await pending
    await settleFeedback()

    assert.deepEqual(run.translations, ['latest'])
    assert.deepEqual(run.messages, [])
  })
}

test('disposing during clipboard read suppresses late OCR and translation', async () => {
  const read = Promise.withResolvers()
  const run = await setup({ read: () => read.promise })
  const pending = run.action.translateFromClipboard()
  run.action.dispose()
  read.resolve([clipboardItem({ 'image/png': png })])
  await pending

  assert.deepEqual([run.translations, run.ocrCalls, run.messages], [[], [], []])
})
