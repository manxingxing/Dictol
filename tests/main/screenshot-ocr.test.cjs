/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

async function loadAction(mocks, platform) {
  const root = path.resolve(__dirname, '../..')
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main/action/screenshot-ocr.ts')],
    bundle: true,
    platform: 'node',
    define: { 'process.platform': JSON.stringify(platform) },
    format: 'cjs',
    external: ['electron', '../ocr/screenshot-ocr', '../output-path'],
    write: false
  })
  const compiled = new Module(path.join(root, 'test-screenshot-action.cjs'), module)
  compiled.filename = path.join(root, 'test-screenshot-action.cjs')
  const originalRequire = compiled.require.bind(compiled)
  compiled.require = (name) => mocks[name] ?? originalRequire(name)
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports.ScreenshotOcrAction
}

const physical = { x: -2600, y: 60, width: 300, height: 150 }
const dip = { x: -1733, y: 40, width: 200, height: 100 }

async function testAction(platform, { select, fail = false, text = '原始冻结帧文字' } = {}) {
  const events = []
  const config =
    platform === 'win32'
      ? { engine: 'system', language: 'ja-JP', captureEngine: 'wgc' }
      : { engine: 'system', recognitionMode: 'accurate' }
  const screen = Object.assign(new EventEmitter(), {
    screenToDipRect: (window, region) => {
      assert.equal(window, null)
      assert.deepEqual(region, physical)
      return dip
    },
    getDisplayMatching: () => ({ workArea: { x: -1800, y: 0, width: 1800, height: 1000 } })
  })
  class ProgressWindow {
    destroyed = false
    visible = false
    webContents = {
      executeJavaScript: async (source) => events.push(['error', source])
    }
    setAlwaysOnTop() {
      return undefined
    }
    setVisibleOnAllWorkspaces() {
      return undefined
    }
    setBounds() {
      return undefined
    }
    async loadURL(url) {
      assert.equal(url, 'screenshot-progress.html')
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return this.visible
    }
    showInactive() {
      this.visible = true
      events.push('progress')
    }
    hide() {
      this.visible = false
    }
    destroy() {
      this.destroyed = true
    }
  }
  const crop = {
    bounds: platform === 'win32' ? physical : dip,
    recognize: async () => {
      events.push('ocr:retained-crop')
      if (fail) throw new Error('识别失败')
      return text
    },
    dispose: () => events.push('dispose:crop')
  }
  const runtime = {
    appConfig: { load: () => ({ ocr: config }) },
    actions: { translation: { showSelection: (text, anchor) => events.push([text, anchor]) } }
  }
  const Action = await loadAction(
    {
      electron: {
        BrowserWindow: ProgressWindow,
        clipboard: { writeText: (value) => events.push(['clipboard', value]) },
        Notification: class {
          constructor(options) {
            this.options = options
          }
          show() {
            events.push(['notification', this.options.title])
          }
        },
        screen
      },
      '../ocr/screenshot-ocr': {
        selectScreenshotRegion: async (received) => {
          assert.deepEqual(received, config)
          events.push('select')
          return select ? select(crop) : crop
        },
        cancelScreenshotRegion: () => events.push('cancel')
      },
      '../output-path': { resolveRendererUrl: (url) => url }
    },
    platform
  )
  return { action: new Action(runtime), events, screen }
}

for (const platform of ['darwin', 'win32']) {
  test(`${platform} recognizes retained crop after showing progress and positions translation`, async () => {
    const { action, events, screen } = await testAction(platform)
    await action.toggle('translation')
    assert.deepEqual(events, [
      'select',
      'progress',
      'ocr:retained-crop',
      ['原始冻结帧文字', { x: -1733, y: 148 }],
      'dispose:crop'
    ])
    assert.equal(screen.listenerCount('display-metrics-changed'), 0)
  })
}

