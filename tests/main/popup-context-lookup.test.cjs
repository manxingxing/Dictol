/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-empty-function */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { test } = require('node:test')
const esbuild = require('esbuild')

async function load(file, mocks) {
  const filename = path.resolve(__dirname, '../../src', file)
  const output = await esbuild.transform(fs.readFileSync(filename, 'utf8'), {
    loader: 'ts',
    format: 'cjs',
    supported: { 'dynamic-import': false }
  })
  const compiled = new Module(filename, module)
  compiled.require = (id) => mocks[id] ?? {}
  compiled._compile(output.code, filename)
  return compiled.exports
}

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const selection = {
  word: 'world',
  sentence: 'Hello world.',
  context: 'Hello world. Next sentence.'
}
const nextTurn = () => new Promise(setImmediate)

async function setup() {
  const captureCalls = []
  const { SelectionExplanationAction } = await load('main/action/selection-explanation.ts', {
    '../../shared/selection-explanation': { SELECTION_EXPLANATION_MAX_WORD_LENGTH: 200 },
    '../dictionary-entry-url': { createDictionaryEntryUrl: (id, word) => `${id}/${word}` },
    '../selection-window-behavior': { hideSelectionWindow: () => {} },
    '../lib/selection-position': {
      createCursorAnchor: () => ({}),
      createWordAnchor: (bounds) => bounds
    },
    '../ocr/ocr': {
      captureTextUnderCursor: async (...args) => {
        captureCalls.push(args)
        return { selection, wordBounds: {} }
      }
    }
  })
  const requests = [],
    streams = [],
    cancellations = [],
    history = [],
    loads = []
  const config = { aiLookup: { enabled: true }, ocr: { recognitionMode: 'fast' } }
  const window = { webContents: { id: 1 }, isDestroyed: () => false, isVisible: () => true }
  const view = {
    visible: false,
    webContents: new EventEmitter(),
    hide() {
      this.visible = false
    },
    show() {
      this.visible = true
    },
    async loadURL(url) {
      this.url = url
      loads.push(url)
      this.webContents.emit('dom-ready')
    }
  }
  view.webContents.getURL = () => view.url
  const runtime = {
    appConfig: { load: () => config },
    dbService: {
      lookupDictionaryEntryGroup: async () => ({
        dictionaries: [
          { dictionaryId: '1', dictionaryName: 'First', dictionaryIconUrl: null },
          { dictionaryId: '2', dictionaryName: 'Second', dictionaryIconUrl: null }
        ]
      }),
      listReadyDictionaries: async () => [],
      recordQueryHistory: async (word) => history.push(word)
    },
    windowManager: {
      selectionExplanationWindow: window,
      selectionExplanationView: view,
      hideOcrHighlight() {},
      showOcrHighlight() {},
      setSelectionExplanationSwitcherVisible(visible) {
        this.switcher = visible
      },
      isSelectionExplanationPinned: () => true,
      resetSelectionExplanationPinned() {}
    },
    aiLookupService: {
      start(id, messages, target, onEvent) {
        streams.push({ id, messages, target, onEvent })
      },
      explainOcrContext(id, input) {
        const result = deferred()
        requests.push({ id, input, ...result })
        return result.promise
      },
      cancel: (id) => cancellations.push(id)
    }
  }
  const action = new SelectionExplanationAction(runtime)
  action.initializeExplanationWindow = () => window
  action.positionExplanation = () => {}
  action.flushExplanationPayload = () => {
    const payload = action.explanationPayload
    if (payload?.mode === 'dictionary' && payload.state === 'loading') {
      queueMicrotask(() => action.markLoadingReady(payload.requestId))
    }
  }
  const lookup = (context = selection) =>
    action.showExplanation('world', undefined, undefined, true, context)
  return {
    action,
    runtime,
    config,
    requests,
    streams,
    cancellations,
    view,
    history,
    loads,
    captureCalls,
    lookup
  }
}

test('ordinary AI uses the same dictionary return while preserving the current context', async () => {
  const { action, streams, requests, lookup, loads } = await setup()
  await lookup()
  action.showAiForCurrentWord()
  assert.equal(streams.length, 1)
  assert.equal(action.explanationPayload.mode, 'ai')
  action.returnToDictionary(action.explanationPayload.requestId)
  assert.equal(action.explanationPayload.canShowContextLookup, true)
  assert.deepEqual(loads, ['1/world'])
  streams[0].onEvent({ type: 'delta', text: 'stale' })
  assert.equal(action.explanationPayload.mode, 'dictionary')
  action.showContextLookup(action.explanationPayload.requestId)
  assert.deepEqual(requests[0].input, selection)
  requests[0].resolve({ wordMeaning: 'world' })
  await nextTurn()
})

