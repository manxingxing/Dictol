import { extname } from 'node:path'

export function getMimeType(resourcePath: string): string {
  switch (extname(resourcePath).toLowerCase()) {
    case '.css':
      return 'text/css; charset=utf-8'
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8'
    case '.json':
      return 'application/json; charset=utf-8'
    case '.html':
    case '.htm':
      return 'text/html; charset=utf-8'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.svg':
      return 'image/svg+xml'
    case '.ico':
      return 'image/x-icon'
    case '.mp3':
      return 'audio/mpeg'
    case '.wav':
      return 'audio/wav'
    case '.ogg':
    case '.oga':
    case '.opus':
      // .opus 实际是 Ogg 容器内的 Opus，Chromium/Safari 通过 Ogg demuxer 解码
      return 'audio/ogg'
    case '.webm':
    case '.weba':
      return 'audio/webm'
    case '.flac':
      return 'audio/flac'
    case '.aac':
      return 'audio/aac'
    case '.m4a':
    case '.m4b':
    case '.m4r':
    case '.mp4':
      return 'audio/mp4'
    case '.spx':
      // 保留仅为兼容旧词典链接，浏览器通常无法解码 Speex
      return 'audio/x-speex'
    case '.woff':
      return 'font/woff'
    case '.woff2':
      return 'font/woff2'
    case '.ttf':
      return 'font/ttf'
    case '.otf':
      return 'font/otf'
    case '.ini':
      return 'text/javascript'
    default:
      return 'application/octet-stream'
  }
}

export function stringResponse(request: Request, body: string, contentType: string): Response {
  return bytesResponse(request, Buffer.from(body), contentType, 'no-store')
}

export function bytesResponse(
  request: Request,
  bytes: Buffer,
  contentType: string,
  cacheControl: string,
  options: { corsOrigin?: string } = {}
): Response {
  const headers = new Headers({
    'accept-ranges': 'bytes',
    'cache-control': cacheControl,
    'content-type': contentType,
    'x-content-type-options': 'nosniff'
  })
  if (options.corsOrigin) {
    headers.set('access-control-allow-origin', options.corsOrigin)
  }
  const range = parseRange(request.headers.get('range'), bytes.length)

  if (range === 'invalid') {
    headers.set('content-range', `bytes */${bytes.length}`)
    return new Response(request.method === 'HEAD' ? null : 'Requested range not satisfiable', {
      status: 416,
      headers
    })
  }

  const start = range?.start ?? 0
  const end = range?.end ?? Math.max(0, bytes.length - 1)
  const body = bytes.subarray(start, end + 1)
  headers.set('content-length', String(body.length))
  if (range) headers.set('content-range', `bytes ${start}-${end}/${bytes.length}`)

  return new Response(request.method === 'HEAD' ? null : new Uint8Array(body), {
    status: range ? 206 : 200,
    headers
  })
}

export function textResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff'
    }
  })
}

export function parseRange(
  value: string | null,
  size: number
): { start: number; end: number } | 'invalid' | null {
  if (!value) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match || size <= 0 || (!match[1] && !match[2])) return 'invalid'

  if (!match[1]) {
    const suffixLength = Number(match[2])
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return 'invalid'
    return { start: Math.max(0, size - suffixLength), end: size - 1 }
  }

  const start = Number(match[1])
  const requestedEnd = match[2] ? Number(match[2]) : size - 1
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    start >= size ||
    requestedEnd < start
  ) {
    return 'invalid'
  }

  return { start, end: Math.min(requestedEnd, size - 1) }
}
