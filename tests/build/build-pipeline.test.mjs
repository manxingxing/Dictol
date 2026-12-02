/* eslint-disable @typescript-eslint/explicit-function-return-type */

import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs, { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename } from 'node:path'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildApplication } from '../../scripts/build-application.mjs'
import { getBuildTarget, getNativeBuildTarget } from '../../scripts/build-target.mjs'
import { windowsSigningEnvironment } from '../../scripts/windows-signing-config.mjs'
import { runNpm } from '../../scripts/run-npm.mjs'

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const originalArch = Object.getOwnPropertyDescriptor(process, 'arch')
const originalArgv = process.argv
const envNames = ['npm_execpath', 'WIN_CSC_FILE', 'WIN_CSC_PASSWORD', 'WIN_CSC_KEY_PASSWORD']
let savedEnv
let calls
let failScript
let failProgram
let importIndex = 0

function host(platform, arch = 'x64') {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  Object.defineProperty(process, 'arch', { value: arch, configurable: true })
}

async function runScript(name, args) {
  const url = new URL(`../../scripts/${name}.mjs`, import.meta.url)
  process.argv = [process.execPath, fileURLToPath(url), ...args]
  url.search = `test=${importIndex++}`
  await import(url.href)
}

beforeEach(() => {
  savedEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]))
  for (const name of envNames) delete process.env[name]
  // This existing source file is only a path fixture; no certificate is read.
  process.env.npm_execpath = fileURLToPath(import.meta.url)
  host('win32')
  calls = []
  failScript = undefined
  failProgram = undefined
  mock.method(childProcess, 'execFileSync', (command, args, options) => {
    assert.equal(command, process.execPath)
    const call = {
      program: basename(args[0]),
      entry: args[0],
      args: args.slice(1),
      env: options.env,
      options
    }
    calls.push(call)
    if (call.args[1] === failScript || call.program === failProgram)
      throw new Error('simulated build failure')
  })
  syncBuiltinESMExports()
})

afterEach(() => {
  mock.restoreAll()
  syncBuiltinESMExports()
  Object.defineProperty(process, 'platform', originalPlatform)
  Object.defineProperty(process, 'arch', originalArch)
  process.argv = originalArgv
  for (const name of envNames) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
})

test('Windows native dependencies compile without signing configuration', async () => {
  await runScript('build-native-dependencies', ['--platform', 'win', '--arch', 'x64'])
  assert.deepEqual(
    calls.map((call) => call.args),
    [
      ['run', 'native:build', '--', '--target', 'x86_64-pc-windows-msvc'],
      ['run', 'adblock:build', '--', '--target', 'x86_64-pc-windows-msvc']
    ]
  )
})

for (const [arch, target] of [
  ['x64', 'x86_64-apple-darwin'],
  ['arm64', 'aarch64-apple-darwin']
]) {
  test(`macOS ${arch} native dependencies include helper and adblock`, async () => {
    host('darwin', 'arm64')
    await runScript('build-native-dependencies', ['--platform', 'mac', '--arch', arch])
    assert.deepEqual(
      calls.map((call) => call.args),
      [
        ['run', 'native:build', '--', '--target', target],
        ['run', 'system-translation:build', '--', '--arch', arch],
        ['run', 'adblock:build', '--', '--target', target]
      ]
    )
    assert.ok(calls.every((call) => call.env.MACOSX_DEPLOYMENT_TARGET === '13.0'))
  })
}

test('Windows packaging validates signing before any build', () => {
  assert.throws(() => buildApplication('win', 'x64', [], true), /WIN_CSC_PASSWORD/)
  assert.deepEqual(calls, [])
})

test('Windows full build compiles native dependencies then uses the packaging pipeline', async () => {
  process.env.WIN_CSC_FILE = fileURLToPath(import.meta.url)
  process.env.WIN_CSC_PASSWORD = 'test-only-placeholder'
  await runScript('build-win', ['--dir', '--publish', 'never'])
  assert.deepEqual(
    calls.map((call) => call.args),
    [
      ['run', 'build:native', '--', '--platform', 'win', '--arch', 'x64'],
      ['run', 'build'],
      ['--win', '--x64', '--dir', '--publish', 'never']
    ]
  )
  assert.equal(calls[2].program, 'cli.js')
  assert.equal(calls[2].env.WIN_CSC_LINK, fileURLToPath(import.meta.url))
})

for (const arch of ['x64', 'arm64']) {
  test(`macOS ${arch} full build stages helper and packages the matching architecture`, async () => {
    host('darwin', arch)
    await runScript('build-mac', [arch, '--dir'])
    assert.deepEqual(
      calls.map((call) => call.args),
      [
        ['run', 'build:native', '--', '--platform', 'mac', '--arch', arch],
        ['run', 'build'],
        ['run', 'system-translation:stage', '--', '--arch', arch],
        ['--mac', `--${arch}`, '--dir']
      ]
    )
  })
}

