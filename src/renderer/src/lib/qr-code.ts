/**
 * Pure TypeScript ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1–10).
 * Supports UTF-8 strings up to 213 bytes (sufficient for LAN URLs with optional auth tokens).
 */

type VersionSpec = {
  version: number
  size: number
  ecPerBlock: number
  blocks: Array<{ count: number; dataCodewords: number }>
  alignmentCenters: number[]
}

const VERSION_SPECS: readonly VersionSpec[] = [
  {
    version: 1,
    size: 21,
    ecPerBlock: 10,
    blocks: [{ count: 1, dataCodewords: 16 }],
    alignmentCenters: []
  },
  {
    version: 2,
    size: 25,
    ecPerBlock: 16,
    blocks: [{ count: 1, dataCodewords: 28 }],
    alignmentCenters: [6, 18]
  },
  {
    version: 3,
    size: 29,
    ecPerBlock: 26,
    blocks: [{ count: 1, dataCodewords: 44 }],
    alignmentCenters: [6, 22]
  },
  {
    version: 4,
    size: 33,
    ecPerBlock: 18,
    blocks: [{ count: 2, dataCodewords: 32 }],
    alignmentCenters: [6, 26]
  },
  {
    version: 5,
    size: 37,
    ecPerBlock: 24,
    blocks: [{ count: 2, dataCodewords: 43 }],
    alignmentCenters: [6, 30]
  },
  {
    version: 6,
    size: 41,
    ecPerBlock: 16,
    blocks: [{ count: 4, dataCodewords: 27 }],
    alignmentCenters: [6, 34]
  },
  {
    version: 7,
    size: 45,
    ecPerBlock: 18,
    blocks: [{ count: 4, dataCodewords: 31 }],
    alignmentCenters: [6, 22, 38]
  },
  {
    version: 8,
    size: 49,
    ecPerBlock: 22,
    blocks: [
      { count: 2, dataCodewords: 38 },
      { count: 2, dataCodewords: 39 }
    ],
    alignmentCenters: [6, 24, 42]
  },
  {
    version: 9,
    size: 53,
    ecPerBlock: 22,
    blocks: [
      { count: 3, dataCodewords: 36 },
      { count: 2, dataCodewords: 37 }
    ],
    alignmentCenters: [6, 26, 46]
  },
  {
    version: 10,
    size: 57,
    ecPerBlock: 26,
    blocks: [
      { count: 4, dataCodewords: 43 },
      { count: 1, dataCodewords: 44 }
    ],
    alignmentCenters: [6, 28, 50]
  }
]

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
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!
  }
}

export type QrMatrix = {
  size: number
  version: number
  modules: boolean[][]
}

export function encodeQrCode(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const spec = selectVersion(bytes.length)
  const dataCodewords = encodeByteData(bytes, spec)
  const fullCodewords = interleaveBlocks(dataCodewords, spec)
  const { modules, isFunction } = createBaseMatrix(spec)
  placeCodewords(modules, isFunction, fullCodewords)

  let bestMask = 0
  let bestScore = Number.POSITIVE_INFINITY
  let bestModules: boolean[][] = modules

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row) => row.slice())
    applyMask(candidate, isFunction, mask)
    drawFormatBits(candidate, mask)
    if (spec.version >= 7) drawVersionBits(candidate, spec.version)
    const score = computePenaltyScore(candidate)
    if (score < bestScore) {
      bestScore = score
      bestMask = mask
      bestModules = candidate
    }
  }

  // Ensure format bits match selected mask
  drawFormatBits(bestModules, bestMask)
  return { size: spec.size, version: spec.version, modules: bestModules }
}

export function qrMatrixToSvgPath(matrix: QrMatrix): string {
  const parts: string[] = []
  for (let y = 0; y < matrix.size; y += 1) {
    const row = matrix.modules[y]!
    for (let x = 0; x < matrix.size; x += 1) {
      if (row[x]) parts.push(`M${x} ${y}h1v1h-1z`)
    }
  }
  return parts.join('')
}

