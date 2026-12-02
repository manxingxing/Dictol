/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { parseArgs } from 'node:util'

const targets = {
  'win-x64': 'x86_64-pc-windows-msvc',
  'mac-x64': 'x86_64-apple-darwin',
  'mac-arm64': 'aarch64-apple-darwin'
}

export function getBuildTarget(platform, arch) {
  const rustTarget = targets[`${platform}-${arch}`]
  if (!rustTarget) throw new Error(`Unsupported build target: ${platform} ${arch}`)
  const host = platform === 'mac' ? 'darwin' : 'win32'
  if (process.platform !== host) {
    throw new Error(`${platform === 'mac' ? 'macOS' : 'Windows'} builds must run on ${host}.`)
  }
  return rustTarget
}

export function getNativeBuildTarget(requestedTarget) {
  const platform = process.platform === 'darwin' ? 'mac' : 'win'
  if (requestedTarget === undefined) return getBuildTarget(platform, process.arch)
  const entry = Object.entries(targets).find(([, target]) => target === requestedTarget)
  if (!entry) throw new Error(`Unsupported native build target: ${requestedTarget}`)
  const [targetPlatform, arch] = entry[0].split('-')
  return getBuildTarget(targetPlatform, arch)
}

export function parseBuildOptions(args, options) {
  const parsed = parseArgs({ args, options, tokens: true })
  const seen = new Set()
  for (const token of parsed.tokens) {
    if (token.kind !== 'option') continue
    if (seen.has(token.name)) throw new Error(`Duplicate option: --${token.name}`)
    seen.add(token.name)
  }
  return parsed.values
}
