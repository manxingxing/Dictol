/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { getNativeBuildTarget } from '../../scripts/build-target.mjs'
import { runNpm } from '../../scripts/run-npm.mjs'

const packageRoot = dirname(fileURLToPath(import.meta.url))
const requestedTarget = process.argv.indexOf('--target')
const requested = requestedTarget === -1 ? undefined : process.argv[requestedTarget + 1]
if (requestedTarget !== -1 && !requested) throw new Error('Missing target after --target')
const target = getNativeBuildTarget(requested)

const buildMac = (arch) => {
  execFileSync(
    process.execPath,
    [
      join(packageRoot, 'macos', 'build.mjs'),
      '--target',
      arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
    ],
    { stdio: 'inherit' }
  )
}

const buildWindows = (targetTriple) => {
  const npmArgs = [
    '--prefix',
    join(packageRoot, 'windows'),
    'run',
    'build',
    '--',
    '--target',
    targetTriple
  ]
  runNpm(npmArgs, { stdio: 'inherit' })

  const libraryPath = join(packageRoot, 'windows', 'dictol-accessibility.win32-x64-msvc.node')
  const outputDirectory = join(packageRoot, 'prebuilds', 'win32-x64')
  mkdirSync(outputDirectory, { recursive: true })
  const outputPath = join(outputDirectory, 'accessibility.node')
  copyFileSync(libraryPath, outputPath)
  const binary = readFileSync(outputPath)
  const requiredExports = [
    'readAccessibleText',
    'readAccessibleSelection',
    'captureEditableSelection',
    'replaceEditableSelection',
    'releaseEditableSelection'
  ]
  if (!requiredExports.every((name) => binary.includes(Buffer.from(name)))) {
    throw new Error(`Windows Accessibility addon is missing required exports: ${outputPath}`)
  }
  console.log(`Built Windows Accessibility addon: ${resolve(outputPath)}`)
}

if (target.endsWith('-apple-darwin')) {
  buildMac(target.startsWith('aarch64-') ? 'arm64' : 'x64')
} else {
  buildWindows(target)
}