for (const [platform, arch, system] of [
  ['win', 'x64', 'win32'],
  ['mac', 'x64', 'darwin'],
  ['mac', 'arm64', 'darwin']
]) {
  test(`${platform} ${arch} split packaging skips native compilation and forwards --dir`, async () => {
    host(system, arch)
    process.env.WIN_CSC_FILE = fileURLToPath(import.meta.url)
    process.env.WIN_CSC_KEY_PASSWORD = 'test-only-placeholder'
    await runScript('build-electron', [
      '--platform',
      platform,
      '--arch',
      arch,
      '--dir',
      '--',
      '--publish',
      'never'
    ])
    assert.deepEqual(calls[0].args, ['run', 'build'])
    assert.ok(calls.every((call) => !call.args.includes('build:native')))
    assert.deepEqual(calls.at(-1).args, [
      `--${platform}`,
      `--${arch}`,
      '--dir',
      '--publish',
      'never'
    ])
    if (platform === 'mac') {
      assert.deepEqual(calls[1].args, ['run', 'system-translation:stage', '--', '--arch', arch])
    }
  })
}

for (const failAt of [undefined, 'build:native', 'build', 'system-translation:stage']) {
  test(`macOS cross-architecture build restores host adblock after ${failAt ?? 'success'}`, () => {
    host('darwin', 'arm64')
    failScript = failAt
    if (failAt) assert.throws(() => buildApplication('mac', 'x64', [], true), /simulated/)
    else buildApplication('mac', 'x64', [], true)
    assert.deepEqual(calls.at(-1).args, [
      'run',
      'adblock:build',
      '--',
      '--target',
      'aarch64-apple-darwin'
    ])
  })
}

test('invalid targets and cross-host builds fail before spawning commands', () => {
  assert.throws(() => getBuildTarget('win', 'arm64'), /Unsupported build target/)
  assert.throws(() => getBuildTarget('mac', 'x64'), /macOS builds must run/)
  assert.throws(() => getNativeBuildTarget('unknown'), /Unsupported native build target/)
  host('darwin')
  assert.throws(() => buildApplication('win', 'x64'), /Windows builds must run/)
  assert.throws(() => getNativeBuildTarget('x86_64-pc-windows-msvc'), /Windows builds must run/)
  assert.deepEqual(calls, [])
})

test('macOS packaging failure still restores the host addon', () => {
  host('darwin', 'arm64')
  failProgram = 'cli.js'
  assert.throws(() => buildApplication('mac', 'x64', [], true), /simulated build failure/)
  assert.deepEqual(calls.at(-1).args, [
    'run',
    'adblock:build',
    '--',
    '--target',
    'aarch64-apple-darwin'
  ])
})

test('failure to restore the host addon fails an otherwise successful build', () => {
  host('darwin', 'arm64')
  failScript = 'adblock:build'
  assert.throws(() => buildApplication('mac', 'x64', [], true), /simulated build failure/)
})

test('npm paths and arguments containing spaces are passed without a command shell', () => {
  process.env.npm_execpath = 'C:/Node Tools/npm/bin/npm-cli.js'
  mock.method(fs, 'existsSync', () => true)
  syncBuiltinESMExports()
  runNpm(['--prefix', 'C:/Project Files/Dictol/native/mdict', 'run', 'build'], {})
  assert.equal(calls[0].entry, process.env.npm_execpath)
  assert.deepEqual(calls[0].args, [
    '--prefix',
    'C:/Project Files/Dictol/native/mdict',
    'run',
    'build'
  ])
  assert.equal(calls[0].options.shell, undefined)
})

test('native target defaults follow the supported host architecture', () => {
  assert.equal(getNativeBuildTarget(), 'x86_64-pc-windows-msvc')
  host('darwin', 'arm64')
  assert.equal(getNativeBuildTarget(), 'aarch64-apple-darwin')
  host('darwin', 'x64')
  assert.equal(getNativeBuildTarget(), 'x86_64-apple-darwin')
})

test('unknown and incomplete packaging options fail before spawning commands', async () => {
  await assert.rejects(runScript('build-electron', ['--unknown']), /Unknown option/)
  await assert.rejects(runScript('build-electron', ['--platform']), /argument missing/)
  await assert.rejects(
    runScript('build-electron', ['--platform', 'win', '--arch', 'x64', '--arch', 'arm64']),
    /Duplicate option: --arch/
  )
  assert.deepEqual(calls, [])
})

test('signing aliases normalize to the same environment without reading a certificate', () => {
  for (const name of ['WIN_CSC_PASSWORD', 'WIN_CSC_KEY_PASSWORD']) {
    const env = windowsSigningEnvironment({
      WIN_CSC_FILE: fileURLToPath(import.meta.url),
      [name]: 'test-only-placeholder'
    })
    assert.equal(env.WIN_CSC_KEY_PASSWORD, 'test-only-placeholder')
    assert.equal(env.WIN_CSC_LINK, fileURLToPath(import.meta.url))
  }
  assert.throws(
    () =>
      windowsSigningEnvironment({
        WIN_CSC_PASSWORD: 'test-only-placeholder',
        WIN_CSC_FILE: 'missing-certificate.pfx'
      }),
    /certificate does not exist/
  )
})

test('the public scripts expose stages without the six obsolete aliases', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
  for (const name of [
    'native:build:win-x64',
    'adblock:build:win-x64',
    'native:sign:win-x64',
    'windows:sign-artifacts',
    'win:signing:check',
    'build:unpack'
  ])
    assert.equal(scripts[name], undefined)
  assert.equal(scripts.build, 'npm run typecheck && electron-vite build')
})
