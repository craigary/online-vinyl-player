import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Resvg } from '@resvg/resvg-js'
import satori, { type SatoriOptions } from 'satori'

import { CHILL_CODEPOINT_ALIASES, patchFontCodePointAliases } from './build-font'

interface Track {
  id: string
  trackNumber: number
  discNumber: number
  title: string
  duration: number
}

interface Album {
  slug: string
  title: string
  releaseDate: string
  cover: {
    key: string
  }
  theme: {
    dominant: string
    accent: string
    isDark: boolean
  }
  tracks: Array<Track>
}

interface Catalog {
  artist: {
    name: string
  }
  albums: Array<Album>
}

interface ManifestEntry {
  hash: string
  uploadedHash?: string
}

type Manifest = Record<string, ManifestEntry>

interface OgJob {
  kind: 'album' | 'track'
  r2Key: string
  localPath: string
  album: Album
  track?: Track
  eyebrow: string
  title: string
  subtitle: string
  hash: string
}

const TEMPLATE_VERSION = 4
const OG_WIDTH = 1200
const OG_HEIGHT = 630

const CATALOG_PATH = path.resolve('src/data/catalog.json')
const ASSETS_DIR = path.resolve('assets')
const FONTS_DIR = path.join(ASSETS_DIR, 'fonts')
const CACHE_ROOT = path.resolve('.cache')
const OG_OUT_DIR = path.join(CACHE_ROOT, 'og')
const COVERS_CACHE_DIR = path.join(CACHE_ROOT, 'og-covers')
const MANIFEST_PATH = path.join(OG_OUT_DIR, '.manifest.json')

const RENDER_CONCURRENCY = 4
const UPLOAD_CONCURRENCY = 6

function log(message: string): void {
  process.stdout.write(`${message}\n`)
}

function parseArgs(argv: Array<string>) {
  let albumSlug: string | null = null
  let trackId: string | null = null
  let upload = false
  let force = false
  let prune = false
  let onlyAlbums = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--upload') {
      upload = true
    } else if (arg === '--force') {
      force = true
    } else if (arg === '--prune') {
      prune = true
    } else if (arg === '--only-albums') {
      onlyAlbums = true
    } else if (arg === '--album' && argv[i + 1]) {
      albumSlug = argv[++i]
    } else if (arg === '--track' && argv[i + 1]) {
      trackId = argv[++i]
    } else if (arg === '--help' || arg === '-h') {
      log(`Usage: vp run generate:og -- [options]

Options:
  --album <slug>   Only process one album (and its tracks)
  --track <id>     Only process one track
  --only-albums    Only process album OG images (skip tracks)
  --upload         Upload generated PNGs to Cloudflare R2
  --prune          Delete stale R2 objects no longer in catalog.json (full run + --upload)
  --force          Ignore cache manifest and regenerate/re-upload everything
`)
      process.exit(0)
    }
  }

  return { albumSlug, trackId, upload, force, prune, onlyAlbums }
}

async function loadEnvFile(filePath: string): Promise<void> {
  try {
    const raw = await readFile(filePath, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) {
        continue
      }
      const eqIndex = trimmed.indexOf('=')
      if (eqIndex <= 0) {
        continue
      }
      const key = trimmed.slice(0, eqIndex).trim()
      let value = trimmed.slice(eqIndex + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      if (process.env[key] === undefined) {
        process.env[key] = value
      }
    }
  } catch {
    // Optional env file
  }
}

function encodeR2Key(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function formatTrackDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatAlbumDuration(totalSeconds: number): string {
  const totalMinutes = Math.max(1, Math.round(totalSeconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) {
    return `${minutes} 分钟`
  }
  if (minutes === 0) {
    return `${hours} 小时`
  }
  return `${hours} 小时 ${minutes} 分钟`
}

function estimateVisualLength(text: string): number {
  let len = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    len += cp <= 0x7f ? 0.56 : 1
  }
  return len
}

function resolveTitleFontSize(title: string): number {
  const len = estimateVisualLength(title)
  if (len <= 3.5) {
    return 88
  }
  if (len <= 7) {
    return 66
  }
  if (len <= 11) {
    return 56
  }
  if (len <= 16) {
    return 46
  }
  return 38
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath)
    return info.size > 0
  } catch {
    return false
  }
}

async function readManifest(): Promise<Manifest> {
  try {
    const raw = await readFile(MANIFEST_PATH, 'utf8')
    return JSON.parse(raw) as Manifest
  } catch {
    return {}
  }
}

