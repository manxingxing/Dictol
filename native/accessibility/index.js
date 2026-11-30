const addonPath = `./prebuilds/${process.platform}-${process.arch}/accessibility.node`
// eslint-disable-next-line @typescript-eslint/no-require-imports
const addon = require(addonPath)

if (
  typeof addon.readAccessibleText !== 'function' ||
  typeof addon.readAccessibleSelection !== 'function'
) {
  throw new Error(`Accessibility addon is missing text lookup exports: ${addonPath}`)
}

module.exports = {
  readAccessibleText: addon.readAccessibleText,
  readAccessibleSelection: addon.readAccessibleSelection
}
