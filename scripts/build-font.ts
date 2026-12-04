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

const BUILD_STAMP_VERSION = 1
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

async function buildSubsetFont(options: {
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
    input: fontPath,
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

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename

if (isDirectRun) {
  await buildFonts({ force: process.argv.includes('--force') })
}
