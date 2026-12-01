/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const root = path.resolve(__dirname, '../..')
const cjsRequire = createRequire(import.meta.url)
const React = cjsRequire('react')
const { renderToStaticMarkup } = cjsRequire('react-dom/server')
const { MemoryRouter, Routes, Route } = cjsRequire('react-router-dom')
const { QueryClient, QueryClientProvider } = cjsRequire('@tanstack/react-query')

async function loadTsxModule(relativePath) {
  const result = await esbuild.build({
    entryPoints: [path.join(root, relativePath)],
    tsconfig: path.join(root, 'tsconfig.web.json'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'],
    write: false
  })
  const compiled = new Module(__filename)
  compiled.filename = __filename
  compiled.paths = Module._nodeModulePaths(__dirname)
  compiled._compile(result.outputFiles[0].text, __filename)
  return compiled.exports
}

function withPlatform(platform, fn) {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window')
  const prevWindow = globalThis.window
  globalThis.window = {
    dictol: {
      platform
    }
  }
  try {
    return fn()
  } finally {
    if (hadWindow) globalThis.window = prevWindow
    else delete globalThis.window
  }
}

test('settings navigation shows macOS permissions only on darwin', async () => {
  const { SettingsPage } = await loadTsxModule('src/renderer/src/pages/SettingsPage.tsx')

  const renderForPlatform = (platform, initialPath = '/settings/appearance') =>
    withPlatform(platform, () =>
      renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialPath] },
          React.createElement(
            Routes,
            null,
            React.createElement(
              Route,
              { path: '/settings', element: React.createElement(SettingsPage) },
              React.createElement(Route, {
                path: 'appearance',
                element: React.createElement('span')
              }),
              React.createElement(Route, {
                path: 'permissions',
                element: React.createElement('span')
              })
            )
          )
        )
      )
    )

  const darwinMarkup = renderForPlatform('darwin', '/settings/permissions')
  assert.match(darwinMarkup, /href="\/settings\/permissions"/)
  assert.match(darwinMarkup, /<h1[^>]*>macOS 权限<\/h1>/)

  const win32Markup = renderForPlatform('win32')
  assert.doesNotMatch(win32Markup, /href="\/settings\/permissions"/)
  assert.doesNotMatch(win32Markup, /macOS 权限/)
})

test('MacosPermissionsSettingsPage renders permissions on darwin and hides them on non-darwin', async () => {
  const { MacosPermissionsSettingsPage } = await loadTsxModule(
    'src/renderer/src/pages/settings/MacosPermissionsSettingsPage.tsx'
  )

  const queryClient = new QueryClient()
  queryClient.setQueryData(['word-capture', 'status'], {
    supported: true,
    limitation: null,
    trusted: true,
    registered: true,
    shortcut: 'CommandOrControl+Shift+D',
    lookupWordOnSelection: true,
    selectionDictionaryGroupId: null,
    excludedPrograms: [],
    ocrDictionaryShortcut: '',
    ocrAiShortcut: '',
    ocrDictionaryRegistered: false,
    ocrAiRegistered: false,
    screenCapturePermission: 'granted'
  })

  const darwinMarkup = withPlatform('darwin', () =>
    renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/settings/permissions'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/settings/permissions',
              element: React.createElement(MacosPermissionsSettingsPage)
            })
          )
        )
      )
    )
  )

  assert.match(darwinMarkup, /辅助功能/)
  assert.match(darwinMarkup, /输入监控/)
  assert.match(darwinMarkup, /屏幕录制/)

  const win32Markup = withPlatform('win32', () =>
    renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/settings/permissions'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/settings/permissions',
              element: React.createElement(MacosPermissionsSettingsPage)
            }),
            React.createElement(Route, {
              path: '/settings/appearance',
              element: React.createElement('span', null, 'appearance-fallback')
            })
          )
        )
      )
    )
  )

  assert.doesNotMatch(win32Markup, /辅助功能/)
  assert.doesNotMatch(win32Markup, /输入监控/)
  assert.doesNotMatch(win32Markup, /屏幕录制/)
})
