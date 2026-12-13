import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { decodeReporter, fontSplit } from 'cn-font-split'

interface CatalogData {
  artist: {
    name: string
  }
  albums: Array<{
    title: string
    releaseDate: string
    tracks: Array<{
      title: string
    }>
  }>
}

const BUILD_STAMP_VERSION = 2
export const CHILL_CODEPOINT_ALIASES: ReadonlyArray<readonly [number, number]> = [
  // 晩 (U+6669, Japanese Shinjitai) -> 晚 (U+665A) in ChillJinshuSongTCWideExtraBold.otf
  [0x66_69, 0x66_5a],
]
const ASSETS_FONTS_DIR = path.resolve('assets/fonts')
const CATALOG_PATH = path.resolve('src/data/catalog.json')
const PUBLIC_FONTS_DIR = path.resolve('public/fonts')
const CHUNK_CHAR_LIMIT = 45

const CHILL_SOURCE_PATH = path.join(ASSETS_FONTS_DIR, 'ChillJinshuSongTCWideExtraBold.otf')
const HONOR_REGULAR_SOURCE_PATH = path.join(ASSETS_FONTS_DIR, 'HONORSansCN-Regular.ttf')
const HONOR_MEDIUM_SOURCE_PATH = path.join(ASSETS_FONTS_DIR, 'HONORSansCN-Medium.ttf')

const CHILL_OUT_DIR = path.join(PUBLIC_FONTS_DIR, 'chill-jinshu-song')
const HONOR_REGULAR_OUT_DIR = path.join(PUBLIC_FONTS_DIR, 'honor-sans-cn-regular')
const HONOR_MEDIUM_OUT_DIR = path.join(PUBLIC_FONTS_DIR, 'honor-sans-cn-medium')

export const FONT_DIRS = {
  'chill-jinshu-song': CHILL_OUT_DIR,
  'honor-sans-cn-regular': HONOR_REGULAR_OUT_DIR,
  'honor-sans-cn-medium': HONOR_MEDIUM_OUT_DIR,
} as const

export type FontVersionMap = Record<keyof typeof FONT_DIRS, string>

const CHILL_UI_TEXTS = ['未放置唱片', '「让我查一下谷歌地图北仑怎么走」《杭州》']
const MEDIUM_UI_TEXTS = ['播放暂停继续开启体感视差光影未放置唱片回到首页 DISC Disc · 0123456789-']

function toUniqueCodePoints(texts: Array<string>, exclude?: ReadonlySet<number>): Array<number> {
  const seen = new Set<number>()
  for (const text of texts) {
    for (const char of text) {
      const cp = char.codePointAt(0)
      if (cp === undefined || exclude?.has(cp)) {
        continue
      }
      seen.add(cp)
    }
  }
  return [...seen].sort((a, b) => a - b)
}

function splitIntoChunks(codePoints: Array<number>, chunkLimit: number): Array<Array<number>> {
  const ascii = codePoints.filter((cp) => cp <= 0x7f)
  const nonAscii = codePoints.filter((cp) => cp > 0x7f)
  const subsets: Array<Array<number>> = []

  if (ascii.length > 0) {
    subsets.push(ascii)
  }

  for (let i = 0; i < nonAscii.length; i += chunkLimit) {
    subsets.push(nonAscii.slice(i, i + chunkLimit))
  }

  return subsets
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

async function computeFingerprint(fontPath: string, payload: unknown): Promise<string> {
  const info = await stat(fontPath)
  const hash = createHash('sha256')
  hash.update(
    JSON.stringify({
      mtimeMs: info.mtimeMs,
      payload,
      size: info.size,
      version: BUILD_STAMP_VERSION,
    })
  )
  return hash.digest('hex')
}

async function isCacheFresh(outDir: string, fingerprint: string): Promise<boolean> {
  try {
    const [stampRaw, cssInfo] = await Promise.all([
      readFile(path.join(outDir, '.build-stamp'), 'utf8'),
      stat(path.join(outDir, 'result.css')),
    ])
    return stampRaw.trim() === fingerprint && cssInfo.size > 0
  } catch {
    return false
  }
}

function calcSfntChecksum(buf: Uint8Array): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let sum = 0
  const len = buf.byteLength
  for (let i = 0; i < len; i += 4) {
    if (i + 4 <= len) {
      sum = (sum + view.getUint32(i, false)) >>> 0
    } else {
      let val = 0
      for (let j = 0; j < len - i; j++) {
        val |= buf[i + j]! << (24 - j * 8)
      }
      sum = (sum + (val >>> 0)) >>> 0
    }
  }
  return sum >>> 0
}

