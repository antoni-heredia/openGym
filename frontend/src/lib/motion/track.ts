// Following a coloured disc from frame to frame: which pixels are its colour, which of those are
// the disc, and where its centre is to a fraction of a pixel. No library and no model: a plain,
// bright disc on the end of the bar is something a phone can find in well under a millisecond, and
// its known size turns pixels into centimetres.
//
// Pure: it reads pixels through the `Reader` it is given (camera.ts draws them from a <video>, the
// tests paint them), and only ever a small square around where the disc should be, so the work
// per frame does not grow with the video.
//
// The colour is the one tapped on, compared by hue first (a shadow changes how bright a disc is,
// hardly its hue). Each pixel weighs as much as it looks like the disc, so the blended ones
// around its edge pull the centre by the right amount. A disc that is partly covered is reported
// as not seen: half a disc has its centre in the wrong place, and a hole in the track is honest.

export interface Pixels { data: ArrayLike<number>; width: number; height: number }
/** The square (x, y, w, h) of the frame, drawn `outW` × `outH`. */
export type Reader = (x: number, y: number, w: number, h: number, outW: number, outH: number) => Pixels

export interface Colour { h: number; s: number; v: number }

/** The disc in one frame, in pixels of the frame. `d` is its widest diameter, `round` how round it
 *  looks (1 a circle; a disc seen at an angle is an ellipse). */
export interface Disc { x: number; y: number; d: number; area: number; round: number }

const MAX_SIDE = 176       // px: a square is never read larger than this
const FAR_SIDE = 288       // px: the whole frame, when the disc has to be looked for again
const SEARCH_AFTER = 10   // frames without it before the whole frame is searched
const MIN_D = 7            // px: nothing smaller is a disc
export const GOOD_D = 28   // px: smaller than this, and the phone should come closer

/** Hue in degrees, saturation and value 0 to 1. */
export function toHsv(r: number, g: number, b: number): Colour {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min
  let h = 0
  if (c > 0) {
    if (max === r) h = ((g - b) / c) % 6
    else if (max === g) h = (b - r) / c + 2
    else h = (r - g) / c + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max > 0 ? c / max : 0, v: max / 255 }
}

const step = (lo: number, hi: number, x: number): number => {
  const u = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return u * u * (3 - 2 * u)
}
const hueGap = (a: number, b: number): number => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }

/** How much a pixel looks like `ref`, 0 to 1. */
export function likeness(r: number, g: number, b: number, ref: Colour): number {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b
  // Most pixels stop here: too dark or too grey to be a bright disc.
  if (max < ref.v * 56) return 0
  const min = r < g ? (r < b ? r : b) : g < b ? g : b
  const s = (max - min) / max
  if (s < ref.s * 0.35) return 0
  const c = toHsv(r, g, b)
  return step(0.35, 0.8, s / ref.s) * step(0.22, 0.5, c.v / ref.v) * (1 - step(13, 26, hueGap(c.h, ref.h)))
}

/** The colour under a finger: the average of a small round patch, its hue weighed by saturation. */
export function colourAt(px: Pixels, cx: number, cy: number, r: number): Colour | null {
  let sx = 0, sy = 0, s = 0, v = 0, n = 0
  for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(px.height - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(px.width - 1, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue
      const i = (y * px.width + x) * 4
      const c = toHsv(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!)
      const a = (c.h * Math.PI) / 180
      sx += Math.cos(a) * c.s; sy += Math.sin(a) * c.s; s += c.s; v += c.v; n++
    }
  }
  if (!n) return null
  const h = (Math.atan2(sy, sx) * 180) / Math.PI
  return { h: h < 0 ? h + 360 : h, s: s / n, v: v / n }
}

interface Blob { x: number; y: number; area: number; major: number; minor: number; edge: boolean; holds: boolean }

