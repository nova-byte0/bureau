/**
 * Turn bureau-icon.svg into the .ico Windows needs for the taskbar, alt-tab
 * and, later, the installer.
 *
 * Written out by hand rather than pulled in with an image library, because the
 * artwork is a handful of axis-aligned rectangles, eight chamfered corners and
 * one drop shadow — arithmetic, not image processing. Node has zlib, which is
 * the only hard part of writing a PNG. The alternative is a native dependency
 * that has to be rebuilt for Electron's ABI, to draw eleven shapes.
 *
 * The SVG stays the original. This reads the numbers out of it rather than
 * repeating them, so the two cannot drift: change the drawing and run
 * `npm run icon`.
 *
 * Usage: node resources/make-icon.mjs
 *
 * What checks this: `npm run lint` and `npm run format:check` cover it, and
 * the assertions below cover the rest. It is outside `tsc -b` on purpose —
 * the two project references are the app, and typing 358 lines of arithmetic
 * in JSDoc to bring one build script inside them buys less than it costs.
 * `PLAN.md` names this script as the exemplar of "assert every scripted
 * edit", so it asserts on the way in — the group, the shape count, the
 * shadow — and on the way out, by reading back what it wrote.
 */

import { deflateSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SVG = join(HERE, 'bureau-icon.svg')
const ICO = join(HERE, 'bureau-icon.ico')

/** The sizes Windows actually asks for, smallest first. */
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

/** Samples per pixel per axis. Four is plenty for edges this straight. */
const SUPERSAMPLE = 4

/* -- reading the drawing --------------------------------------------------- */

const svg = readFileSync(SVG, 'utf8')

function attributes(tag) {
  const found = {}
  for (const [, name, value] of tag.matchAll(/(\w[\w-]*)="([^"]*)"/g)) found[name] = value
  return found
}

/** Every shape, in paint order, as a polygon plus an optional corner radius. */
function readShapes() {
  const shapes = []
  const group = /<g transform="translate\((-?\d+),\s*(-?\d+)\)"([\s\S]*?)<\/g>/.exec(svg)
  if (group === null) throw new Error('could not find the monogram group')
  const shift = { x: Number(group[1]), y: Number(group[2]) }

  const outer = svg.slice(0, group.index)
  for (const [tag] of outer.matchAll(/<rect[^>]*\/>/g)) {
    const a = attributes(tag)
    shapes.push({
      kind: 'rect',
      x: Number(a.x ?? 0),
      y: Number(a.y ?? 0),
      width: Number(a.width),
      height: Number(a.height),
      radius: Number(a.rx ?? 0),
      fill: a.fill,
      shadow: false,
    })
  }

  for (const [tag] of group[3].matchAll(/<(?:rect|path)[^>]*\/>/g)) {
    const a = attributes(tag)
    if (a.d === undefined) {
      shapes.push({
        kind: 'rect',
        x: Number(a.x) + shift.x,
        y: Number(a.y) + shift.y,
        width: Number(a.width),
        height: Number(a.height),
        radius: 0,
        fill: a.fill,
        shadow: true,
      })
      continue
    }
    const points = [...a.d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map(([, x, y]) => ({
      x: Number(x) + shift.x,
      y: Number(y) + shift.y,
    }))
    if (points.length === 0) throw new Error('a path had no points in it')
    shapes.push({ kind: 'polygon', points, fill: a.fill, shadow: true })
  }

  if (shapes.length !== 8) throw new Error(`expected 8 shapes, read ${shapes.length}`)
  return shapes
}

function readShadow() {
  const filter = /<feDropShadow([^>]*)\/>/.exec(svg)
  if (filter === null) throw new Error('could not find the drop shadow')
  const a = attributes(filter[0])
  return {
    dx: Number(a.dx),
    dy: Number(a.dy),
    deviation: Number(a.stdDeviation),
    opacity: Number(a['flood-opacity']),
  }
}

function rgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/* -- drawing --------------------------------------------------------------- */

/** Is this point inside the shape? One sample, no anti-aliasing of its own. */
function covers(shape, x, y) {
  if (shape.kind === 'rect') {
    const { x: left, y: top, width, height, radius } = shape
    if (x < left || y < top || x >= left + width || y >= top + height) return false
    if (radius <= 0) return true
    // Only the four corner boxes need the circle test.
    const nearLeft = x < left + radius
    const nearRight = x > left + width - radius
    const nearTop = y < top + radius
    const nearBottom = y > top + height - radius
    if (!(nearLeft || nearRight) || !(nearTop || nearBottom)) return true
    const cx = nearLeft ? left + radius : left + width - radius
    const cy = nearTop ? top + radius : top + height - radius
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
  }

  // Even-odd crossing test, which is all a convex chamfered rectangle needs.
  let inside = false
  const points = shape.points
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]
    const b = points[j]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Three box blurs, which is the usual stand-in for a Gaussian. */
function blur(alpha, size, radius) {
  if (radius < 1) return alpha
  let current = alpha
  for (let pass = 0; pass < 3; pass += 1) {
    const next = new Float32Array(size * size)
    // Horizontal.
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let total = 0
        let count = 0
        for (let d = -radius; d <= radius; d += 1) {
          const at = x + d
          if (at < 0 || at >= size) continue
          total += current[y * size + at]
          count += 1
        }
        next[y * size + x] = total / count
      }
    }
    // Vertical.
    const after = new Float32Array(size * size)
    for (let x = 0; x < size; x += 1) {
      for (let y = 0; y < size; y += 1) {
        let total = 0
        let count = 0
        for (let d = -radius; d <= radius; d += 1) {
          const at = y + d
          if (at < 0 || at >= size) continue
          total += next[at * size + x]
          count += 1
        }
        after[y * size + x] = total / count
      }
    }
    current = after
  }
  return current
}

