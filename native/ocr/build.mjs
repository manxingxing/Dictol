/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { copyFileSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { getNativeBuildTarget } from '../../scripts/build-target.mjs'
import { runNpm } from '../../scripts/run-npm.mjs'

const packageRoot = dirname(fileURLToPath(import.meta.url))
const targetIndex = process.argv.indexOf('--target')
const requested = targetIndex === -1 ? undefined : process.argv[targetIndex + 1]
if (targetIndex !== -1 && !requested) throw new Error('Missing target after --target')
const target = getNativeBuildTarget(requested)

function buildProject(project, targetTriple) {
  const args = ['--prefix', join(packageRoot, project), 'run', 'build']
  if (targetTriple) args.push('--', '--target', targetTriple)
  runNpm(args, { stdio: 'inherit' })
}

function copyBuild(source, platform, arch) {
  const outputDirectory = join(packageRoot, 'prebuilds', `${platform}-${arch}`)
  mkdirSync(outputDirectory, { recursive: true })
  const outputPath = join(outputDirectory, 'ocr.node')
  copyFileSync(source, outputPath)
  const binary = readFileSync(outputPath)
  const exports =
    platform === 'darwin'
      ? [
          'captureScreenRegion',
          'captureDisplay',
          'captureWindow',
          'listShareableDisplays',
          'listShareableWindows',
          'hasScreenCapturePermission',
          'recognizeMacPng',
          'captureAndRecognizeMacText',
          'captureMacOcrImage',
          'selectMacScreenshotRegion',
          'cancelScreenshotRegion',
          'chineseWordRange'
        ]
      : [
          'captureScreenRegion',
          'captureDisplay',
          'captureWindow',
          'listShareableDisplays',
          'listShareableWindows',
          'getWindowsDisplayBoundsAtPoint',
          'recognizeWindowsText',
          'captureAndRecognizeWindowsText',
          'captureWindowsOcrImage',
          'selectWindowsScreenshotRegion',
          'cancelScreenshotRegion'
        ]
  const missing = exports.filter((name) => !binary.includes(Buffer.from(name)))
  if (missing.length)
    throw new Error(`Screen capture addon is missing exports: ${missing.join(', ')}`)
  if (platform === 'darwin') execFileSync('codesign', ['--force', '--sign', '-', outputPath])
  unlinkSync(source)
  console.log(`Built Screen Capture addon: ${outputPath}`)
}

if (target.endsWith('-apple-darwin')) {
  const arch = target.startsWith('aarch64-') ? 'arm64' : 'x64'
  buildProject('macos', target)
  copyBuild(join(packageRoot, 'macos', `dictol-screen-capture.darwin-${arch}.node`), 'darwin', arch)
} else {
  buildProject('windows', target)
  copyBuild(
    join(packageRoot, 'windows', 'dictol-screen-capture.win32-x64-msvc.node'),
    'win32',
    'x64'
  )
}