function readCmapMappings(fontBuf: Buffer, cmapOffset: number): Map<number, number> {
  const numSubtables = fontBuf.readUInt16BE(cmapOffset + 2)
  let format12Offset = -1
  let format4Offset = -1

  for (let i = 0; i < numSubtables; i++) {
    const recOff = cmapOffset + 4 + i * 8
    const rel = fontBuf.readUInt32BE(recOff + 4)
    const subOff = cmapOffset + rel
    const format = fontBuf.readUInt16BE(subOff)
    if (format === 12 && format12Offset === -1) {
      format12Offset = subOff
    }
    if (format === 4 && format4Offset === -1) {
      format4Offset = subOff
    }
  }

  const map = new Map<number, number>()
  if (format12Offset !== -1) {
    const numGroups = fontBuf.readUInt32BE(format12Offset + 12)
    for (let g = 0; g < numGroups; g++) {
      const gOff = format12Offset + 16 + g * 12
      const start = fontBuf.readUInt32BE(gOff)
      const end = fontBuf.readUInt32BE(gOff + 4)
      const startGid = fontBuf.readUInt32BE(gOff + 8)
      for (let cp = start; cp <= end; cp++) {
        map.set(cp, startGid + (cp - start))
      }
    }
    return map
  }

  if (format4Offset !== -1) {
    const segCount = fontBuf.readUInt16BE(format4Offset + 6) / 2
    const endCodesOff = format4Offset + 14
    const startCodesOff = endCodesOff + segCount * 2 + 2
    const idDeltasOff = startCodesOff + segCount * 2
    const idRangeOffsOff = idDeltasOff + segCount * 2
    for (let s = 0; s < segCount; s++) {
      const end = fontBuf.readUInt16BE(endCodesOff + s * 2)
      const start = fontBuf.readUInt16BE(startCodesOff + s * 2)
      if (start === 0xff_ff && end === 0xff_ff) {
        continue
      }
      const idDelta = fontBuf.readInt16BE(idDeltasOff + s * 2)
      const idRangeOffset = fontBuf.readUInt16BE(idRangeOffsOff + s * 2)
      for (let cp = start; cp <= end; cp++) {
        if (idRangeOffset === 0) {
          map.set(cp, (cp + idDelta) & 0xff_ff)
        } else {
          const glyphIdxOff = idRangeOffsOff + s * 2 + idRangeOffset + (cp - start) * 2
          const gid = fontBuf.readUInt16BE(glyphIdxOff)
          if (gid !== 0) {
            map.set(cp, (gid + idDelta) & 0xff_ff)
          }
        }
      }
    }
    return map
  }

  throw new Error('Unsupported cmap table: neither format 12 nor format 4 found')
}

