/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { getNativeBuildTarget } from './build-target.mjs'
import { runNpm } from './run-npm.mjs'

const root = join(import.meta.dirname, '..')
const { values } = parseArgs({ options: { target: { type: 'string' } } })
const target = getNativeBuildTarget(values.target ?? process.env.DICTOL_NATIVE_TARGET)

const verifyWindowsX64Binding = (directory) => {
  const binaryPath = join(
    directory,
    'prebuilds',
    'win32-x64',
    'dictol-mdict-node.win32-x64-msvc.node'
  )
  const binary = readFileSync(binaryPath)
  const requiredExports = ['Mdx', 'Mdd', 'MddList', 'DidxIndex', 'Ld2', 'hashFile']
  const missingExports = requiredExports.filter((name) => !binary.includes(Buffer.from(name)))

  if (missingExports.length > 0) {
    throw new Error(
      `Windows x64 native binding is stale or incompatible: missing ${missingExports.join(', ')}`
    )
  }

  const ocrExports = [
    'recognizeMacText',
    'recognizeWindowsText',
    'chineseWordRange',
    'createSelectionPanel',
    'configureElectronPanel'
  ]
  const unexpectedExports = ocrExports.filter((name) => binary.includes(Buffer.from(name)))
  if (unexpectedExports.length > 0) {
    throw new Error(
      `Windows MDict binding still contains platform exports: ${unexpectedExports.join(', ')}`
    )
  }
  const screenCaptureExports = [
    'captureScreenRegion',
    'captureDisplay',
    'captureWindow',
    'listShareableDisplays',
    'listShareableWindows',
    'captureWindowsDisplayAtPoint',
    'captureWindowsScreenRegion',
    'getWindowsDisplayBoundsAtPoint',
    'stopWindowsScreenCaptureSessions'
  ]
  const unexpectedCaptureExports = screenCaptureExports.filter((name) =>
    binary.includes(Buffer.from(name))
  )
  if (unexpectedCaptureExports.length > 0) {
    throw new Error(
      `Windows mdict binding contains screen capture exports: ${unexpectedCaptureExports.join(', ')}`
    )
  }

  const size = statSync(binaryPath).size
  console.log(`Verified Windows x64 native binding exports (${size} bytes)`)
}

runNpm(['--prefix', join(root, 'native', 'mdict'), 'run', 'build', '--', '--target', target], {
  cwd: root,
  stdio: 'inherit'
})
if (target === 'x86_64-pc-windows-msvc') verifyWindowsX64Binding(join(root, 'native', 'mdict'))

const projects = ['accessibility', 'ocr']
if (target.endsWith('-apple-darwin')) projects.push('macos')
for (const project of projects) {
  execFileSync(process.execPath, [join(root, 'native', project, 'build.mjs'), '--target', target], {
    cwd: root,
    stdio: 'inherit'
  })
}