test('context uses the selected dictionary and restores its loaded view without another lookup', async () => {
  const { action, runtime, requests, cancellations, view, history, loads, lookup } = await setup()
  await lookup()
  action.selectExplanationDictionary('2')
  await nextTurn()
  assert.equal(action.explanationPayload.canShowContextLookup, true)
  assert.equal(requests.length, 0)
  const id = action.explanationPayload.requestId
  action.showContextLookup(id)
  action.showContextLookup(id)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].input, selection)
  assert.equal(view.visible, false)
  assert.equal(runtime.windowManager.switcher, false)
  assert.equal(action.explanationPayload.canReturnToDictionary, true)
  assert.equal(action.explanationPayload.ocrContext, selection.context)
  action.returnToDictionary(action.explanationPayload.requestId)
  assert.equal(view.visible, true)
  assert.equal(action.explanationPayload.activeDictionaryId, '2')
  assert.equal(action.explanationPayload.pinned, true)
  assert.equal(runtime.windowManager.switcher, true)
  assert.deepEqual(loads, ['1/world', '2/world'])
  assert.deepEqual(history, ['world'])
  assert.deepEqual(cancellations, [requests[0].id])
  requests[0].resolve({ wordMeaning: 'stale' })
  await nextTurn()
  assert.equal(action.explanationPayload.mode, 'dictionary')
})

for (const outcome of ['success', 'error']) {
  test(`empty dictionary can enter context and return after ${outcome}`, async () => {
    const { action, runtime, requests, lookup, view } = await setup()
    runtime.dbService.lookupDictionaryEntryGroup = async () => null
    await lookup()
    assert.equal(action.explanationPayload.state, 'empty')
    action.showContextLookup(action.explanationPayload.requestId)
    if (outcome === 'success') requests[0].resolve({ wordMeaning: '世界' })
    else requests[0].reject(new Error('模型不可用'))
    await nextTurn()
    assert.equal(action.explanationPayload.state, outcome === 'success' ? 'content' : 'error')
    action.returnToDictionary(action.explanationPayload.requestId)
    assert.equal(action.explanationPayload.state, 'empty')
    assert.equal(action.explanationPayload.canShowContextLookup, true)
    assert.equal(view.visible, false)
  })
}

test('same word in a new lookup replaces context and rejects old actions and AI results', async () => {
  const { action, requests, lookup } = await setup()
  await lookup()
  action.showContextLookup(action.explanationPayload.requestId)
  const oldId = action.explanationPayload.requestId
  const other = { ...selection, sentence: 'Another world.', context: 'Another world. New context.' }
  await lookup(other)
  action.returnToDictionary(oldId)
  requests[0].resolve({ wordMeaning: 'old' })
  await nextTurn()
  assert.equal(action.explanationPayload.ocrSentence, other.sentence)
  action.showContextLookup(action.explanationPayload.requestId)
  assert.deepEqual(requests[1].input, other)
  requests[1].resolve({ wordMeaning: 'new' })
  await nextTurn()
  await action.showExplanation('world')
  assert.equal(action.explanationPayload.canShowContextLookup, false)
  assert.equal(action.explanationPayload.ocrContext, undefined)
})

test('new capture, close and disabled AI reject the previous context action', async () => {
  const { action, config, requests, lookup } = await setup()
  await lookup()
  let id = action.explanationPayload.requestId
  action.prepareForOcrCapture()
  action.showContextLookup(id)
  await lookup()
  id = action.explanationPayload.requestId
  action.hideExplanation()
  action.showContextLookup(id)
  await lookup()
  config.aiLookup.enabled = false
  action.showContextLookup(action.explanationPayload.requestId)
  assert.equal(requests.length, 0)
})

test('late selection context cannot replace a newer lookup or a changed selection', async () => {
  const { action, lookup } = await setup()
  const capture = deferred()
  const pending = action.lookupSelection('world', {}, capture.promise, () => true)
  await lookup({ ...selection, sentence: 'New world.' })
  capture.resolve(selection)
  await pending
  assert.equal(action.explanationPayload.ocrSentence, 'New world.')
  await action.lookupSelection('old', {}, Promise.resolve(selection), () => false)
  assert.equal(action.explanationPayload.word, 'world')
})

