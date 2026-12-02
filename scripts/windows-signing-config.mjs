/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

export function windowsSigningEnvironment(env = process.env) {
  const certificateFile = resolve(env.WIN_CSC_FILE ?? join(root, 'build', 'codesign.pfx'))
  const password = env.WIN_CSC_PASSWORD ?? env.WIN_CSC_KEY_PASSWORD
  if (!password) throw new Error('WIN_CSC_PASSWORD or WIN_CSC_KEY_PASSWORD must be set')
  if (!existsSync(certificateFile)) {
    throw new Error(`Windows signing certificate does not exist: ${certificateFile}`)
  }
  return {
    ...env,
    ELECTRON_MIRROR: env.ELECTRON_MIRROR ?? 'https://npmmirror.com/mirrors/electron/',
    WIN_CSC_FILE: certificateFile,
    WIN_CSC_LINK: certificateFile,
    WIN_CSC_KEY_PASSWORD: password
  }
}