test('a second shortcut cancels selection and releases a late crop without recognition', async () => {
  let finish
  const { action, events, screen } = await testAction('darwin', {
    select: (crop) =>
      new Promise((resolve) => {
        finish = () => resolve(crop)
      })
  })
  const pending = action.toggle('translation')
  await action.toggle('translation')
  screen.emit('display-removed')
  finish()
  await pending
  assert.deepEqual(events, ['select', 'cancel', 'dispose:crop'])
  assert.equal(screen.listenerCount('display-removed'), 0)
})

test('display changes cancel active selection and allow a new session after settlement', async () => {
  let finish
  const { action, events, screen } = await testAction('win32', {
    select: () =>
      new Promise((resolve) => {
        finish = resolve
      })
  })
  const pending = action.toggle('translation')
  screen.emit('display-metrics-changed')
  finish(null)
  await pending
  const retry = action.toggle('translation')
  finish(null)
  await retry
  assert.deepEqual(events, ['select', 'cancel', 'select'])
})

test('a selection near the bottom opens translation above it on the same display', async () => {
  const { action, events } = await testAction('darwin', {
    select: (crop) => ({ ...crop, bounds: { x: -40, y: 890, width: 35, height: 100 } })
  })
  await action.toggle('translation')
  assert.deepEqual(events.at(-2), ['原始冻结帧文字', { x: -520, y: 618 }])
})

test('OCR errors release the native image and display status feedback', async () => {
  const { action, events } = await testAction('darwin', { fail: true })
  await action.toggle('translation')
  assert.deepEqual(events.slice(0, 4), ['select', 'progress', 'ocr:retained-crop', 'dispose:crop'])
  assert.match(events.find((event) => Array.isArray(event) && event[0] === 'error')[1], /识别失败/)
  action.dispose()
})

test('disposing during OCR releases the native crop and suppresses the late translation', async () => {
  let finish
  const started = Promise.withResolvers()
  const { action, events } = await testAction('win32', {
    select: (crop) => ({
      ...crop,
      recognize: () =>
        new Promise((resolve) => {
          finish = resolve
          started.resolve()
        })
    })
  })
  const pending = action.toggle('translation')
  await started.promise
  action.dispose()
  finish('late translation')
  await pending
  assert.deepEqual(events, ['select', 'progress', 'dispose:crop'])
})

test('silent OCR copies the recognized text without opening translation', async () => {
  const { action, events } = await testAction('darwin')
  await action.toggle('clipboard')
  assert.deepEqual(events, [
    'select',
    'progress',
    'ocr:retained-crop',
    ['clipboard', '原始冻结帧文字'],
    'dispose:crop'
  ])
})

test('silent OCR does not truncate long text', async () => {
  const text = 'a'.repeat(20_000)
  const { action, events } = await testAction('win32', { text })
  await action.toggle('clipboard')
  assert.deepEqual(events.at(-2), ['clipboard', text])
})

test('silent OCR reports empty recognition and leaves the clipboard untouched', async () => {
  const { action, events } = await testAction('darwin', { text: '' })
  await action.toggle('clipboard')
  assert.equal(
    events.some((event) => Array.isArray(event) && event[0] === 'clipboard'),
    false
  )
  assert.match(
    events.find((event) => Array.isArray(event) && event[0] === 'error')[1],
    /没有识别到文字/
  )
  action.dispose()
})

test('silent OCR and screenshot translation share one selector session', async () => {
  let finish
  const { action, events } = await testAction('darwin', {
    select: (crop) =>
      new Promise((resolve) => {
        finish = () => resolve(crop)
      })
  })
  const pending = action.toggle('translation')
  await action.toggle('clipboard')
  finish()
  await pending
  assert.deepEqual(events, ['select', 'cancel', 'dispose:crop'])
})

test('silent OCR errors without a region use the silent OCR notification title', async () => {
  const { action, events } = await testAction('darwin', {
    select: () => Promise.reject(new Error('无法截屏'))
  })
  await action.toggle('clipboard')
  assert.deepEqual(events, ['select', ['notification', '静默 OCR']])
})
