// Generates the PWA icons in public/ without any image dependency:
// a teal rounded square with a white "K". Run with `npm run icons`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const TEAL = [15, 118, 110]
const WHITE = [255, 255, 255]

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** Distance from point (px,py) to segment (ax,ay)-(bx,by). */
function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/**
 * @param size   pixels
 * @param radius corner radius as a fraction of size (0 = square, for maskable icons)
 * @param scale  glyph scale (maskable icons keep the glyph inside the safe zone)
 */
function icon(size, radius, scale) {
  const stroke = 0.075 * scale
  // "K" in unit coordinates, centred on (0.5, 0.5)
  const s = (x, y) => [0.5 + (x - 0.5) * scale, 0.5 + (y - 0.5) * scale]
  const segments = [
    [s(0.33, 0.24), s(0.33, 0.76)],
    [s(0.33, 0.53), s(0.68, 0.24)],
    [s(0.45, 0.44), s(0.7, 0.76)],
  ]
  const SS = 3 // supersampling per axis
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1)
    raw[row] = 0 // filter: none
    for (let x = 0; x < size; x++) {
      let inside = 0
      let glyph = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size
          const v = (y + (sy + 0.5) / SS) / size
          // rounded-rectangle test
          const qx = Math.max(Math.abs(u - 0.5) - (0.5 - radius), 0)
          const qy = Math.max(Math.abs(v - 0.5) - (0.5 - radius), 0)
          if (Math.hypot(qx, qy) > radius) continue
          inside++
          if (segments.some(([a, b]) => segmentDistance(u, v, a[0], a[1], b[0], b[1]) <= stroke)) glyph++
        }
      }
      const total = SS * SS
      const mix = inside === 0 ? 0 : glyph / inside
      const offset = row + 1 + x * 4
      for (let c = 0; c < 3; c++) raw[offset + c] = Math.round(TEAL[c] + (WHITE[c] - TEAL[c]) * mix)
      raw[offset + 3] = Math.round((inside / total) * 255)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

mkdirSync('public', { recursive: true })
writeFileSync('public/pwa-192.png', icon(192, 0.22, 1))
writeFileSync('public/pwa-512.png', icon(512, 0.22, 1))
writeFileSync('public/pwa-maskable-512.png', icon(512, 0, 0.72))
writeFileSync('public/apple-touch-icon.png', icon(180, 0, 0.9))
writeFileSync(
  'public/favicon.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="#0f766e"/>
  <g stroke="#fff" stroke-width="15" stroke-linecap="round" fill="none">
    <path d="M33 24v52M33 53l35-29M45 44l25 32"/>
  </g>
</svg>
`,
)
console.log('Icons written to public/')