function render(size, shapes, shadow) {
  const scale = size / 512
  const samples = size * SUPERSAMPLE
  const step = 512 / samples

  /** Coverage per shape, at supersample resolution. */
  const coverage = shapes.map(() => new Float32Array(samples * samples))
  for (let sy = 0; sy < samples; sy += 1) {
    const y = (sy + 0.5) * step
    for (let sx = 0; sx < samples; sx += 1) {
      const x = (sx + 0.5) * step
      for (let index = 0; index < shapes.length; index += 1) {
        if (covers(shapes[index], x, y)) coverage[index][sy * samples + sx] = 1
      }
    }
  }

  // The monogram's own silhouette, offset and blurred: its cast shadow.
  const silhouette = new Float32Array(samples * samples)
  for (let index = 0; index < shapes.length; index += 1) {
    if (!shapes[index].shadow) continue
    // The linen cutouts are holes in the shadow as much as in the letter.
    const isHole = shapes[index].fill.toLowerCase() === '#f6f3ee'
    for (let at = 0; at < silhouette.length; at += 1) {
      if (coverage[index][at] === 0) continue
      silhouette[at] = isHole ? 0 : 1
    }
  }

  const shifted = new Float32Array(samples * samples)
  const dx = Math.round(shadow.dx * scale * SUPERSAMPLE)
  const dy = Math.round(shadow.dy * scale * SUPERSAMPLE)
  for (let y = 0; y < samples; y += 1) {
    for (let x = 0; x < samples; x += 1) {
      const fromX = x - dx
      const fromY = y - dy
      if (fromX < 0 || fromY < 0 || fromX >= samples || fromY >= samples) continue
      shifted[y * samples + x] = silhouette[fromY * samples + fromX]
    }
  }
  const cast = blur(shifted, samples, Math.round(shadow.deviation * scale * SUPERSAMPLE))

  /** Composite at supersample resolution, then average down. */
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let oy = 0; oy < SUPERSAMPLE; oy += 1) {
        for (let ox = 0; ox < SUPERSAMPLE; ox += 1) {
          const at = (y * SUPERSAMPLE + oy) * samples + (x * SUPERSAMPLE + ox)
          let sr = 0
          let sg = 0
          let sb = 0
          let sa = 0
          let shadowCast = false
          for (let index = 0; index < shapes.length; index += 1) {
            // The shadow lands once, after the frame and before the letter.
            // Once, not once per block of the letter, or five overlapping
            // copies of it stack up into a bruise.
            if (!shadowCast && shapes[index].shadow) {
              shadowCast = true
              const strength = cast[at] * shadow.opacity
              if (strength > 0 && sa > 0) {
                sr *= 1 - strength
                sg *= 1 - strength
                sb *= 1 - strength
              }
            }
            if (coverage[index][at] === 0) continue
            const [cr, cg, cb] = rgb(shapes[index].fill)
            sr = cr
            sg = cg
            sb = cb
            sa = 255
          }
          r += sr
          g += sg
          b += sb
          a += sa
        }
      }
      const total = SUPERSAMPLE * SUPERSAMPLE
      const at = (y * size + x) * 4
      pixels[at] = Math.round(r / total)
      pixels[at + 1] = Math.round(g / total)
      pixels[at + 2] = Math.round(b / total)
      pixels[at + 3] = Math.round(a / total)
    }
  }
  return pixels
}