/** The patches of `ref`'s colour in `px`. `at` marks the one that holds that point. */
export function blobs(px: Pixels, ref: Colour, at: { x: number; y: number } | null = null): Blob[] {
  const { width: w, height: h, data } = px
  const like = new Float32Array(w * h)
  for (let i = 0, j = 0; i < like.length; i++, j += 4) like[i] = likeness(data[j]!, data[j + 1]!, data[j + 2]!, ref)
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const out: Blob[] = []
  for (let k = 0; k < like.length; k++) {
    if (seen[k] || like[k]! < 0.45) continue
    let n = 0, m = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0, edge = false, holds = false
    stack[n++] = k; seen[k] = 1
    while (n) {
      const i = stack[--n]!, x = i % w, y = (i - x) / w, a = like[i]!
      m += a; mx += a * x; my += a * y; xx += a * x * x; yy += a * y * y; xy += a * x * y
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true
      if (at && Math.abs(x - at.x) <= 1 && Math.abs(y - at.y) <= 1) holds = true
      // Out to the faint pixels of the edge, but not through them into something else.
      if (a < 0.08) continue
      if (x > 0 && !seen[i - 1] && like[i - 1]! > 0) { seen[i - 1] = 1; stack[n++] = i - 1 }
      if (x < w - 1 && !seen[i + 1] && like[i + 1]! > 0) { seen[i + 1] = 1; stack[n++] = i + 1 }
      if (y > 0 && !seen[i - w] && like[i - w]! > 0) { seen[i - w] = 1; stack[n++] = i - w }
      if (y < h - 1 && !seen[i + w] && like[i + w]! > 0) { seen[i + w] = 1; stack[n++] = i + w }
    }
    if (m < 12) continue
    const cx = mx / m, cy = my / m
    const a = xx / m - cx * cx, b = yy / m - cy * cy, c = xy / m - cx * cy
    const mid = (a + b) / 2, off = Math.sqrt(((a - b) / 2) ** 2 + c * c)
    // An even ellipse spreads a quarter of each half-axis squared: four sigmas are its width.
    out.push({ x: cx, y: cy, area: m, major: 4 * Math.sqrt(Math.max(0, mid + off)), minor: 4 * Math.sqrt(Math.max(0, mid - off)), edge, holds })
  }
  return out
}

interface Frame { width: number; height: number }
interface View { x: number; y: number; w: number; h: number; k: number; px: Pixels }

// The part of the frame around (cx, cy), `half` to each side, no larger than `max` px when read.
function look(read: Reader, f: Frame, cx: number, cy: number, half: number, max: number): View | null {
  const x = Math.max(0, Math.floor(cx - half)), y = Math.max(0, Math.floor(cy - half))
  const w = Math.min(f.width, Math.ceil(cx + half)) - x, h = Math.min(f.height, Math.ceil(cy + half)) - y
  if (w < 4 || h < 4) return null
  const k = Math.min(1, max / Math.max(w, h))
  const ow = Math.max(4, Math.round(w * k)), oh = Math.max(4, Math.round(h * k))
  return { x, y, w, h, k: ow / w, px: read(x, y, w, h, ow, oh) }
}
const toFrame = (v: View, b: Blob): Disc => ({
  // A pixel's centre is half a pixel in, on both scales.
  x: v.x + ((b.x + 0.5) * v.w) / v.px.width - 0.5, y: v.y + ((b.y + 0.5) * v.h) / v.px.height - 0.5,
  d: b.major / v.k, area: b.area / (v.k * v.k), round: b.major > 0 ? b.minor / b.major : 0,
})

export type PickError = 'dull' | 'small' | 'big' | 'shape'
export interface Picked { colour: Colour; disc: Disc }

/**
 * The disc under a tap at (x, y) of the frame, or why it will not do: 'dull' (no colour to tell it
 * by), 'small' (too far away), 'big' (the colour goes on and on: a shirt, a wall) or 'shape' (not
 * a disc, or seen from too far to the side).
 */