function totalDataCodewords(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, group) => sum + group.count * group.dataCodewords, 0)
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    const countBits = spec.version <= 9 ? 8 : 16
    const capacityBits = totalDataCodewords(spec) * 8
    const requiredBits = 4 + countBits + byteLength * 8
    if (requiredBits <= capacityBits) return spec
  }
  throw new Error('二维码内容过长，超出支持的最大长度')
}

function encodeByteData(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalData = totalDataCodewords(spec)
  const bits: number[] = []
  const pushBits = (value: number, count: number): void => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1)
    }
  }

  // Mode indicator: 0100 (Byte)
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (const byte of bytes) pushBits(byte, 8)

  const capacityBits = totalData * 8
  const terminator = Math.min(4, capacityBits - bits.length)
  pushBits(0, terminator)
  while (bits.length % 8 !== 0) bits.push(0)

  const result = new Uint8Array(totalData)
  let offset = 0
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i + j]!
    }
    result[offset++] = byte
  }

  const padBytes = [0xec, 0x11]
  let padIndex = 0
  while (offset < totalData) {
    result[offset++] = padBytes[padIndex % 2]!
    padIndex += 1
  }

  return result
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!
}

function reedSolomonGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]!
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor)
    }
    poly = next
  }
  return poly
}

export function computeReedSolomonRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const generator = reedSolomonGenerator(ecCount)
  const remainder = new Uint8Array(ecCount)
  for (const byte of data) {
    const factor = byte ^ remainder[0]!
    for (let i = 0; i < ecCount - 1; i += 1) {
      remainder[i] = remainder[i + 1]! ^ gfMul(generator[i + 1]!, factor)
    }
    remainder[ecCount - 1] = gfMul(generator[ecCount]!, factor)
  }
  return remainder
}

function interleaveBlocks(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0

  for (const group of spec.blocks) {
    for (let i = 0; i < group.count; i += 1) {
      const slice = data.subarray(offset, offset + group.dataCodewords)
      offset += group.dataCodewords
      dataBlocks.push(slice)
      ecBlocks.push(computeReedSolomonRemainder(slice, spec.ecPerBlock))
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((block) => block.length))
  const totalLen = data.length + ecBlocks.length * spec.ecPerBlock
  const interleaved = new Uint8Array(totalLen)
  let out = 0

  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) interleaved[out++] = block[i]!
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) {
      interleaved[out++] = block[i]!
    }
  }
  return interleaved
}

function createBaseMatrix(spec: VersionSpec): {
  modules: boolean[][]
  isFunction: boolean[][]
} {
  const { size } = spec
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  const isFunction = Array.from({ length: size }, () => Array<boolean>(size).fill(false))

  const setFunction = (x: number, y: number, dark: boolean): void => {
    if (x < 0 || x >= size || y < 0 || y >= size) return
    modules[y]![x] = dark
    isFunction[y]![x] = true
  }

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    setFunction(6, i, i % 2 === 0)
    setFunction(i, 6, i % 2 === 0)
  }

  // Finder patterns + separators
  const drawFinder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        const dark = dist !== 2 && dist !== 4
        setFunction(cx + dx, cy + dy, dark)
      }
    }
  }
  drawFinder(3, 3)
  drawFinder(size - 4, 3)
  drawFinder(3, size - 4)

  // Alignment patterns
  const centers = spec.alignmentCenters
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue
      }
      const cx = centers[i]!
      const cy = centers[j]!
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy))
          setFunction(cx + dx, cy + dy, dist !== 1)
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunction(8, i, false)
      setFunction(i, 8, false)
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunction(8, i, false)
    setFunction(i, 8, false)
  }
  setFunction(8, size - 8, true)

  // Reserve version info areas for V7+
  if (spec.version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        setFunction(size - 11 + j, i, false)
        setFunction(i, size - 11 + j, false)
      }
    }
  }

  return { modules, isFunction }
}

