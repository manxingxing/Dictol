import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import electron from 'electron'
import { build } from 'esbuild'

test('Bing translation keeps requests on the resolved Bing session origin', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dictol-bing-web-'))
  const entry = join(directory, 'main.cjs')
  try {
    await build({
      entryPoints: [fileURLToPath(new URL('./fixtures/bing-web.cjs', import.meta.url))],
      outfile: entry,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['electron']
    })
    await promisify(execFile)(electron, [entry, `--user-data-dir=${join(directory, 'profile')}`], {
      timeout: 30_000
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
