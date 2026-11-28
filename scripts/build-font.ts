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

const FONT_URL =
  'https://raw.githubusercontent.com/Warren2060/ChillJinshuSong/main/%E5%AF%92%E8%9D%89%E9%94%A6%E4%B9%A6%E5%AE%8BTC_v1.0/ChillJinshuSongTCWideExtraBold.otf'
const FONT_CACHE_PATH = path.resolve('.cache/fonts/ChillJinshuSongTCWideExtraBold.otf')
const CATALOG_PATH = path.resolve('src/data/catalog.json')
const OUT_DIR = path.resolve('public/fonts/chill-jinshu-song')
const CHUNK_CHAR_LIMIT = 45

async function ensureSourceFont(): Promise<string> {
  try {
    const info = await stat(FONT_CACHE_PATH)
    if (info.size > 0) {
      return FONT_CACHE_PATH
    }
  } catch {
    // Download below when missing.
  }

  await mkdir(path.dirname(FONT_CACHE_PATH), { recursive: true })
  const response = await fetch(FONT_URL)
  if (!response.ok) {
    throw new Error(`Failed to download font (${response.status} ${response.statusText})`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  await writeFile(FONT_CACHE_PATH, buffer)
  return FONT_CACHE_PATH
}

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

async function main() {
  const catalogRaw = await readFile(CATALOG_PATH, 'utf8')
  const catalog = JSON.parse(catalogRaw) as CatalogData

  // Core characters: artist name, album titles, release dates (excludes album descriptions).
  const coreTexts = [
    catalog.artist.name,
    ...catalog.albums.map((album) => album.title),
    ...catalog.albums.map((album) => album.releaseDate),
  ]
  const coreCodePoints = toUniqueCodePoints(coreTexts)
  const coreSet = new Set(coreCodePoints)

  // Track-only characters: split into separate chunks so coverflow only downloads core subsets.
  const trackTexts = catalog.albums.flatMap((album) => album.tracks.map((track) => track.title))
  const trackOnlyCodePoints = toUniqueCodePoints(trackTexts, coreSet)

  const coreSubsets = splitIntoChunks(coreCodePoints, CHUNK_CHAR_LIMIT)
  const trackSubsets = splitIntoChunks(trackOnlyCodePoints, CHUNK_CHAR_LIMIT)
  const subsets = [...coreSubsets, ...trackSubsets]
  const allRequested = [...coreCodePoints, ...trackOnlyCodePoints]

  const fontPath = await ensureSourceFont()

  await rm(OUT_DIR, { force: true, recursive: true })
  await mkdir(OUT_DIR, { recursive: true })

  await fontSplit({
    autoSubset: false,
    css: {
      commentBase: true,
      commentNameTable: true,
      commentUnicodes: false,
      compress: true,
      fileName: 'result.css',
      fontDisplay: 'swap',
      fontFamily: 'ChillJinshuSong',
      fontStyle: 'normal',
      fontWeight: '800',
      localFamily: [],
    },
    fontFeature: false,
    input: fontPath,
    languageAreas: false,
    outDir: OUT_DIR,
    reporter: true,
    silent: true,
    subsetRemainChars: false,
    subsets,
    testHtml: false,
  })

  const reporterPath = path.join(OUT_DIR, 'reporter.bin')
  const report = decodeReporter(await readFile(reporterPath))

  await Promise.all([
    rm(reporterPath, { force: true }),
    rm(path.join(OUT_DIR, 'index.proto'), { force: true }),
  ])

  const included = new Set(report.subsetDetail.flatMap((detail) => detail.chars))
  const missing = allRequested.flatMap((cp) => (included.has(cp) ? [] : [String.fromCodePoint(cp)]))

  const bundle = report.bundleMessage
  const lines: Array<string> = [`Source font: ${path.basename(fontPath)}`]
  if (bundle) {
    lines.push(
      `Stripped: ${bundle.originSize} -> ${bundle.bundledSize} glyphs (${(bundle.originBytes / 1024 / 1024).toFixed(2)} MB -> ${formatKb(bundle.bundledBytes)})`
    )
  }
  lines.push(
    `Subsets: ${report.subsetDetail.length} total (${coreSubsets.length} core [artist/albums/dates], ${trackSubsets.length} track-only)`
  )
  for (const [index, detail] of report.subsetDetail.entries()) {
    const group = index < coreSubsets.length ? 'core ' : 'track'
    lines.push(
      `  [${group}] ${detail.fileName} — ${detail.chars.length} chars, ${formatKb(detail.bytes)}`
    )
  }

  if (missing.length > 0) {
    lines.push(`Missing ${missing.length} glyphs from source font: ${missing.join('')}`)
  } else {
    lines.push('Missing glyphs: 0')
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

await main()
