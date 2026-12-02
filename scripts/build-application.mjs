/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getBuildTarget } from './build-target.mjs'
import { runNpm } from './run-npm.mjs'
import { windowsSigningEnvironment } from './windows-signing-config.mjs'

const root = join(import.meta.dirname, '..')

export function buildApplication(platform, arch, builderArgs = [], buildNative = false) {
  getBuildTarget(platform, arch)
  const env = platform === 'win' ? windowsSigningEnvironment() : { ...process.env }
  env.ELECTRON_MIRROR ??= 'https://npmmirror.com/mirrors/electron/'
  const npm = (args) => runNpm(args, { cwd: root, env, stdio: 'inherit' })
  const builder = join(root, 'node_modules', 'electron-builder', 'cli.js')
  if (!existsSync(builder)) throw new Error(`Missing local build command: ${builder}`)

  // A macOS cross-architecture build replaces adblock's shared workspace addon.
  // Restore it after packaging, including when compilation or packaging fails.
  const restoreHostAddon = buildNative && platform === 'mac' && arch !== process.arch
  let buildError
  try {
    if (buildNative) {
      npm(['run', 'build:native', '--', '--platform', platform, '--arch', arch])
    }
    npm(['run', 'build'])
    if (platform === 'mac') npm(['run', 'system-translation:stage', '--', '--arch', arch])
    execFileSync(process.execPath, [builder, `--${platform}`, `--${arch}`, ...builderArgs], {
      cwd: root,
      env,
      stdio: 'inherit'
    })
  } catch (error) {
    buildError = error
  }
  if (restoreHostAddon) {
    try {
      const hostTarget = getBuildTarget('mac', process.arch)
      npm(['run', 'adblock:build', '--', '--target', hostTarget])
    } catch (error) {
      if (!buildError) buildError = error
      else console.error('Host adblock restore also failed:', error.message)
    }
  }
  if (buildError) throw buildError
}
