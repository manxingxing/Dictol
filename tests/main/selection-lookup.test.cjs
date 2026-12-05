/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')

async function load(entry, options = {}) {
  const result = await esbuild.build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    write: false,
    ...options
  })
  const compiled = new Module(path.join(root, 'test-bundle.cjs'), module)
  compiled.filename = path.join(root, 'test-bundle.cjs')
  compiled.paths = module.paths
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports
}

test('selection and shortcut emit selected text without requesting context', async () => {
  const { SelectionHookService } = await load('src/main/selection-hook-service.ts')
  const service = new SelectionHookService()
  const captures = []
  service.onSelection((capture) => captures.push(capture))
  service.config.passiveMode = false
  service.handleTextSelection({ text: 'selected' })
  service.hook = { isRunning: () => true, getCurrentSelection: () => ({ text: 'shortcut' }) }
  service.handleShortcut()
  assert.deepEqual(captures, [
    { source: 'selection', selection: { text: 'selected' } },
    { source: 'shortcut', selection: { text: 'shortcut' } }
  ])
})

test('dictionary explanation retains AI lookup without a contextual selection button', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const { DictionaryExplanation } = await load(
    'src/renderer/src/selection-explanation/DictionaryExplanation.tsx',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )
  const html = renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      React.createElement(DictionaryExplanation, {
        payload: {
          mode: 'dictionary',
          requestId: 1,
          word: 'world',
          state: 'empty',
          aiEnabled: true
        }
      })
    )
  )
  assert.match(html, /aria-label="AI 解释当前词"/)
  assert.doesNotMatch(html, /aria-label="AI 语境查词"/)
})

test('dictionary context icon follows context availability and the AI setting', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const { DictionaryExplanation } = await load(
    'src/renderer/src/selection-explanation/DictionaryExplanation.tsx',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )
  for (const aiEnabled of [true, false]) {
    for (const canShowContextLookup of [true, false]) {
      const html = renderToStaticMarkup(
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          React.createElement(DictionaryExplanation, {
            payload: {
              mode: 'dictionary',
              requestId: 1,
              word: 'world',
              state: 'empty',
              aiEnabled,
              canShowContextLookup
            }
          })
        )
      )
      assert.equal(html.includes('aria-label="AI 语境查词"'), aiEnabled && canShowContextLookup)
    }
  }
})

test('context results offer dictionary return during loading, success and error', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
  const { OcrAiExplanation } = await load(
    'src/renderer/src/selection-explanation/OcrAiExplanation.tsx',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )
  for (const state of ['loading', 'content', 'error']) {
    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(OcrAiExplanation, {
          payload: {
            mode: 'ocr-ai',
            requestId: 1,
            word: 'world',
            ocrSentence: 'Hello world.',
            state,
            canReturnToDictionary: true
          }
        })
      )
    )
    assert.match(html, /aria-label="返回词典解释"/)
  }
})

test('contextual lookup shows the star once it has a word', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { OcrAiExplanation } = await load(
    'src/renderer/src/selection-explanation/OcrAiExplanation.tsx',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )
  const render = (word, state) =>
    renderToStaticMarkup(
      React.createElement(OcrAiExplanation, {
        payload: { mode: 'ocr-ai', requestId: 1, word, state, ocrSentence: 'An example.' }
      })
    )

  assert.doesNotMatch(render('', 'loading'), /aria-label="加入默认生词本"/)
  for (const state of ['loading', 'content', 'error']) {
    assert.match(render('example', state), /aria-label="加入默认生词本"/)
  }
})

test('splitSentenceWithTargetWord highlights CJK, English boundaries, phrases, and symbols', async () => {
  const { splitSentenceWithTargetWord } = await load(
    'src/renderer/src/selection-explanation/context-highlight.ts',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )

  assert.deepEqual(splitSentenceWithTargetWord('剪贴板、截图与录屏，一个工具就够了。', '够'), [
    { text: '剪贴板、截图与录屏，一个工具就', highlighted: false },
    { text: '够', highlighted: true },
    { text: '了。', highlighted: false }
  ])

  assert.deepEqual(splitSentenceWithTargetWord('This is as fast as a blast.', 'as'), [
    { text: 'This is ', highlighted: false },
    { text: 'as', highlighted: true },
    { text: ' fast ', highlighted: false },
    { text: 'as', highlighted: true },
    { text: ' a blast.', highlighted: false }
  ])

  assert.deepEqual(splitSentenceWithTargetWord('Emergent properties are emergent.', 'emergent'), [
    { text: 'Emergent', highlighted: true },
    { text: ' properties are ', highlighted: false },
    { text: 'emergent', highlighted: true },
    { text: '.', highlighted: false }
  ])

  assert.deepEqual(splitSentenceWithTargetWord('You can look up C++ terms.', 'look up'), [
    { text: 'You can ', highlighted: false },
    { text: 'look up', highlighted: true },
    { text: ' C++ terms.', highlighted: false }
  ])

  assert.deepEqual(splitSentenceWithTargetWord('Written in C++ today.', 'C++'), [
    { text: 'Written in ', highlighted: false },
    { text: 'C++', highlighted: true },
    { text: ' today.', highlighted: false }
  ])

  assert.deepEqual(splitSentenceWithTargetWord('No matching term here.', 'absent'), [
    { text: 'No matching term here.', highlighted: false }
  ])
})

test('context lookup renders separate word and sentence audio controls and loading skeletons', async () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { OcrAiExplanation } = await load(
    'src/renderer/src/selection-explanation/OcrAiExplanation.tsx',
    { tsconfig: path.join(root, 'tsconfig.web.json') }
  )

  const loadingHtml = renderToStaticMarkup(
    React.createElement(OcrAiExplanation, {
      payload: {
        mode: 'ocr-ai',
        requestId: 1,
        word: '够',
        ocrSentence: '剪贴板、截图与录屏，一个工具就够了。',
        state: 'loading'
      }
    })
  )

  assert.match(loadingHtml, /<h2\b[^>]*>原句语境<\/h2>/)
  assert.match(loadingHtml, /<blockquote class="ocr-context-quote/)
  assert.match(loadingHtml, /aria-label="朗读原句"/)
  assert.match(loadingHtml, /<span>朗读<\/span>/)
  assert.match(loadingHtml, /<mark class="ocr-context-highlight">够<\/mark>/)
  assert.match(loadingHtml, /ocr-explanation-skeleton/)
  assert.match(loadingHtml, /正在解析…/)

  const contentHtml = renderToStaticMarkup(
    React.createElement(OcrAiExplanation, {
      payload: {
        mode: 'ocr-ai',
        requestId: 1,
        word: '够',
        ocrSentence: '剪贴板、截图与录屏，一个工具就够了。',
        state: 'content',
        ocrExplanation: {
          phonetic: '/koʊ/',
          wordMeaning: '足够、满足需要',
          usage: '形容词，常与“就”搭配，表示达到所需程度即可',
          sentenceMeaning: '剪贴板、截图和录屏功能，只需一个工具就能全部满足。'
        }
      }
    })
  )

  assert.match(contentHtml, /<mark class="ocr-context-highlight">够<\/mark>/)
  assert.match(contentHtml, /aria-label="发音".*?<\/header>/s)
  assert.match(contentHtml, /<\/header>.*?aria-label="朗读原句"/s)
  assert.match(contentHtml, />用法<\/span>/)
  assert.match(contentHtml, /足够、满足需要/)
  assert.match(contentHtml, /剪贴板、截图和录屏功能，只需一个工具就能全部满足。/)
  assert.doesNotMatch(contentHtml, /ocr-explanation-skeleton/)
})
