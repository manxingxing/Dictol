const addonPath = `./prebuilds/${process.platform}-${process.arch}/accessibility.node`
// eslint-disable-next-line @typescript-eslint/no-require-imports
const addon = require(addonPath)

const requiredExports = [
  'readAccessibleText',
  'readAccessibleSelection',
  'captureEditableSelection',
  'replaceEditableSelection',
  'releaseEditableSelection'
]

for (const name of requiredExports) {
  if (typeof addon[name] !== 'function') {
    throw new Error(`Accessibility addon is missing export "${name}": ${addonPath}`)
  }
}

module.exports = {
  readAccessibleText: addon.readAccessibleText,
  readAccessibleSelection: addon.readAccessibleSelection,
  captureEditableSelection: addon.captureEditableSelection,
  replaceEditableSelection: addon.replaceEditableSelection,
  releaseEditableSelection: addon.releaseEditableSelection
}
