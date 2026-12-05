/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const entry = path.resolve(__dirname, '../../src/main/translation/system.ts')
const { outputFiles } = esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  define: { 'process.platform': '"darwin"' },
  external: ['electron'],
  write: false
})

const request = {
  text: 'The Vision framework can detect rectangles, faces, text, and barcodes.',
  sourceLanguage: 'auto',
  targetLanguage: 'zh'
}
const unavailable = { error: '语言包尚未就绪', errorCode: 'language-pack-unavailable' }
const success = {
  text: 'Vision 框架能检测矩形、人脸、文本和条形码。',
  detectedSourceLanguage: 'en'
}
const helper = `
  const assert = require('node:assert/strict')
  const { readFileSync } = require('node:fs')
  assert.deepEqual(JSON.parse(readFileSync(0, 'utf8')), JSON.parse(process.argv[1]))
  process.stdout.write(process.argv[2])
`

function makeAdapter(responses) {
  const children = []
  const adapter = new Module(entry)
  const originalRequire = adapter.require.bind(adapter)
  const mocks = {
    electron: { app: { isPackaged: false, getAppPath: () => '/dictol-test' } },
    'node:fs': { existsSync: () => true },
    'node:os': { release: () => '26.2.1' },
    'node:child_process': {
      spawn(_path, _arguments, options) {
        assert.ok(children.length < responses.length, 'Unexpected system translation attempt')
        const input = { ...request, sourceLanguage: 'en' }
        const output = responses[children.length]
        const child = spawn(
          process.execPath,
          ['-e', helper, JSON.stringify(input), JSON.stringify(output)],
          options
        )
        children.push(child)
        return child
      }
    }
  }
  adapter.require = (name) => (Object.hasOwn(mocks, name) ? mocks[name] : originalRequire(name))
  adapter._compile(outputFiles[0].text, entry)
  return { translate: adapter.exports.translateWithSystem, children }
}

test('system translation retries a language pack that becomes ready within one request', async () => {
  const { translate, children } = makeAdapter([unavailable, success])
  const result = await translate(request, new AbortController().signal, ['zh', 'en'])
  assert.deepEqual(result, success)
  assert.equal(children.length, 2)
})

test('system translation surfaces a persistent language pack error after bounded retries', async () => {
  const { translate, children } = makeAdapter([unavailable, unavailable, unavailable])
  await assert.rejects(translate(request, new AbortController().signal, ['zh', 'en']), {
    message: unavailable.error
  })
  assert.equal(children.length, 3)
})

test('system translation surfaces other errors immediately', async () => {
  const unsupported = { error: '系统翻译不支持当前语言对。' }
  const { translate, children } = makeAdapter([unsupported])
  await assert.rejects(translate(request, new AbortController().signal, ['zh', 'en']), {
    message: unsupported.error
  })
  assert.equal(children.length, 1)
})

test('cancelling a translation stops language pack retries', async () => {
  const controller = new AbortController()
  const { translate, children } = makeAdapter([unavailable])
  const translation = translate(request, controller.signal, ['zh', 'en'])
  children[0].once('close', () => controller.abort())
  await assert.rejects(translation, { name: 'AbortError' })
  assert.equal(children.length, 1)
})