for (const enabled of [true, false]) {
  test(`hover dictionary passes includeContext=${enabled} to the existing capture path`, async () => {
    const { action, config, captureCalls } = await setup()
    config.aiLookup.enabled = enabled
    await action.lookupUnderCursor('dictionary')
    assert.equal(captureCalls[0][0], 'dictionary')
    assert.equal(captureCalls[0][3], enabled)
  })
}

test('optional hover context preserves a word when context is unavailable', async () => {
  const result = { word: 'world', bounds: {} }
  const { captureAccessibleText } = await load('main/ocr/accessibility.ts', {
    '../accessibility/platforms/macos': { readAccessibleTextAtCursor: async () => ({ result }) },
    './ocr-text': { sentenceContextAt: () => null }
  })
  assert.deepEqual((await captureAccessibleText('dictionary', true)).selection, {
    word: 'world',
    sentence: '',
    context: ''
  })
  assert.equal(await captureAccessibleText('ai'), null)
})

for (const platform of ['macos', 'windows']) {
  test(`${platform} forwards optional dictionary context through the existing native parameter`, async () => {
    const calls = []
    const { readAccessibleTextAtCursor } = await load(
      `main/accessibility/platforms/${platform}.ts`,
      {
        '@dictol/accessibility-native': {
          readAccessibleText: async (...args) => {
            calls.push(args)
            return { failure: 'no-text-at-point' }
          }
        },
        electron: {
          screen: {
            getCursorScreenPoint: () => ({ x: 10, y: 20 }),
            dipToScreenPoint: (point) => point
          }
        }
      }
    )
    await readAccessibleTextAtCursor('dictionary', true)
    await readAccessibleTextAtCursor('dictionary', false)
    assert.deepEqual(calls, [
      [10, 20, true],
      [10, 20, false]
    ])
  })
}

test('selection context validates source and the actual range, including repeated words and UTF-16', async () => {
  const { sentenceContextAt } = await load('main/ocr/ocr-text.ts', {})
  const text = '😀 world is here. Another world is there.'
  const start = text.lastIndexOf('world')
  const result = { text, start, end: start + 5, programName: 'Browser' }
  const positions = []
  const { captureSelectionContext } = await load('main/accessibility/selection-context.ts', {
    '@dictol/accessibility-native': {
      readAccessibleSelection: async (...args) => {
        positions.push(args)
        return { result }
      }
    },
    '../ocr/ocr-text': { sentenceContextAt }
  })
  const capture = { text: 'world', programName: 'Browser' }
  assert.equal((await captureSelectionContext(capture)).sentence, 'Another world is there.')
  assert.deepEqual(positions.at(-1), [])
  await captureSelectionContext({ ...capture, posLevel: 1, mousePosEnd: { x: 35, y: 40 } })
  assert.deepEqual(positions.at(-1), process.platform === 'darwin' ? [[{ x: 35, y: 40 }]] : [])
  await captureSelectionContext({
    ...capture,
    posLevel: 3,
    startTop: { x: 12, y: 20 },
    startBottom: { x: 12, y: 40 }
  })
  assert.deepEqual(positions.at(-1), process.platform === 'darwin' ? [[{ x: 12, y: 30 }]] : [])
  await captureSelectionContext({
    ...capture,
    posLevel: 3,
    startTop: { x: 12, y: 0 },
    startBottom: { x: 12, y: 60 },
    mousePosEnd: { x: 30, y: 50 },
    mousePosStart: { x: 20, y: 10 }
  })
  assert.deepEqual(
    positions.at(-1),
    process.platform === 'darwin'
      ? [
          [
            { x: 30, y: 50 },
            { x: 20, y: 10 },
            { x: 12, y: 30 }
          ]
        ]
      : []
  )
  assert.equal(await captureSelectionContext({ ...capture, programName: 'Editor' }), undefined)
  assert.equal(await captureSelectionContext({ ...capture, text: 'other' }), undefined)
  Object.assign(result, { text: 'A world \r\nOther text.', start: 1, end: 10 })
  assert.equal((await captureSelectionContext(capture)).sentence, 'A world')
  result.end = result.text.length + 1
  await assert.rejects(() => captureSelectionContext(capture), /无效的无障碍选区范围/)
  assert.match(
    sentenceContextAt('Before. First\nsecond. After.', 8, 20).sentence,
    /First\nsecond\./
  )
})
