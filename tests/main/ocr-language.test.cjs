const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')
const esbuild = require('esbuild')

async function loadScreenshotOcr(calls) {
  const root = path.resolve(__dirname, '../..')
  globalThis.__screenshotOcrLanguageCalls = calls
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main/ocr/screenshot-ocr.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: [
      {
        name: 'mock-screenshot-recognizer',
        setup(build) {
          build.onResolve({ filter: /^@dictol\/ocr-native$/ }, () => ({
            path: 'native',
            namespace: 'mock'
          }))
          build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents: `
            const recognize = async (...args) => {
              globalThis.__screenshotOcrLanguageCalls.push(args);
              return { observations: [] };
            };
            const select = async (...args) => {
              globalThis.__screenshotOcrLanguageCalls.push(['select', ...args]);
              return { bounds: { x: 0, y: 0, width: 50, height: 50 }, image: { recognize } };
            };
            export const selectWindowsScreenshotRegion = select, selectMacScreenshotRegion = select;
            export const cancelScreenshotRegion = () => undefined;
          `,
            loader: 'js'
          }))
        }
      }
    ]
  })
  const compiled = new Module(path.join(root, 'test-screenshot-language.cjs'), module)
  compiled.filename = path.join(root, 'test-screenshot-language.cjs')
  compiled.paths = module.paths
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports.selectScreenshotRegion
}

for (const platform of ['win32', 'darwin']) {
  test(platform + ' screenshot OCR forwards the platform-specific settings', async () => {
    const calls = []
    const select = await loadScreenshotOcr(calls)
    const recognize = async (config) => (await select(config)).recognize()
    try {
      if (platform === 'win32') {
        for (const language of ['system', 'zh-CN', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE']) {
          await recognize({ engine: 'system', language, captureEngine: 'wgc' })
          assert.deepEqual(calls.slice(-2), [
            ['select', 'wgc'],
            [null, language === 'system' ? undefined : language]
          ])
        }
      } else {
        const accurate = [
          null,
          ['en-US', 'zh-Hans', 'zh-Hant', 'ja-JP', 'fr-FR', 'ko-KR', 'de-DE'],
          'accurate'
        ]
        await recognize({ engine: 'system', recognitionMode: 'fast' })
        await recognize({ engine: 'system', recognitionMode: 'accurate' })
        assert.deepEqual(calls, [
          ['select'],
          [null, ['en-US', 'fr-FR', 'de-DE'], 'fast'],
          ['select'],
          accurate
        ])
      }
    } finally {
      delete globalThis.__screenshotOcrLanguageCalls
    }
  })
}