function placeCodewords(
  modules: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array
): void {
  const size = modules.length
  let bitIndex = 0
  const totalBits = codewords.length * 8

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let step = 0; step < size; step += 1) {
      const y = upward ? size - 1 - step : step
      for (let j = 0; j < 2; j += 1) {
        const x = right - j
        if (isFunction[y]![x]) continue
        let dark = false
        if (bitIndex < totalBits) {
          dark = ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) === 1
          bitIndex += 1
        }
        modules[y]![x] = dark
      }
    }
  }
}

function applyMask(modules: boolean[][], isFunction: boolean[][], mask: number): void {
  const size = modules.length
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (isFunction[y]![x]) continue
      let invert = false
      switch (mask) {
        case 0:
          invert = (x + y) % 2 === 0
          break
        case 1:
          invert = y % 2 === 0
          break
        case 2:
          invert = x % 3 === 0
          break
        case 3:
          invert = (x + y) % 3 === 0
          break
        case 4:
          invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0
          break
        case 5:
          invert = ((x * y) % 2) + ((x * y) % 3) === 0
          break
        case 6:
          invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
          break
        case 7:
          invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
          break
      }
      if (invert) modules[y]![x] = !modules[y]![x]
    }
  }
}

function drawFormatBits(modules: boolean[][], mask: number): void {
  const size = modules.length
  // Error correction Level M format indicator bits = 00
  const data = (0b00 << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  }
  const bits = ((data << 10) | rem) ^ 0x5412

  // First copy (around top-left finder)
  for (let i = 0; i <= 5; i += 1) modules[i]![8] = ((bits >>> i) & 1) === 1
  modules[7]![8] = ((bits >>> 6) & 1) === 1
  modules[8]![8] = ((bits >>> 7) & 1) === 1
  modules[8]![7] = ((bits >>> 8) & 1) === 1
  for (let i = 9; i < 15; i += 1) modules[8]![14 - i] = ((bits >>> i) & 1) === 1

  // Second copy (top-right and bottom-left)
  for (let i = 0; i < 8; i += 1) modules[8]![size - 1 - i] = ((bits >>> i) & 1) === 1
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i]![8] = ((bits >>> i) & 1) === 1
  modules[size - 8]![8] = true
}

function drawVersionBits(modules: boolean[][], version: number): void {
  const size = modules.length
  let rem = version
  for (let i = 0; i < 12; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  }
  const bits = (version << 12) | rem

  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1
    const a = size - 11 + (i % 3)
    const b = Math.floor(i / 3)
    modules[b]![a] = dark
    modules[a]![b] = dark
  }
}

function computePenaltyScore(modules: boolean[][]): number {
  const size = modules.length
  let score = 0

  // Rule 1: runs of 5+ same-colored modules in rows and columns
  const scoreRun = (isHorizontal: boolean): void => {
    for (let i = 0; i < size; i += 1) {
      let runColor = isHorizontal ? modules[i]![0]! : modules[0]![i]!
      let runLen = 1
      for (let j = 1; j < size; j += 1) {
        const current = isHorizontal ? modules[i]![j]! : modules[j]![i]!
        if (current === runColor) {
          runLen += 1
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5)
          runColor = current
          runLen = 1
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5)
    }
  }
  scoreRun(true)
  scoreRun(false)

  // Rule 2: 2x2 blocks of same color
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y]![x]!
      if (modules[y]![x + 1] === c && modules[y + 1]![x] === c && modules[y + 1]![x + 1] === c) {
        score += 3
      }
    }
  }

  // Rule 4: balance of dark modules
  let darkCount = 0
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y]![x]) darkCount += 1
    }
  }
  const total = size * size
  const deviation = Math.abs(Math.floor((darkCount * 100) / total) - 50)
  score += Math.floor(deviation / 5) * 10

  return score
}