export function pickDisc(read: Reader, f: Frame, x: number, y: number): Picked | PickError {
  const side = Math.min(f.width, f.height)
  const r = Math.max(3, side * 0.007)
  const close = look(read, f, x, y, Math.max(24, side * 0.06), MAX_SIDE)
  if (!close) return 'small'
  const colour = colourAt(close.px, (x - close.x) * close.k, (y - close.y) * close.k, Math.max(1.5, r * close.k))
  if (!colour || colour.s < 0.38 || colour.v < 0.2) return 'dull'
  const wide = look(read, f, x, y, side * 0.3, FAR_SIDE)
  if (!wide) return 'small'
  const under = blobs(wide.px, colour, { x: (x - wide.x) * wide.k, y: (y - wide.y) * wide.k }).find(b => b.holds)
  if (!under) return 'small'
  if (under.edge) return 'big'
  const rough = toFrame(wide, under)
  // Again from close up: the size measured here is what turns pixels into centimetres.
  const near = look(read, f, rough.x, rough.y, rough.d * 0.9 + 4, MAX_SIDE)
  const best = near && blobs(near.px, colour).filter(b => !b.edge).sort((a, b) => b.area - a.area)[0]
  if (!near || !best) return 'shape'
  const disc = toFrame(near, best)
  if (disc.d < MIN_D) return 'small'
  if (disc.round < 0.62 || best.area < 0.6 * (Math.PI / 4) * best.major * best.minor) return 'shape'
  return { colour, disc }
}

export interface Tracker {
  /** Where the disc is in this frame (`t` seconds), or null when it cannot be seen whole. */
  next(read: Reader, t: number): Disc | null
  /** Seconds since it was last seen. */
  lostFor(t: number): number
  readonly colour: Colour
  readonly disc: Disc
}

/** Follows the disc of `picked` through the frames that come. `lost`: it is somewhere in the picture
 *  (the disc of an earlier set), so the first thing to do is look for it. */
export function createTracker(f: Frame, picked: Picked, t0 = 0, { lost = false } = {}): Tracker {
  const { colour } = picked
  let disc = picked.disc
  let area = disc.area          // of the whole disc; follows it slowly as it comes nearer or goes
  let vx = 0, vy = 0, seenAt = lost ? -Infinity : t0, misses = lost ? SEARCH_AFTER : 0
  const fits = (d: Disc, loose = false) => {
    const k = d.area / area
    return d.d >= MIN_D && k > (loose ? 0.5 : 0.72) && k < (loose ? 2 : 1.5) && d.round > 0.5
  }
  const found = (d: Disc, t: number): Disc => {
    const dt = t - seenAt
    if (dt > 0 && dt < 0.25) { vx = (d.x - disc.x) / dt; vy = (d.y - disc.y) / dt } else { vx = 0; vy = 0 }
    area += 0.04 * (d.area - area)
    disc = d; seenAt = t; misses = 0
    return d
  }
  return {
    colour,
    get disc() { return disc },
    lostFor: t => Math.max(0, t - seenAt),
    next(read, t) {
      const dt = Math.min(0.25, Math.max(0, t - seenAt))
      const px = disc.x + vx * dt, py = disc.y + vy * dt
      if (misses < SEARCH_AFTER) {
        // It moves on from its last place at its last speed; the square leaves room for a change.
        const half = disc.d * (0.95 + 0.25 * misses) + Math.hypot(vx, vy) * dt * 0.6 + 6
        const v = look(read, f, px, py, half, MAX_SIDE)
        if (v) {
          let best: Disc | null = null, cost = Infinity
          for (const b of blobs(v.px, colour)) {
            const d = toFrame(v, b)
            if (b.edge || !fits(d)) continue
            const c = Math.hypot(d.x - px, d.y - py) / disc.d + Math.abs(Math.log(d.area / area))
            if (c < cost) { best = d; cost = c }
          }
          if (best) return found(best, t)
        }
        misses++
        return null
      }
      // Gone for a while: the whole frame, small, and then a proper look where something turned up.
      misses++
      const all = look(read, f, f.width / 2, f.height / 2, Math.max(f.width, f.height), FAR_SIDE)
      const rough = all && blobs(all.px, colour).map(b => toFrame(all, b)).filter(d => fits(d, true))
        .sort((a, b) => Math.abs(Math.log(a.area / area)) - Math.abs(Math.log(b.area / area)))[0]
      if (!rough) return null
      const near = look(read, f, rough.x, rough.y, disc.d * 1.1 + 6, MAX_SIDE)
      const d = near && blobs(near.px, colour).filter(b => !b.edge).map(b => toFrame(near, b)).filter(x => fits(x, true)).sort((a, b) => b.area - a.area)[0]
      return d ? found(d, t) : null
    },
  }
}