async function writeManifest(manifest: Manifest): Promise<void> {
  await mkdir(OG_OUT_DIR, { recursive: true })
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

function toSvgDataUri(svgContent: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svgContent, 'utf8').toString('base64')}`
}

function detectImageMime(buffer: Buffer, fallbackExt: string): string {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png'
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  return fallbackExt === '.png'
    ? 'image/png'
    : fallbackExt === '.webp'
      ? 'image/webp'
      : 'image/jpeg'
}

async function fetchCoverDataUri(mediaBaseUrl: string, coverKey: string): Promise<string> {
  const keyHash = createHash('sha256').update(coverKey).digest('hex').slice(0, 16)
  const ext = path.extname(coverKey).toLowerCase() || '.jpg'
  const cachedPath = path.join(COVERS_CACHE_DIR, `${keyHash}${ext}`)

  let buffer: Buffer
  if (await fileExists(cachedPath)) {
    buffer = await readFile(cachedPath)
  } else {
    const url = `${mediaBaseUrl}/${encodeR2Key(coverKey)}`
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`Failed to fetch cover ${url}: ${response.status} ${response.statusText}`)
    }
    buffer = Buffer.from(await response.arrayBuffer())
    await mkdir(COVERS_CACHE_DIR, { recursive: true })
    await writeFile(cachedPath, buffer)
  }

  const mime = detectImageMime(buffer, ext)
  return `data:${mime};base64,${buffer.toString('base64')}`
}

function buildOgElement(params: {
  album: Album
  eyebrow: string
  title: string
  subtitle: string
  coverDataUri: string
  siteName: string
  lizhiIconDataUri: string
  brandLogoDataUri: string
}) {
  const {
    album,
    eyebrow,
    title,
    subtitle,
    coverDataUri,
    siteName,
    lizhiIconDataUri,
    brandLogoDataUri,
  } = params

  const isDark = album.theme.isDark
  const inkPrimary = isDark ? '#ffffff' : '#141518'
  const inkEyebrow = isDark ? 'rgba(255, 255, 255, 0.68)' : 'rgba(20, 21, 24, 0.56)'
  const inkSubtitle = isDark ? 'rgba(255, 255, 255, 0.74)' : 'rgba(20, 21, 24, 0.64)'
  const inkBrand = isDark ? 'rgba(255, 255, 255, 0.78)' : 'rgba(20, 21, 24, 0.72)'
  const coverShadow = isDark
    ? '0 28px 60px rgba(0, 0, 0, 0.38), 0 8px 20px rgba(0, 0, 0, 0.22)'
    : '0 24px 52px rgba(0, 0, 0, 0.16), 0 6px 16px rgba(0, 0, 0, 0.09)'
  const coverBorder = isDark
    ? '1px solid rgba(255, 255, 255, 0.12)'
    : '1px solid rgba(0, 0, 0, 0.08)'
  const badgeBorder = isDark
    ? '1px solid rgba(255, 255, 255, 0.22)'
    : '1px solid rgba(0, 0, 0, 0.08)'
  const bgGradient = isDark
    ? 'radial-gradient(circle at 22% 30%, rgba(255, 255, 255, 0.08) 0%, rgba(0, 0, 0, 0.04) 55%, rgba(0, 0, 0, 0.22) 100%)'
    : 'radial-gradient(circle at 22% 30%, rgba(255, 255, 255, 0.22) 0%, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.06) 100%)'

  const titleFontSize = resolveTitleFontSize(title)

  return {
    type: 'div',
    props: {
      style: {
        position: 'relative',
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: 'flex',
        backgroundColor: album.theme.dominant,
        backgroundImage: bgGradient,
        fontFamily: 'HonorSans',
        color: inkPrimary,
        overflow: 'hidden',
      },
      children: [
        // Main content row (explicit inner box so padding never expands the 1200x630 canvas)
        {
          type: 'div',
          props: {
            style: {
              position: 'absolute',
              left: 80,
              top: 80,
              width: OG_WIDTH - 160,
              height: OG_HEIGHT - 160,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 76,
            },
            children: [
              // Left square album cover
              {
                type: 'div',
                props: {
                  style: {
                    width: 470,
                    height: 470,
                    flexShrink: 0,
                    display: 'flex',
                    borderRadius: 10,
                    overflow: 'hidden',
                    boxShadow: coverShadow,
                    border: coverBorder,
                  },
                  children: {
                    type: 'img',
                    props: {
                      src: coverDataUri,
                      width: 470,
                      height: 470,
                      style: {
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                      },
                    },
                  },
                },
              },
              // Right minimalist 3-row info block
              {
                type: 'div',
                props: {
                  style: {
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontSize: 22,
                          fontWeight: 500,
                          letterSpacing: '0.06em',
                          color: inkEyebrow,
                          marginBottom: 18,
                        },
                        children: eyebrow,
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontFamily: 'ChillJinshuSong',
                          fontSize: titleFontSize,
                          fontWeight: 800,
                          lineHeight: 1.22,
                          color: inkPrimary,
                          wordBreak: 'break-word',
                          textWrap: 'balance',
                        },
                        children: title,
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontSize: 24,
                          fontWeight: 400,
                          letterSpacing: '0.02em',
                          color: inkSubtitle,
                          marginTop: 22,
                        },
                        children: subtitle,
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        // Top-right creator brand logo (right-aligned with bottom-right)
        {
          type: 'div',
          props: {
            style: {
              position: 'absolute',
              right: 52,
              top: 44,
              display: 'flex',
              alignItems: 'center',
              opacity: isDark ? 0.45 : 0.38,
            },
            children: {
              type: 'img',
              props: {
                src: brandLogoDataUri,
                width: 32,
                height: 28,
                style: {
                  width: 32,
                  height: 28,
                },
              },
            },
          },
        },
        // Bottom-right red-background rounded SVG icon + monochrome site name
        {
          type: 'div',
          props: {
            style: {
              position: 'absolute',
              right: 52,
              bottom: 42,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    width: 26,
                    height: 26,
                    borderRadius: 6,
                    overflow: 'hidden',
                    display: 'flex',
                    border: badgeBorder,
                  },
                  children: {
                    type: 'img',
                    props: {
                      src: lizhiIconDataUri,
                      width: 26,
                      height: 26,
                      style: {
                        width: '100%',
                        height: '100%',
                      },
                    },
                  },
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    fontSize: 17,
                    fontWeight: 500,
                    letterSpacing: '0.06em',
                    color: inkBrand,
                  },
                  children: siteName,
                },
              },
            ],
          },
        },
      ],
    },
  }
}

async function runPool<T>(
  items: Array<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = cursor++
      if (current >= items.length) {
        break
      }
      await worker(items[current], current)
    }
  })
  await Promise.all(workers)
}

async function uploadToR2(params: {
  accountId: string
  bucket: string
  email: string
  globalApiKey: string
  r2Key: string
  body: Buffer
}): Promise<void> {
  const { accountId, bucket, email, globalApiKey, r2Key, body } = params
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects/${encodeR2Key(r2Key)}`
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'X-Auth-Email': email,
      'X-Auth-Key': globalApiKey,
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
    body: new Uint8Array(body),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`R2 upload failed for ${r2Key} (${response.status}): ${text}`)
  }
}

