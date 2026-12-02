/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function runNpm(args, options = {}) {
  const npmCli =
    process.env.npm_execpath ??
    (process.platform === 'win32'
      ? join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : undefined)
  if (npmCli) {
    if (!existsSync(npmCli)) throw new Error(`npm CLI not found: ${npmCli}`)
    return execFileSync(process.execPath, [npmCli, ...args], options)
  }
  return execFileSync('npm', args, options)
}