/* -- writing a PNG --------------------------------------------------------- */

const CRC_TABLE = Array.from({ length: 256 }, (_unused, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function png(size, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // colour type: RGBA
  // Compression, filter and interlace methods are all 0.

  // One filter byte per scanline, and "none" is the honest choice for artwork
  // this flat: deflate finds the runs on its own.
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* -- writing an ICO -------------------------------------------------------- */

function ico(entries) {
  const directory = Buffer.alloc(6 + entries.length * 16)
  directory.writeUInt16LE(0, 0)
  directory.writeUInt16LE(1, 2) // 1 = icon
  directory.writeUInt16LE(entries.length, 4)

  let offset = directory.length
  entries.forEach((entry, index) => {
    const at = 6 + index * 16
    // 256 is written as 0, which is how the format says "two hundred and fifty six".
    directory[at] = entry.size >= 256 ? 0 : entry.size
    directory[at + 1] = entry.size >= 256 ? 0 : entry.size
    directory[at + 2] = 0 // colours in the palette
    directory[at + 3] = 0 // reserved
    directory.writeUInt16LE(1, at + 4) // colour planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(entry.data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += entry.data.length
  })

  return Buffer.concat([directory, ...entries.map((entry) => entry.data)])
}

/* -- doing it -------------------------------------------------------------- */

const shapes = readShapes()
const shadow = readShadow()

const entries = SIZES.map((size) => ({ size, data: png(size, render(size, shapes, shadow)) }))
const file = ico(entries)
writeFileSync(ICO, file)

/**
 * Read the icon back and check it is one.
 *
 * Everything above builds a buffer by writing numbers at offsets, which is
 * exactly the kind of code that produces a plausible file that no icon loader
 * will open. Windows fails at this silently — a bad .ico is a blank square.
 */
function verify(path) {
  const written = readFileSync(path)
  if (written.readUInt16LE(0) !== 0 || written.readUInt16LE(2) !== 1) {
    throw new Error('the file that came back is not an icon')
  }
  const count = written.readUInt16LE(4)
  if (count !== SIZES.length) {
    throw new Error(`wrote ${SIZES.length} sizes, read back ${count}`)
  }
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * 16
    const length = written.readUInt32LE(at + 8)
    const offset = written.readUInt32LE(at + 12)
    if (offset + length > written.length) {
      throw new Error(`entry ${index} points past the end of the file`)
    }
    const signature = written.subarray(offset, offset + 8)
    if (!signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new Error(`entry ${index} does not start with a PNG`)
    }
  }
  return count
}

const checked = verify(ICO)

console.log(`wrote ${ICO}`)
console.log(`  ${entries.length} sizes: ${SIZES.join(', ')}`)
console.log(`  ${file.length.toLocaleString()} bytes`)
console.log(`  read back ${checked} entries, each one a PNG at the offset claimed for it`)
