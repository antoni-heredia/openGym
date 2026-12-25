// The moving picture of a set, without the picture: where each followed point was, thirty times a
// second. It is what the player draws (MotionPlayer.jsx) and it is kept for every measured set,
// video or not, as a file of its own beside the set's video (set-motion.ts).
//
//   'OGMV' · version (1 byte) · length of the header (2 bytes, big end first) · header (JSON)
//   then for each point its x's and its y's, in millimetres, each as the step from the one
//   before (zigzag, 7 bits a byte): a bar takes about 3 KB for 40 seconds.
//
// The points have names. Today there is one, `bar`; a body adds its joints the same way, at every
// second or third frame (`every`), and the player and this file stay as they are.
// It comes back from other devices and from backup files, so decodeTrack takes nothing on trust.
import type { Rep, Sample } from './reps.ts'

export const MOTION_MIME = 'application/vnd.opengym.motion'
const MAGIC = [0x4f, 0x47, 0x4d, 0x56]
const VERSION = 1
export const TRACK_HZ = 30
/** Ten minutes at 30 a second; no set is longer. */
const MAX_FRAMES = 18000
const MAX_POINTS = 40
const MAX_REPS = 200
const LIMIT = 20000      // mm from the start: twenty metres
const HOLE = 0.2         // s without a sample: the point was not seen, and is not drawn