async function deleteFromR2(params: {
  accountId: string
  bucket: string
  email: string
  globalApiKey: string
  r2Key: string
}): Promise<void> {
  const { accountId, bucket, email, globalApiKey, r2Key } = params
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects/${encodeR2Key(r2Key)}`
  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      'X-Auth-Email': email,
      'X-Auth-Key': globalApiKey,
    },
  })
  if (!response.ok && response.status !== 404) {
    const text = await response.text().catch(() => '')
    throw new Error(`R2 delete failed for ${r2Key} (${response.status}): ${text}`)
  }
}

async function main() {
  await loadEnvFile(path.resolve('.env.local'))
  await loadEnvFile(path.resolve('.env'))

  const args = parseArgs(process.argv.slice(2))
  const mediaBaseUrl = (process.env.VITE_MEDIA_BASE_URL ?? '').replace(/\/+$/, '')
  if (!mediaBaseUrl) {
    throw new Error('Missing VITE_MEDIA_BASE_URL (check .env.local)')
  }

  const r2Config = args.upload
    ? {
        accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
        bucket: process.env.CLOUDFLARE_R2_BUCKET ?? '',
        email: process.env.CLOUDFLARE_EMAIL ?? '',
        globalApiKey: process.env.CLOUDFLARE_GLOBAL_API_KEY ?? '',
      }
    : null

  if (
    r2Config &&
    (!r2Config.accountId || !r2Config.bucket || !r2Config.email || !r2Config.globalApiKey)
  ) {
    throw new Error(
      'Missing R2 credentials in .env.local. Required: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_BUCKET, CLOUDFLARE_EMAIL, CLOUDFLARE_GLOBAL_API_KEY'
    )
  }

  const [catalogRaw, chillFontRaw, honorRegular, honorMedium, lizhiIconSvg, brandLogoSvg] =
    await Promise.all([
      readFile(CATALOG_PATH, 'utf8'),
      readFile(path.join(FONTS_DIR, 'ChillJinshuSongTCWideExtraBold.otf')),
      readFile(path.join(FONTS_DIR, 'HONORSansCN-Regular.ttf')),
      readFile(path.join(FONTS_DIR, 'HONORSansCN-Medium.ttf')),
      readFile(path.join(ASSETS_DIR, 'lizhi-icon.svg'), 'utf8'),
      readFile(path.join(ASSETS_DIR, 'og-brand-logo.svg'), 'utf8'),
    ])
  const chillFont = patchFontCodePointAliases(chillFontRaw, CHILL_CODEPOINT_ALIASES)

  const catalog = JSON.parse(catalogRaw) as Catalog
  const siteName = `${catalog.artist.name} FM`
  const assetHash = createHash('sha256')
    .update(String(TEMPLATE_VERSION))
    .update(lizhiIconSvg)
    .update(brandLogoSvg)
    .digest('hex')
    .slice(0, 16)

  const lizhiIconDataUri = toSvgDataUri(lizhiIconSvg)
  const brandLogoDarkDataUri = toSvgDataUri(brandLogoSvg.replaceAll('currentColor', '#ffffff'))
  const brandLogoLightDataUri = toSvgDataUri(brandLogoSvg.replaceAll('currentColor', '#141518'))

  const fonts: SatoriOptions['fonts'] = [
    { name: 'ChillJinshuSong', data: chillFont, weight: 800, style: 'normal' },
    { name: 'HonorSans', data: honorRegular, weight: 400, style: 'normal' },
    { name: 'HonorSans', data: honorMedium, weight: 500, style: 'normal' },
  ]

  const allJobs: Array<OgJob> = []
  const expectedKeys = new Set<string>()

  for (const album of catalog.albums) {
    const releaseYear = album.releaseDate.slice(0, 4)
    const totalDuration = album.tracks.reduce((sum, t) => sum + t.duration, 0)
    const albumR2Key = `og/album/${album.slug}.png`
    expectedKeys.add(albumR2Key)

    const albumEyebrow = releaseYear
    const albumSubtitle = `${album.tracks.length} 首 · ${formatAlbumDuration(totalDuration)}`
    const albumHash = createHash('sha256')
      .update(
        JSON.stringify({
          assetHash,
          kind: 'album',
          slug: album.slug,
          title: album.title,
          eyebrow: albumEyebrow,
          subtitle: albumSubtitle,
          coverKey: album.cover.key,
          theme: album.theme,
          siteName,
        })
      )
      .digest('hex')
      .slice(0, 20)

    const matchesAlbumFilter = !args.albumSlug || args.albumSlug === album.slug
    if (matchesAlbumFilter && !args.trackId) {
      allJobs.push({
        kind: 'album',
        r2Key: albumR2Key,
        localPath: path.join(OG_OUT_DIR, albumR2Key),
        album,
        eyebrow: albumEyebrow,
        title: album.title,
        subtitle: albumSubtitle,
        hash: albumHash,
      })
    }

    for (const track of album.tracks) {
      const trackR2Key = `og/track/${track.id}.png`
      expectedKeys.add(trackR2Key)

      if (args.onlyAlbums || !matchesAlbumFilter) {
        continue
      }
      if (args.trackId && args.trackId !== track.id) {
        continue
      }

      const trackEyebrow = `${String(track.trackNumber).padStart(2, '0')} · ${formatTrackDuration(track.duration)}`
      const trackSubtitle = `${album.title} · ${releaseYear}`
      const trackHash = createHash('sha256')
        .update(
          JSON.stringify({
            assetHash,
            kind: 'track',
            id: track.id,
            title: track.title,
            eyebrow: trackEyebrow,
            subtitle: trackSubtitle,
            coverKey: album.cover.key,
            theme: album.theme,
            siteName,
          })
        )
        .digest('hex')
        .slice(0, 20)

      allJobs.push({
        kind: 'track',
        r2Key: trackR2Key,
        localPath: path.join(OG_OUT_DIR, trackR2Key),
        album,
        track,
        eyebrow: trackEyebrow,
        title: track.title,
        subtitle: trackSubtitle,
        hash: trackHash,
      })
    }
  }

  if (allJobs.length === 0) {
    log('[og] No matching albums or tracks found.')
    return
  }

  const manifest = await readManifest()
  const coverCache = new Map<string, Promise<string>>()
  const getCover = (coverKey: string) => {
    let promise = coverCache.get(coverKey)
    if (!promise) {
      promise = fetchCoverDataUri(mediaBaseUrl, coverKey)
      coverCache.set(coverKey, promise)
    }
    return promise
  }

  let renderedCount = 0
  let skippedRenderCount = 0
  let processedRenderCount = 0
  const renderLogStep = allJobs.length <= 30 ? 1 : 10
  const toUpload: Array<OgJob> = []

  const startedAt = Date.now()
  log(`[og] Processing ${allJobs.length} image(s)...`)

  await runPool(allJobs, RENDER_CONCURRENCY, async (job) => {
    const prev = manifest[job.r2Key]
    const needsRender =
      args.force || !prev || prev.hash !== job.hash || !(await fileExists(job.localPath))

    if (needsRender) {
      const coverDataUri = await getCover(job.album.cover.key)
      const element = buildOgElement({
        album: job.album,
        eyebrow: job.eyebrow,
        title: job.title,
        subtitle: job.subtitle,
        coverDataUri,
        siteName,
        lizhiIconDataUri,
        brandLogoDataUri: job.album.theme.isDark ? brandLogoDarkDataUri : brandLogoLightDataUri,
      })

      const svg = await satori(element as never, {
        width: OG_WIDTH,
        height: OG_HEIGHT,
        fonts,
      })
      const png = new Resvg(svg, {
        fitTo: { mode: 'width', value: OG_WIDTH },
      })
        .render()
        .asPng()

      await mkdir(path.dirname(job.localPath), { recursive: true })
      await writeFile(job.localPath, png)
      manifest[job.r2Key] = {
        hash: job.hash,
        uploadedHash: prev?.uploadedHash,
      }
      renderedCount++
    } else {
      skippedRenderCount++
    }

    processedRenderCount++
    if (processedRenderCount % renderLogStep === 0 || processedRenderCount === allJobs.length) {
      log(
        `[og] Render progress: ${processedRenderCount}/${allJobs.length} (${job.r2Key}${needsRender ? '' : ', cached'})`
      )
    }

    if (args.upload) {
      const currentEntry = manifest[job.r2Key]
      if (args.force || currentEntry?.uploadedHash !== job.hash) {
        toUpload.push(job)
      }
    }
  })

  await writeManifest(manifest)

  const renderElapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
  log(
    `[og] Render complete in ${renderElapsed}s: ${renderedCount} generated, ${skippedRenderCount} cached (${OG_OUT_DIR})`
  )

  if (r2Config && toUpload.length > 0) {
    const uploadStart = Date.now()
    let uploaded = 0
    const uploadLogStep = toUpload.length <= 30 ? 1 : 10
    log(`[og] Uploading ${toUpload.length} image(s) to R2 bucket "${r2Config.bucket}"...`)

    await runPool(toUpload, UPLOAD_CONCURRENCY, async (job) => {
      const body = await readFile(job.localPath)
      await uploadToR2({
        ...r2Config,
        r2Key: job.r2Key,
        body,
      })
      manifest[job.r2Key] = {
        hash: job.hash,
        uploadedHash: job.hash,
      }
      uploaded++
      if (uploaded % uploadLogStep === 0 || uploaded === toUpload.length) {
        log(`[og] Upload progress: ${uploaded}/${toUpload.length} (${job.r2Key})`)
      }
    })

    await writeManifest(manifest)
    const uploadElapsed = ((Date.now() - uploadStart) / 1000).toFixed(1)
    log(`[og] Upload complete in ${uploadElapsed}s`)
  } else if (r2Config) {
    log('[og] All selected images are already up to date in R2.')
  }

  // Detect stale entries on full runs so catalog changes stay in sync
  const isFullRun = !args.albumSlug && !args.trackId && !args.onlyAlbums
  if (isFullRun) {
    const staleKeys = Object.keys(manifest).filter((key) => !expectedKeys.has(key))
    if (staleKeys.length > 0) {
      log(`[og] Found ${staleKeys.length} stale OG key(s) no longer in catalog.json.`)
      for (const staleKey of staleKeys) {
        await rm(path.join(OG_OUT_DIR, staleKey), { force: true })
        if (r2Config && args.prune) {
          await deleteFromR2({ ...r2Config, r2Key: staleKey })
        }
        delete manifest[staleKey]
      }
      await writeManifest(manifest)
      if (!args.prune) {
        log('[og] Removed stale local files. Pass --upload --prune to also remove them from R2.')
      } else {
        log('[og] Pruned stale local and R2 objects.')
      }
    }
  }
}

try {
  await main()
} catch (error: unknown) {
  process.stderr.write(`[og] Failed: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