export function patchFontCodePointAliases(
  fontBytes: Buffer,
  aliases: ReadonlyArray<readonly [number, number]>
): Buffer {
  if (aliases.length === 0) {
    return fontBytes
  }

  const numTables = fontBytes.readUInt16BE(4)
  let cmapDirOff = -1
  let cmapOffset = -1
  let headOffset = -1

  for (let i = 0; i < numTables; i++) {
    const dirOff = 12 + i * 16
    const tag = fontBytes.toString('ascii', dirOff, dirOff + 4)
    if (tag === 'cmap') {
      cmapDirOff = dirOff
      cmapOffset = fontBytes.readUInt32BE(dirOff + 8)
    } else if (tag === 'head') {
      headOffset = fontBytes.readUInt32BE(dirOff + 8)
    }
  }
  if (cmapDirOff === -1 || cmapOffset === -1 || headOffset === -1) {
    throw new Error('Invalid OpenType font: missing cmap or head table')
  }

  const cpMap = readCmapMappings(fontBytes, cmapOffset)
  let changed = false
  for (const [targetCp, sourceCp] of aliases) {
    if (!cpMap.has(targetCp) && cpMap.has(sourceCp)) {
      cpMap.set(targetCp, cpMap.get(sourceCp)!)
      changed = true
    }
  }
  if (!changed) {
    return fontBytes
  }

  const entries = [...cpMap.entries()].sort((a, b) => a[0] - b[0])
  const groups: Array<{ start: number; end: number; gid: number }> = []
  for (const [cp, gid] of entries) {
    const prev = groups.at(-1)
    if (prev && cp === prev.end + 1 && gid === prev.gid + (cp - prev.start)) {
      prev.end = cp
    } else {
      groups.push({ start: cp, end: cp, gid })
    }
  }

  // Build format 4 (BMP, splitting any run that crosses 0xFFFF)
  const bmpGroups = groups.flatMap((g) =>
    g.start < 0xff_ff ? [{ ...g, end: Math.min(g.end, 0xff_fe) }] : []
  )
  const segCount = bmpGroups.length + 1
  const segCountX2 = segCount * 2
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segCount))
  const entrySelector = Math.floor(Math.log2(searchRange / 2))
  const rangeShift = segCountX2 - searchRange
  const f4Len = 16 + segCount * 8
  const f4Buf = Buffer.alloc(f4Len)
  f4Buf.writeUInt16BE(4, 0)
  f4Buf.writeUInt16BE(f4Len, 2)
  f4Buf.writeUInt16BE(0, 4)
  f4Buf.writeUInt16BE(segCountX2, 6)
  f4Buf.writeUInt16BE(searchRange, 8)
  f4Buf.writeUInt16BE(entrySelector, 10)
  f4Buf.writeUInt16BE(rangeShift, 12)
  const endOff = 14
  const startOff = endOff + segCountX2 + 2
  const deltaOff = startOff + segCountX2
  for (let i = 0; i < bmpGroups.length; i++) {
    const g = bmpGroups[i]!
    f4Buf.writeUInt16BE(g.end, endOff + i * 2)
    f4Buf.writeUInt16BE(g.start, startOff + i * 2)
    f4Buf.writeUInt16BE((g.gid - g.start) & 0xff_ff, deltaOff + i * 2)
  }
  f4Buf.writeUInt16BE(0xff_ff, endOff + bmpGroups.length * 2)
  f4Buf.writeUInt16BE(0xff_ff, startOff + bmpGroups.length * 2)
  f4Buf.writeUInt16BE(1, deltaOff + bmpGroups.length * 2)

  // Build format 12 (Full Unicode)
  const f12Len = 16 + groups.length * 12
  const f12Buf = Buffer.alloc(f12Len)
  f12Buf.writeUInt16BE(12, 0)
  f12Buf.writeUInt16BE(0, 2)
  f12Buf.writeUInt32BE(f12Len, 4)
  f12Buf.writeUInt32BE(0, 8)
  f12Buf.writeUInt32BE(groups.length, 12)
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!
    const off = 16 + i * 12
    f12Buf.writeUInt32BE(g.start, off)
    f12Buf.writeUInt32BE(g.end, off + 4)
    f12Buf.writeUInt32BE(g.gid, off + 8)
  }

  // Assemble new cmap table: 4 encoding records -> f4 and f12
  const headerLen = 4 + 4 * 8
  const f4Offset = headerLen
  const f12Offset = headerLen + f4Len
  const cmapBuf = Buffer.alloc(headerLen + f4Len + f12Len)
  cmapBuf.writeUInt16BE(0, 0)
  cmapBuf.writeUInt16BE(4, 2)
  const records: Array<[number, number, number]> = [
    [0, 3, f4Offset],
    [0, 4, f12Offset],
    [3, 1, f4Offset],
    [3, 10, f12Offset],
  ]
  records.forEach(([platform, encoding, rel], idx) => {
    const off = 4 + idx * 8
    cmapBuf.writeUInt16BE(platform, off)
    cmapBuf.writeUInt16BE(encoding, off + 2)
    cmapBuf.writeUInt32BE(rel, off + 4)
  })
  f4Buf.copy(cmapBuf, f4Offset)
  f12Buf.copy(cmapBuf, f12Offset)

  // Append padded new cmap table to font buffer and update directory + head checksum
  const origPaddedLen = (fontBytes.length + 3) & ~3
  const newCmapPaddedLen = (cmapBuf.length + 3) & ~3
  const out = Buffer.alloc(origPaddedLen + newCmapPaddedLen)
  fontBytes.copy(out, 0)
  cmapBuf.copy(out, origPaddedLen)

  out.writeUInt32BE(calcSfntChecksum(cmapBuf), cmapDirOff + 4)
  out.writeUInt32BE(origPaddedLen, cmapDirOff + 8)
  out.writeUInt32BE(cmapBuf.length, cmapDirOff + 12)

  out.writeUInt32BE(0, headOffset + 8)
  const totalSum = calcSfntChecksum(out)
  out.writeUInt32BE((0xb1_b0_af_ba - totalSum) >>> 0, headOffset + 8)
  return out
}

