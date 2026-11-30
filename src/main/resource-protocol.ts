import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

import { getAppRunTime } from './app-runtime'
import { getMimeType } from './http-resource-response'

const MDD_FILE_CACHE_THRESHOLD = 20n * 1024n

export type LoadedDictionaryResource = {
  bytes: Buffer
  mimeType: string
  source: 'cache' | 'local' | 'mdd'
}

export async function loadDictionaryResource(
  dictionaryId: number,
  resourcePath: string,
  runtime = getAppRunTime()
): Promise<LoadedDictionaryResource | null> {
  const mimeType = getMimeType(resourcePath)
  // console.debug('[DictionaryResource] lookup started', {
  //   dictionaryId,
  //   resourcePath,
  //   mimeType
  // })

  const directory = await runtime.mdictResourceManager.getResourceDirectory(dictionaryId)

  // Companion files are user-provided and must override extracted MDD data.
  // readFile is intentionally used as the existence check so a hit costs one
  // filesystem read instead of an access/stat call followed by another read.
  const local = await readLocalCompanion(directory, resourcePath)
  if (local) {
    // console.debug('[DictionaryResource] local companion hit', {
    //   dictionaryId,
    //   resourcePath,
    //   byteLength: local.length
    // })
    return { bytes: local, mimeType, source: 'local' }
  }

  const location = await runtime.mdictResourceManager.findResource(dictionaryId, resourcePath)
  if (!location) {
    // console.debug('[DictionaryResource] lookup miss', {
    //   dictionaryId,
    //   resourcePath
    // })
    return null
  }

  const useFileCache = location.recordEnd - location.recordStart > MDD_FILE_CACHE_THRESHOLD
  if (useFileCache) {
    const cached = await runtime.resourceCache.read(dictionaryId, resourcePath, mimeType)
    if (cached) {
      // console.debug('[DictionaryResource] cache hit', {
      //   dictionaryId,
      //   resourcePath,
      //   byteLength: cached.length
      // })
      return { bytes: cached, mimeType, source: 'cache' }
    }
  }

  const extracted = await runtime.mdictResourceManager.readResource(dictionaryId, location)
  // console.debug('[DictionaryResource] MDD hit', {
  //   dictionaryId,
  //   resourcePath,
  //   byteLength: extracted.length
  // })

  if (useFileCache) {
    try {
      await runtime.resourceCache.write(dictionaryId, resourcePath, mimeType, extracted)
    } catch (error) {
      console.warn('Failed to cache dictionary resource', error)
    }
  }
  return { bytes: extracted, mimeType, source: 'mdd' }
}

async function readLocalCompanion(directory: string, resourcePath: string): Promise<Buffer | null> {
  const root = resolve(directory)
  const target = resolve(root, ...resourcePath.split('/'))
  if (target !== root && !target.startsWith(`${root}${sep}`)) return null

  try {
    return await readFile(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
