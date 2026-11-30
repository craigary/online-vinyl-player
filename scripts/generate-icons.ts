import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Resvg } from '@resvg/resvg-js'

const SOURCE_SVG_PATH = path.resolve('assets/lizhi-icon.svg')
const PUBLIC_DIR = path.resolve('public')

function renderPng(svg: string, size: number): Buffer {
  return Buffer.from(
    new Resvg(svg, {
      fitTo: { mode: 'width', value: size },
    })
      .render()
      .asPng()
  )
}

function stripCornerRadius(svg: string): string {
  return svg.replace(/(<rect\b[^>]*?)\s+rx="[^"]*"\s+ry="[^"]*"/, '$1')
}

function buildIco(images: Array<{ size: number; png: Buffer }>): Buffer {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)

  const entries: Array<Buffer> = []
  let offset = 6 + images.length * 16

  for (const { size, png } of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0)
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2)
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    entries.push(entry)
    offset += png.length
  }

  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
}

async function main() {
  const svg = await readFile(SOURCE_SVG_PATH, 'utf8')
  const squareSvg = stripCornerRadius(svg)

  const icoBuffer = buildIco([
    { size: 16, png: renderPng(svg, 16) },
    { size: 32, png: renderPng(svg, 32) },
  ])

  const outputs: Array<{ filename: string; data: Buffer | string }> = [
    { filename: 'icon.svg', data: svg },
    { filename: 'favicon.ico', data: icoBuffer },
    { filename: 'icon-96.png', data: renderPng(svg, 96) },
    { filename: 'icon-192.png', data: renderPng(svg, 192) },
    { filename: 'icon-512.png', data: renderPng(svg, 512) },
    { filename: 'apple-touch-icon.png', data: renderPng(squareSvg, 180) },
    { filename: 'og-logo.png', data: renderPng(squareSvg, 512) },
  ]

  await Promise.all(
    outputs.map(({ filename, data }) => writeFile(path.join(PUBLIC_DIR, filename), data))
  )

  const lines = [
    `[icons] Generated ${outputs.length} files in ${PUBLIC_DIR} from ${SOURCE_SVG_PATH}:`,
    ...outputs.map(({ filename, data }) => {
      const bytes = typeof data === 'string' ? Buffer.byteLength(data, 'utf8') : data.length
      return `  - ${filename} (${bytes} bytes)`
    }),
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
}

await main()