async function buildSubsetFont(options: {
  aliases?: ReadonlyArray<readonly [number, number]>
  fontFamily: string
  fontPath: string
  fontWeight: string
  force: boolean
  groupCounts: Array<{ count: number; label: string }>
  outDir: string
  requestedCodePoints: Array<number>
  subsets: Array<Array<number>>
}): Promise<void> {
  const {
    aliases = [],
    fontFamily,
    fontPath,
    fontWeight,
    force,
    groupCounts,
    outDir,
    requestedCodePoints,
    subsets,
  } = options

  const fingerprint = await computeFingerprint(fontPath, {
    aliases,
    fontFamily,
    fontWeight,
    mode: 'subset',
    subsets,
  })
  if (!force && (await isCacheFresh(outDir, fingerprint))) {
    process.stdout.write(`[font] ${path.basename(fontPath)} (${fontWeight}) -> cached\n`)
    return
  }

  await rm(outDir, { force: true, recursive: true })
  await mkdir(outDir, { recursive: true })

  const fontInput =
    aliases.length > 0 ? patchFontCodePointAliases(await readFile(fontPath), aliases) : fontPath

  await fontSplit({
    autoSubset: false,
    css: {
      commentBase: true,
      commentNameTable: true,
      commentUnicodes: false,
      compress: true,
      fileName: 'result.css',
      fontDisplay: 'swap',
      fontFamily,
      fontStyle: 'normal',
      fontWeight,
      localFamily: [],
    },
    fontFeature: false,
    input: fontInput,
    languageAreas: false,
    outDir,
    reporter: true,
    silent: true,
    subsetRemainChars: false,
    subsets,
    testHtml: false,
  })

  const reporterPath = path.join(outDir, 'reporter.bin')
  const report = decodeReporter(await readFile(reporterPath))

  await Promise.all([
    rm(reporterPath, { force: true }),
    rm(path.join(outDir, 'index.proto'), { force: true }),
    writeFile(path.join(outDir, '.build-stamp'), `${fingerprint}\n`),
  ])

  const included = new Set(report.subsetDetail.flatMap((detail) => detail.chars))
  const missing = requestedCodePoints.flatMap((cp) =>
    included.has(cp) ? [] : [String.fromCodePoint(cp)]
  )

  const bundle = report.bundleMessage
  const lines: Array<string> = [`[font] ${path.basename(fontPath)} (${fontWeight}, subset)`]
  if (bundle) {
    lines.push(
      `  Stripped: ${bundle.originSize} -> ${bundle.bundledSize} glyphs (${(bundle.originBytes / 1024 / 1024).toFixed(2)} MB -> ${formatKb(bundle.bundledBytes)})`
    )
  }
  const groupSummary = groupCounts.map((g) => `${g.count} ${g.label}`).join(', ')
  lines.push(`  Subsets: ${report.subsetDetail.length} total (${groupSummary})`)
  if (missing.length > 0) {
    lines.push(`  Missing ${missing.length} glyphs: ${missing.join('')}`)
  } else {
    lines.push('  Missing glyphs: 0')
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

async function buildFullFont(options: {
  fontFamily: string
  fontPath: string
  fontWeight: string
  force: boolean
  outDir: string
}): Promise<void> {
  const { fontFamily, fontPath, fontWeight, force, outDir } = options

  const fingerprint = await computeFingerprint(fontPath, {
    fontFamily,
    fontWeight,
    mode: 'full',
  })
  if (!force && (await isCacheFresh(outDir, fingerprint))) {
    process.stdout.write(`[font] ${path.basename(fontPath)} (${fontWeight}) -> cached\n`)
    return
  }

  await rm(outDir, { force: true, recursive: true })
  await mkdir(outDir, { recursive: true })

  await fontSplit({
    autoSubset: true,
    css: {
      commentBase: true,
      commentNameTable: true,
      commentUnicodes: false,
      compress: true,
      fileName: 'result.css',
      fontDisplay: 'swap',
      fontFamily,
      fontStyle: 'normal',
      fontWeight,
      localFamily: [],
    },
    fontFeature: false,
    input: fontPath,
    outDir,
    reporter: true,
    silent: true,
    testHtml: false,
  })

  const reporterPath = path.join(outDir, 'reporter.bin')
  const report = decodeReporter(await readFile(reporterPath))

  await Promise.all([
    rm(reporterPath, { force: true }),
    rm(path.join(outDir, 'index.proto'), { force: true }),
    writeFile(path.join(outDir, '.build-stamp'), `${fingerprint}\n`),
  ])

  const bundle = report.bundleMessage
  const lines: Array<string> = [`[font] ${path.basename(fontPath)} (${fontWeight}, full split)`]
  if (bundle) {
    lines.push(
      `  Bundled: ${bundle.originSize} -> ${bundle.bundledSize} glyphs (${(bundle.originBytes / 1024 / 1024).toFixed(2)} MB -> ${(bundle.bundledBytes / 1024 / 1024).toFixed(2)} MB)`
    )
  }
  lines.push(`  Chunks: ${report.subsetDetail.length} woff2 slices`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

export async function buildFonts(options?: { force?: boolean }): Promise<void> {
  const force = options?.force ?? false
  const catalogRaw = await readFile(CATALOG_PATH, 'utf8')
  const catalog = JSON.parse(catalogRaw) as CatalogData

  // 1. ChillJinshuSong (800): core (artist/albums/dates/UI) + track-only subsets.
  const coreTexts = [
    ...CHILL_UI_TEXTS,
    catalog.artist.name,
    ...catalog.albums.map((album) => album.title),
    ...catalog.albums.map((album) => album.releaseDate),
  ]
  const coreCodePoints = toUniqueCodePoints(coreTexts)
  const coreSet = new Set(coreCodePoints)

  const trackTexts = catalog.albums.flatMap((album) => album.tracks.map((track) => track.title))
  const trackOnlyCodePoints = toUniqueCodePoints(trackTexts, coreSet)

  const coreSubsets = splitIntoChunks(coreCodePoints, CHUNK_CHAR_LIMIT)
  const trackSubsets = splitIntoChunks(trackOnlyCodePoints, CHUNK_CHAR_LIMIT)

  await buildSubsetFont({
    aliases: CHILL_CODEPOINT_ALIASES,
    fontFamily: 'ChillJinshuSong',
    fontPath: CHILL_SOURCE_PATH,
    fontWeight: '800',
    force,
    groupCounts: [
      { count: coreSubsets.length, label: 'core' },
      { count: trackSubsets.length, label: 'track-only' },
    ],
    outDir: CHILL_OUT_DIR,
    requestedCodePoints: [...coreCodePoints, ...trackOnlyCodePoints],
    subsets: [...coreSubsets, ...trackSubsets],
  })

  // 2. HONORSansCN Regular (400): full unicode-range split (supports dynamic R2 lyrics).
  await buildFullFont({
    fontFamily: 'HONORSansCN',
    fontPath: HONOR_REGULAR_SOURCE_PATH,
    fontWeight: '400',
    force,
    outDir: HONOR_REGULAR_OUT_DIR,
  })

  // 3. HONORSansCN Medium (500): static subset for UI buttons, disc headings, labels, and titles.
  const mediumUiCodePoints = toUniqueCodePoints([
    ...MEDIUM_UI_TEXTS,
    catalog.artist.name,
    ...catalog.albums.map((album) => album.releaseDate),
  ])
  const mediumUiSet = new Set(mediumUiCodePoints)
  const mediumTitleTexts = [...catalog.albums.map((album) => album.title), ...trackTexts]
  const mediumTitleCodePoints = toUniqueCodePoints(mediumTitleTexts, mediumUiSet)

  const mediumUiSubsets = splitIntoChunks(mediumUiCodePoints, CHUNK_CHAR_LIMIT)
  const mediumTitleSubsets = splitIntoChunks(mediumTitleCodePoints, CHUNK_CHAR_LIMIT)

  await buildSubsetFont({
    fontFamily: 'HONORSansCN',
    fontPath: HONOR_MEDIUM_SOURCE_PATH,
    fontWeight: '500',
    force,
    groupCounts: [
      { count: mediumUiSubsets.length, label: 'ui' },
      { count: mediumTitleSubsets.length, label: 'titles' },
    ],
    outDir: HONOR_MEDIUM_OUT_DIR,
    requestedCodePoints: [...mediumUiCodePoints, ...mediumTitleCodePoints],
    subsets: [...mediumUiSubsets, ...mediumTitleSubsets],
  })
}

export async function getFontVersions(): Promise<FontVersionMap> {
  const entries = await Promise.all(
    (Object.entries(FONT_DIRS) as Array<[keyof typeof FONT_DIRS, string]>).map(
      async ([key, outDir]) => {
        const css = await readFile(path.join(outDir, 'result.css'), 'utf8')
        // Strip leading banner comment (contains CreateTime) so identical glyph outputs yield the same hash
        const normalized = css.replace(/^\/\*[\s\S]*?\*\/\s*/, '')
        const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 12)
        return [key, hash] as const
      }
    )
  )
  return Object.fromEntries(entries) as FontVersionMap
}

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename

if (isDirectRun) {
  await buildFonts({ force: process.argv.includes('--force') })
}
