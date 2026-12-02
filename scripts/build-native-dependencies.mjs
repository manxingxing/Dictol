/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { join } from 'node:path'
import { getBuildTarget, parseBuildOptions } from './build-target.mjs'
import { runNpm } from './run-npm.mjs'

const values = parseBuildOptions(process.argv.slice(2), {
  platform: { type: 'string' },
  arch: { type: 'string' },
  help: { type: 'boolean', short: 'h' }
})
if (values.help) {
  console.log(
    'Usage: npm run build:native -- --platform <mac|win> --arch <x64|arm64>\n' +
      'Targets: mac x64, mac arm64, win x64'
  )
} else {
  const { platform, arch } = values
  const target = getBuildTarget(platform, arch)
  const env = { ...process.env }
  if (platform === 'mac') env.MACOSX_DEPLOYMENT_TARGET = '13.0'
  const npm = (script, args) =>
    runNpm(['run', script, '--', ...args], {
      cwd: join(import.meta.dirname, '..'),
      env,
      stdio: 'inherit'
    })
  npm('native:build', ['--target', target])
  if (platform === 'mac') npm('system-translation:build', ['--arch', arch])
  npm('adblock:build', ['--target', target])
  console.log(`Native dependencies are ready for ${platform} ${arch}.`)
}