export interface TrackPoint {
  id: string
  /** One place every so many frames. */
  every: number
  /** Millimetres to the right and up; null while it was not seen. */
  at: ({ x: number; y: number } | null)[]
}
/** Seconds from the start of the track; -1 for what was not seen. */
export interface TrackRep { low: number; high: number; up0: number; up1: number; down0: number; down1: number; mean: number }
export interface Track { hz: number; frames: number; points: TrackPoint[]; reps: TrackRep[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null)
const int = (v: unknown, lo: number, hi: number): number | null => (Number.isInteger(v) ? num(v, lo, hi) : null)

/** The samples of one point (metres), as places on the track's clock from `t0` on. */
export function onClock(samples: Sample[], t0: number, frames: number, hz = TRACK_HZ, every = 1): TrackPoint['at'] {
  const out: TrackPoint['at'] = []
  let j = 0
  for (let f = 0; f < frames; f += every) {
    const t = t0 + f / hz
    while (j < samples.length && samples[j]!.t < t) j++
    const b = samples[j], a = samples[j - 1]
    if (a && b && b.t - a.t <= HOLE) {
      const u = (t - a.t) / (b.t - a.t)
      out.push({ x: Math.round(1000 * (a.x + u * (b.x - a.x))), y: Math.round(1000 * (a.y + u * (b.y - a.y))) })
    } else {
      const near = b && b.t - t <= HOLE / 2 ? b : a && t - a.t <= HOLE / 2 ? a : null
      out.push(near ? { x: Math.round(1000 * near.x), y: Math.round(1000 * near.y) } : null)
    }
  }
  return out
}

/** One point's samples in metres; `every` as in TrackPoint. */
export interface Followed { id: string; samples: Sample[]; every?: number }

/** The track of a set: its reps with a breath before and after, the lowest place at height 0. The
 *  first point is the one the reps were counted by. */
export function trackOf(points: Followed[], reps: Rep[], { hz = TRACK_HZ, margin = 0.6 } = {}): Track | null {
  const first = reps[0], last = reps[reps.length - 1], lead = points[0]?.samples
  if (!first || !last || !lead?.length) return null
  const from = Math.max(lead[0]!.t, Math.min(first.low, first.down?.t0 ?? first.low) - margin)
  const to = Math.min(lead[lead.length - 1]!.t, Math.max(last.high, last.down?.t1 ?? last.high) + margin)
  const frames = Math.min(MAX_FRAMES, Math.floor((to - from) * hz) + 1)
  if (!(frames > 1)) return null
  const ways = points.map(p => ({ id: p.id, every: p.every || 1, at: onClock(p.samples, from, frames, hz, p.every || 1) })).filter(p => p.at.some(a => a))
  if (!ways.length || ways[0]!.id !== points[0]!.id) return null
  let y0 = Infinity
  for (const p of ways) for (const a of p.at) if (a) y0 = Math.min(y0, a.y)
  const x0 = ways[0]!.at.find(a => a)!.x
  const rel = (t: number | undefined) => (t == null ? -1 : Math.max(0, t - from))
  return {
    hz, frames,
    points: ways.map(p => ({ ...p, at: p.at.map(a => a && { x: a.x - x0, y: a.y - y0 }) })),
    reps: reps.slice(0, MAX_REPS).map(r => ({ low: rel(r.low), high: rel(r.high), up0: rel(r.up.t0), up1: rel(r.up.t1), down0: rel(r.down?.t0), down1: rel(r.down?.t1), mean: r.up.mean })),
  }
}

export function encodeTrack(track: Track): Uint8Array {
  const body: number[] = []
  const write = (vals: number[]) => {
    let prev = 0
    for (const v of vals) {
      const d = v - prev
      prev = v
      let z = d < 0 ? -2 * d - 1 : 2 * d
      while (z > 127) { body.push((z & 127) | 128); z = Math.floor(z / 128) }
      body.push(z)
    }
  }
  const pts = track.points.map(p => {
    // A stretch it was not seen in stands still on paper, and the header says where: [from, count].
    const gone: number[] = []
    let last = { x: 0, y: 0 }
    const held = p.at.map((v, i) => {
      if (v) { last = v; return v }
      const n = gone.length
      if (n && gone[n - 2]! + gone[n - 1]! === i) gone[n - 1]!++
      else gone.push(i, 1)
      return last
    })
    write(held.map(v => v.x))
    write(held.map(v => v.y))
    return { id: p.id, every: p.every, gone }
  })
  const ms = (t: number) => (t < 0 ? -1 : Math.round(t * 1000))
  const reps = track.reps.map(r => [ms(r.low), ms(r.high), ms(r.up0), ms(r.up1), ms(r.down0), ms(r.down1), Math.round(r.mean * 1000)])
  const head = new TextEncoder().encode(JSON.stringify({ hz: track.hz, n: track.frames, pts, reps }))
  if (head.length > 0xffff) throw new Error('motion: too many holes in the track')
  const out = new Uint8Array(7 + head.length + body.length)
  out.set([...MAGIC, VERSION, head.length >> 8, head.length & 255])
  out.set(head, 7)
  out.set(body, 7 + head.length)
  return out
}

/** Whether these first bytes are a motion file of a version this app reads. */
export const isTrack = (b: Uint8Array): boolean => b.length > 7 && MAGIC.every((m, i) => b[i] === m) && b[4] === VERSION

/** The track in `b`, or null for anything that is not exactly one. */
export function decodeTrack(b: Uint8Array): Track | null {
  if (!isTrack(b)) return null
  const end = 7 + b[5]! * 256 + b[6]!
  if (end > b.length) return null
  let head: unknown
  try { head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(7, end))) } catch { return null }
  if (!isObj(head) || !Array.isArray(head.pts) || !Array.isArray(head.reps)) return null
  const hz = num(head.hz, 1, 240), frames = int(head.n, 2, MAX_FRAMES)
  if (hz === null || frames === null || !head.pts.length || head.pts.length > MAX_POINTS || head.reps.length > MAX_REPS) return null
  let i = end
  const read = (n: number): number[] | null => {
    const out: number[] = []
    let prev = 0
    for (let k = 0; k < n; k++) {
      let z = 0, mul = 1, byte = 128
      while (byte & 128) {
        if (i >= b.length || mul > 2 ** 28) return null
        byte = b[i++]!
        z += (byte & 127) * mul
        mul *= 128
      }
      prev += z % 2 ? -(z + 1) / 2 : z / 2
      if (Math.abs(prev) > LIMIT) return null
      out.push(prev)
    }
    return out
  }
  const points: TrackPoint[] = []
  for (const p of head.pts) {
    if (!isObj(p) || typeof p.id !== 'string' || !/^[a-z][a-z0-9_]{0,23}$/.test(p.id) || points.some(q => q.id === p.id)) return null
    const every = int(p.every, 1, 60)
    if (every === null || !Array.isArray(p.gone) || p.gone.length % 2) return null
    const n = Math.ceil(frames / every)
    const xs = read(n), ys = xs && read(n)
    if (!xs || !ys) return null
    const at: TrackPoint['at'] = xs.map((x, k) => ({ x, y: ys[k]! }))
    for (let k = 0; k < p.gone.length; k += 2) {
      const from = int(p.gone[k], 0, n - 1), count = int(p.gone[k + 1], 1, n)
      if (from === null || count === null) return null
      for (let q = from; q < Math.min(n, from + count); q++) at[q] = null
    }
    points.push({ id: p.id, every, at })
  }
  if (i !== b.length) return null
  const longest = (frames / hz) * 1000 + 1000
  const reps: TrackRep[] = []
  for (const r of head.reps) {
    if (!Array.isArray(r) || r.length < 7) return null
    const v = r.slice(0, 6).map(x => int(x, -1, longest)), mean = int(r[6], 0, 20000)
    if (mean === null || v.some(x => x === null)) return null
    const s = (k: number) => (v[k]! < 0 ? -1 : v[k]! / 1000)
    reps.push({ low: s(0), high: s(1), up0: s(2), up1: s(3), down0: s(4), down1: s(5), mean: mean / 1000 })
  }
  return { hz, frames, points, reps }
}

/** Where a point is at `t` seconds of the track, between two of its places when it has to be. */
export function placeAt(track: Track, p: TrackPoint, t: number): { x: number; y: number } | null {
  const f = Math.max(0, (t * track.hz) / p.every)
  const i = Math.min(p.at.length - 1, Math.floor(f))
  const a = p.at[i] ?? null, b = p.at[Math.min(p.at.length - 1, i + 1)] ?? null
  if (!a || !b) return a
  const u = Math.min(1, f - i)
  return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) }
}
