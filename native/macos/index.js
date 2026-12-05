/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const path = require('node:path')

// This package is imported by shared window-management code on Windows too.
// Resolve the macOS binary only when a panel function is actually called.
let binding
function native() {
  if (process.platform !== 'darwin') throw new Error('Native panels require macOS')
  if (!['arm64', 'x64'].includes(process.arch))
    throw new Error(`Unsupported macOS architecture: ${process.arch}`)
  return (binding ??= require(
    path.join(__dirname, 'prebuilds', `darwin-${process.arch}`, 'macos.node')
  ))
}
function parseHexTintColor(tintColor) {
  if (tintColor === undefined || tintColor === null) return [false, 0, 0, 0, 0]
  if (typeof tintColor !== 'string') {
    throw new TypeError('tintColor must be a #rrggbb or #rrggbbaa hex string')
  }
  const match = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(tintColor)
  if (!match) {
    throw new TypeError('tintColor must be a #rrggbb or #rrggbbaa hex string')
  }
  const hex = match[1]
  const r = Number.parseInt(hex.slice(0, 2), 16) / 255
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
  return [true, r, g, b, a]
}
function normalizeGlassOptions(options = {}) {
  const {
    cornerRadius = 16,
    style = 'regular',
    interactive = false,
    tintColor = null,
    clipContent = false
  } = options
  if (typeof cornerRadius !== 'number' || !Number.isFinite(cornerRadius) || cornerRadius < 0) {
    throw new TypeError('cornerRadius must be a non-negative finite number')
  }
  if (style !== 'regular' && style !== 'clear') {
    throw new TypeError("style must be 'regular' or 'clear'")
  }
  if (typeof interactive !== 'boolean') {
    throw new TypeError('interactive must be a boolean')
  }
  if (typeof clipContent !== 'boolean') {
    throw new TypeError('clipContent must be a boolean')
  }
  return [
    cornerRadius,
    style === 'clear' ? 1 : 0,
    interactive,
    clipContent,
    ...parseHexTintColor(tintColor)
  ]
}
module.exports.isLiquidGlassSupported = () =>
  process.platform === 'darwin' && native().isLiquidGlassSupported()
module.exports.attachLiquidGlass = (handle, options) =>
  native().attachLiquidGlass(handle, ...normalizeGlassOptions(options))
module.exports.attachSelectionPanelLiquidGlass = (panelId, options) =>
  native().attachSelectionPanelLiquidGlass(panelId, ...normalizeGlassOptions(options))
module.exports.configureElectronPanel = (handle) => {
  const addon = native()
  try {
    addon.configureElectronPanel(handle)
  } catch (error) {
    if (
      error instanceof Error &&
      process.versions.electron &&
      error.code?.startsWith('ERR_PANEL_')
    ) {
      error.message += ` (Electron ${process.versions.electron})`
    }
    throw error
  }
}
module.exports.createSelectionPanel = (...args) => native().createSelectionPanel(...args)
module.exports.destroySelectionPanel = (...args) => native().destroySelectionPanel(...args)
module.exports.showSelectionPanel = (...args) => native().showSelectionPanel(...args)
module.exports.hideSelectionPanel = (...args) => native().hideSelectionPanel(...args)
module.exports.showSelectionPanelDisableMenu = (...args) =>
  native().showSelectionPanelDisableMenu(...args)
module.exports.selectionPanelState = (...args) => native().selectionPanelState(...args)
module.exports.getSelectionPanelBounds = (...args) => native().getSelectionPanelBounds(...args)
module.exports.setSelectionPanelBounds = (...args) => native().setSelectionPanelBounds(...args)
