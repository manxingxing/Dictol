import { buildApplication } from './build-application.mjs'
import { parseBuildOptions } from './build-target.mjs'

// Arguments after a standalone -- are passed through to electron-builder.
const args = process.argv.slice(2)
const separator = args.indexOf('--')
const values = parseBuildOptions(separator === -1 ? args : args.slice(0, separator), {
  platform: { type: 'string' },
  arch: { type: 'string' },
  dir: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' }
})
if (values.help) {
  console.log(
    'Usage: npm run build:electron -- --platform <mac|win> --arch <x64|arm64> [--dir] [-- <electron-builder options>]\n' +
      'Targets: mac x64, mac arm64, win x64'
  )
} else {
  buildApplication(values.platform, values.arch, [
    ...(values.dir ? ['--dir'] : []),
    ...(separator === -1 ? [] : args.slice(separator + 1))
  ])
}
