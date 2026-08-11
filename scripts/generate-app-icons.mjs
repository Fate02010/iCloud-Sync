import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'

const root = process.cwd()
const source = join(root, 'build/icon-source.svg')
const master = join(root, 'build/icon-source.png')
const mark = join(root, 'src/assets/app-mark.png')

function icnsChunk(type, png) {
  const header = Buffer.alloc(8)
  header.write(type, 0, 4, 'ascii')
  header.writeUInt32BE(png.length + header.length, 4)
  return Buffer.concat([header, png])
}

function writeIcns(path, images) {
  const chunks = images.map(({ type, png }) => icnsChunk(type, png))
  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(header.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4)
  writeFileSync(path, Buffer.concat([header, ...chunks]))
}

await sharp(source).resize(1024, 1024).png().toFile(master)
await sharp(source).resize(64, 64).png().toFile(mark)

const icnsImages = await Promise.all(
  [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
  ].map(async ([type, size]) => ({
    type,
    png: await sharp(source).resize(size, size).png().toBuffer(),
  })),
)
writeIcns(join(root, 'build/icon.icns'), icnsImages)

const icoBuffers = await Promise.all(
  [16, 24, 32, 48, 64, 128, 256].map((size) =>
    sharp(source).resize(size, size).png().toBuffer(),
  ),
)
writeFileSync(join(root, 'build/icon.ico'), await pngToIco(icoBuffers))
