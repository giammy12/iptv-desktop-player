import { writeFile, mkdir } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1)
  return crc >>> 0
})

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const name = Buffer.from(type)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])))
  return Buffer.concat([length, name, data, checksum])
}

function insideRoundedRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) return false
  const closestX = Math.max(left + radius, Math.min(x, right - radius))
  const closestY = Math.max(top + radius, Math.min(y, bottom - radius))
  return (x - closestX) ** 2 + (y - closestY) ** 2 <= radius ** 2
}

function insideTriangle(x, y) {
  const left = 0.405
  const right = 0.655
  const top = 0.325
  const bottom = 0.675
  if (x < left || x > right || y < top || y > bottom) return false
  const middle = left + (right - left) * ((y - top) / (bottom - top)) * 0.5
  return x <= middle
}

function mix(a, b, amount) {
  return Math.round(a + (b - a) * amount)
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4
      const nx = x / size
      const ny = y / size
      if (!insideRoundedRect(x, y, 0, 0, size - 1, size - 1, size * 0.22)) continue
      const gradient = ny * 0.75 + nx * 0.25
      let red = mix(137, 76, gradient)
      let green = mix(111, 52, gradient)
      let blue = mix(250, 164, gradient)
      const glow = Math.max(0, 1 - Math.hypot(nx - 0.27, ny - 0.17) / 0.8) * 0.16
      red = mix(red, 255, glow)
      green = mix(green, 255, glow)
      blue = mix(blue, 255, glow)

      const outerScreen = insideRoundedRect(x, y, size * 0.145, size * 0.145, size * 0.855, size * 0.855, size * 0.125)
      if (outerScreen) {
        red = mix(red, 29, 0.79)
        green = mix(green, 22, 0.79)
        blue = mix(blue, 60, 0.79)
      }
      const border = outerScreen
        && !insideRoundedRect(x, y, size * 0.16, size * 0.16, size * 0.84, size * 0.84, size * 0.112)
      if (border) {
        red = mix(red, 202, 0.34)
        green = mix(green, 193, 0.34)
        blue = mix(blue, 255, 0.34)
      }
      if (insideTriangle(nx, ny)) {
        red = 247
        green = 246
        blue = 255
      }
      pixels[offset] = red
      pixels[offset + 1] = green
      pixels[offset + 2] = blue
      pixels[offset + 3] = 255
    }
  }
  return pixels
}

function png(size) {
  const pixels = render(size)
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    pixels.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function dib(size) {
  const pixels = render(size)
  const header = Buffer.alloc(40)
  header.writeUInt32LE(size, 0)
  header.writeUInt32LE(size * 2, 4)
  header.writeUInt16LE(1, 8)
  header.writeUInt16LE(32, 10)
  header.writeUInt32LE(0, 12)
  header.writeUInt32LE(size * size * 4, 16)

  const bgra = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const source = (y * size + x) * 4
      const target = ((size - 1 - y) * size + x) * 4
      bgra[target] = pixels[source + 2]
      bgra[target + 1] = pixels[source + 1]
      bgra[target + 2] = pixels[source]
      bgra[target + 3] = pixels[source + 3]
    }
  }

  const maskRowBytes = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRowBytes * size)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const source = ((size - 1 - y) * size + x) * 4
      if (pixels[source + 3] < 128) {
        const row = y * maskRowBytes
        mask[row + Math.floor(x / 8)] |= 0x80 >>> (x % 8)
      }
    }
  }
  return Buffer.concat([header, bgra, mask])
}

function ico() {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = sizes.map((size) => ({ size, data: dib(size) }))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + images.length * 16
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16)
    entry[0] = size === 256 ? 0 : size
    entry[1] = size === 256 ? 0 : size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += data.length
    return entry
  })
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)])
}

await mkdir(new URL('../assets/', import.meta.url), { recursive: true })
await writeFile(new URL('../assets/icon.png', import.meta.url), png(512))
await writeFile(new URL('../assets/icon.ico', import.meta.url), ico())
console.log('Icone generate: assets/icon.png e assets/icon.ico')
