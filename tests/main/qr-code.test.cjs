/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')
const { test } = require('node:test')
const esbuild = require('esbuild')

async function loadQrModule() {
  const root = path.resolve(__dirname, '../..')
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/renderer/src/lib/qr-code.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false
  })
  const compiled = new Module(path.join(root, 'test-qr-code.cjs'), module)
  compiled.filename = path.join(root, 'test-qr-code.cjs')
  compiled.paths = module.paths
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports
}

// Evaluate polynomial over GF(256) with primitive poly 0x11d to verify RS syndrome == 0
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function evalPoly(codeword, x) {
  let acc = 0
  for (const coeff of codeword) {
    acc = gfMul(acc, x) ^ coeff
  }
  return acc
}

test('Reed-Solomon remainder produces valid zero-syndrome codewords', async () => {
  const { computeReedSolomonRemainder } = await loadQrModule()
  const data = new Uint8Array([
    0x40, 0xd2, 0x75, 0x47, 0x76, 0x17, 0x32, 0x06, 0x27, 0x26, 0x96, 0xc6, 0xc6, 0x96, 0x70, 0xec
  ])
  const ecCount = 10
  const ec = computeReedSolomonRemainder(data, ecCount)
  assert.equal(ec.length, ecCount)

  const codeword = new Uint8Array(data.length + ec.length)
  codeword.set(data, 0)
  codeword.set(ec, data.length)

  for (let root = 0; root < ecCount; root += 1) {
    assert.equal(evalPoly(codeword, GF_EXP[root]), 0, `syndrome at alpha^${root} must be 0`)
  }
})

test('encodeQrCode produces valid finder/timing/dark-module geometry across versions', async () => {
  const { encodeQrCode, qrMatrixToSvgPath } = await loadQrModule()

  for (const sample of [
    'http://192.168.1.23:8765',
    'http://192.168.1.23:8765/?token=K7M4-PQ2X',
    'http://192.168.100.200:18080/?token=' + 'A'.repeat(90)
  ]) {
    const matrix = encodeQrCode(sample)
    assert.equal(matrix.size, matrix.version * 4 + 17)
    assert.equal(matrix.modules.length, matrix.size)

    // Top-left finder outer border + center 3x3 dark
    assert.equal(matrix.modules[0][0], true)
    assert.equal(matrix.modules[3][3], true)
    assert.equal(matrix.modules[1][1], false)

    // Dark module fixed at (8, size - 8)
    assert.equal(matrix.modules[matrix.size - 8][8], true)

    // Timing pattern alternates
    for (let i = 8; i < matrix.size - 8; i += 1) {
      assert.equal(matrix.modules[6][i], i % 2 === 0)
      assert.equal(matrix.modules[i][6], i % 2 === 0)
    }

    const svgPath = qrMatrixToSvgPath(matrix)
    assert.ok(svgPath.length > 50)
  }
})
