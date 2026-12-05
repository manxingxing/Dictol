/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// Run with: node_modules/.bin/electron tests/native/macos/panel.cjs
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const { transformSync } = require('esbuild')
const { app, BrowserWindow } = require('electron')
const panel = require('@dictol/macos-native')
// Keep the test alive between destroying one window and creating the next.
app.on('window-all-closed', () => {})
const tick = () => new Promise((resolve) => setTimeout(resolve, 100))

function loadPanelWrapper() {
  const source = path.resolve(__dirname, '../../../src/main/native-selection-panel.ts')
  const { code } = transformSync(readFileSync(source, 'utf8'), { loader: 'ts', format: 'cjs' })
  const compiled = new Module(source, module)
  compiled.paths = module.paths
  compiled._compile(code, source)
  return compiled.exports.NativeSelectionPanel
}

app.whenReady().then(async () => {
  let host
  let live = false
  try {
    assert.throws(() => panel.configureElectronPanel(Buffer.alloc(0)), /NSView handle/)
    assert.throws(() => panel.attachLiquidGlass(Buffer.alloc(0)), /NSView handle/)
    assert.throws(
      () => panel.attachLiquidGlass(Buffer.alloc(8), { cornerRadius: -1 }),
      /cornerRadius/
    )
    assert.throws(() => panel.attachLiquidGlass(Buffer.alloc(8), { tintColor: 'red' }), /tintColor/)
    assert.throws(
      () => panel.attachLiquidGlass(Buffer.alloc(8), { clipContent: 'yes' }),
      /clipContent/
    )
    assert.throws(() => panel.showSelectionPanel(1, false), /panel id/)
    assert.throws(() => panel.selectionPanelState(0), { code: 'ERR_PANEL_UNAVAILABLE' })
    const glassSupported = panel.isLiquidGlassSupported()
    assert.equal(typeof glassSupported, 'boolean')
    const electronPanel = new BrowserWindow({
      show: false,
      type: 'panel',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000'
    })
    panel.configureElectronPanel(electronPanel.getNativeWindowHandle())
    assert.equal(
      panel.attachLiquidGlass(electronPanel.getNativeWindowHandle(), {
        cornerRadius: 16,
        style: 'regular',
        interactive: false
      }),
      glassSupported
    )
    // Calling attachLiquidGlass repeatedly updates the existing view without throwing.
    assert.equal(
      panel.attachLiquidGlass(electronPanel.getNativeWindowHandle(), {
        cornerRadius: 18,
        style: 'clear',
        interactive: false,
        tintColor: '#141416ad',
        clipContent: true
      }),
      glassSupported
    )
    assert.equal(
      panel.attachLiquidGlass(electronPanel.getNativeWindowHandle(), {
        cornerRadius: 18,
        style: 'clear',
        interactive: false,
        tintColor: null,
        clipContent: false
      }),
      glassSupported
    )
    electronPanel.destroy()
    for (let iteration = 0; iteration < 2; iteration++) {
      host = new BrowserWindow({ show: false, frame: false, width: 200, height: 80 })
      assert.throws(() => panel.configureElectronPanel(host.getNativeWindowHandle()), {
        code: 'ERR_PANEL_INVALID_HOST',
        message: new RegExp(`Electron ${process.versions.electron.replaceAll('.', '\\.')}`)
      })
      const events = []
      let settingBounds = false
      let geometryEvents = 0
      let callbackError
      const setBounds = (bounds) => {
        settingBounds = true
        try {
          panel.setSelectionPanelBounds(0, bounds)
        } finally {
          settingBounds = false
        }
      }
      panel.createSelectionPanel(0, host.getNativeWindowHandle(), false, false, (error, event) => {
        if (error) callbackError = error
        if (settingBounds) callbackError = new Error('Panel callback reentered setBounds')
        events.push(event)
        if (event === 'move' || event === 'resize') {
          geometryEvents++
          // Bound the feedback in a failing implementation so the test can report it.
          if (geometryEvents > 8) {
            callbackError = new Error('Writing back unchanged bounds caused a feedback loop')
            return
          }
          setBounds(panel.getSelectionPanelBounds(0))
        }
      })
      live = true
      assert.equal(
        panel.attachSelectionPanelLiquidGlass(0, {
          cornerRadius: 14,
          style: 'regular',
          interactive: true
        }),
        glassSupported
      )
      assert.throws(
        () => panel.createSelectionPanel(0, host.getNativeWindowHandle(), false, false, () => {}),
        /already exists/
      )
      assert.throws(
        () => panel.setSelectionPanelBounds(0, { x: 0, y: 0, width: NaN, height: 80 }),
        /finite/
      )
      await tick()
      geometryEvents = 0
      setBounds({ x: 120, y: 160, width: 220, height: 90 })
      assert.deepEqual(panel.getSelectionPanelBounds(0), { x: 120, y: 160, width: 220, height: 90 })
      await tick()
      assert.ifError(callbackError)
      assert.ok(geometryEvents > 0, 'Programmatic bounds changes still emit geometry events')
      const settledGeometryEvents = geometryEvents
      await tick()
      assert.ifError(callbackError)
      assert.equal(geometryEvents, settledGeometryEvents, 'Geometry notifications must settle')
      panel.showSelectionPanel(0, false)
      panel.showSelectionPanel(0, false)
      assert.equal(panel.selectionPanelState(0) & 1, 1)
      await tick()
      panel.hideSelectionPanel(0)
      panel.hideSelectionPanel(0)
      assert.equal(panel.selectionPanelState(0) & 1, 0)
      await tick()
      assert.deepEqual(
        events.filter((event) => event === 'show' || event === 'hide'),
        ['show', 'hide']
      )
      panel.destroySelectionPanel(0)
      live = false
      host.destroy()
    }
    const NativeSelectionPanel = loadPanelWrapper()
    for (const close of ['close', 'destroy']) {
      host = new BrowserWindow({ show: false, frame: false })
      const surface = new NativeSelectionPanel(host, 'toolbar', {
        resizable: false,
        movable: false
      })
      assert.equal(
        surface.attachLiquidGlass({ cornerRadius: 14, style: 'regular', interactive: true }),
        glassSupported
      )
      surface.show()
      const closed = new Promise((resolve) => surface.once('closed', resolve))
      host[close]()
      await closed
      assert.equal(surface.isDestroyed(), true)
      assert.throws(() => panel.selectionPanelState(0), { code: 'ERR_PANEL_UNAVAILABLE' })
    }
    console.log(
      'macOS panel lifecycle passed (bounds, async events, show/hide, host-first close, recreate)'
    )
    app.exit(0)
  } catch (error) {
    console.error(error)
    if (live) panel.destroySelectionPanel(0)
    if (host && !host.isDestroyed()) host.destroy()
    app.exit(1)
  }
})
