// One set after another in front of the camera: what the disc's places add up to while they come
// in. It waits, notices that a set has begun (there is a rep), counts it, notices that it is over
// (the load has been still, or gone, for a few seconds) and hands it out. Nobody presses anything.
//
// Pure, on the clock of the frames, so a recorded video and the tests go through the same thing.
import { analyseSet, EMPTY, type AnalyseOptions, type Sample, type SetAnalysis } from './reps.ts'
import { trackOf, type Track } from './codec.ts'
import type { Disc } from './track.ts'

/** Which way is up in the frame, as a unit vector (the frame's y points down). */
export interface Up { x: number; y: number }
export const UPRIGHT: Up = { x: 0, y: -1 }

export type SessionPhase = 'ready' | 'lifting' | 'done'
export interface MeasuredSet { analysis: SetAnalysis; track: Track | null; samples: Sample[]; fps: number }

const EVERY = 0.12         // s between two looks at the whole set, and a little more as it gets long
const PER_SAMPLE = 1 / 15000
const STILL = 5            // s without moving that end a set: longer than a breath between hard reps
const GONE = 6             // s out of sight that end it too
const STILL_ROOM = 0.03    // m the load may wander while it is still
const BEFORE = 12          // s kept from before the first rep
const LONGEST = 300        // s: a set that never ends is handed out anyway
const LIFT_OFF = 0.15      // m
const SCALE_FRAMES = 45    // how many frames the disc's size is taken from

export interface SessionOptions extends AnalyseOptions {
  /** The disc's real width in millimetres. */
  mm: number
  up?: Up
}

interface Spot { t: number; x: number; y: number }

export interface Session {
  readonly phase: SessionPhase
  readonly analysis: SetAnalysis
  /** Millimetres to a pixel of the frame, or null before the disc was seen. */
  readonly mmPerPx: number | null
  push(t: number, disc: Disc | null): SessionPhase
  /** The set that has ended (or, with `now`, the one going on), and back to waiting. */
  take(now?: boolean): MeasuredSet | null
  setUp(up: Up): void
}

const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]! }

export function createSession({ mm, axis = 'vertical', up = UPRIGHT }: SessionOptions): Session {
  let phase: SessionPhase = 'ready'
  let spots: Spot[] = []
  let sizes: number[] = []
  let analysis: SetAnalysis = EMPTY
  let looked = -Infinity, seenAt = -Infinity
  let dir = up

  const scale = () => (sizes.length ? mm / median(sizes) : null)
  const metres = (): Sample[] => {
    const k = (scale() || 0) / 1000
    // `dir` is up; to the right of it is its clockwise neighbour on a screen whose y points down.
    return spots.map(s => ({ t: s.t, x: k * (s.x * -dir.y + s.y * dir.x), y: k * (s.x * dir.x + s.y * dir.y) }))
  }
  const still = (now: number, k: number): boolean => {
    if (!spots.length || now - spots[0]!.t < STILL) return false
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (let i = spots.length - 1; i >= 0 && now - spots[i]!.t <= STILL; i--) {
      const s = spots[i]!
      x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y)
    }
    return x1 >= x0 && Math.hypot(x1 - x0, y1 - y0) * k <= STILL_ROOM
  }

  return {
    get phase() { return phase },
    get analysis() { return analysis },
    get mmPerPx() { return scale() },
    setUp(v) { dir = v },
    push(t, disc) {
      if (phase === 'done') return phase
      if (disc) {
        // Its size is read while it hangs still: moving, it smears, and a smear is wider.
        const last = spots[spots.length - 1]
        const slow = !last || Math.hypot(disc.x - last.x, disc.y - last.y) < disc.d * 0.03
        if (phase === 'ready' && (slow || !sizes.length)) { sizes.push(disc.d); if (sizes.length > SCALE_FRAMES) sizes.shift() }
        if (!last || t > last.t) spots.push({ t, x: disc.x, y: disc.y })
        seenAt = t
      }
      if (t - looked < EVERY + spots.length * PER_SAMPLE || !spots.length) return phase
      looked = t
      if (phase === 'ready') {
        const from = t - BEFORE
        if (spots[0]!.t < from) spots = spots.filter(s => s.t >= from)
      }
      analysis = analyseSet(metres(), { axis })
      if (analysis.reps.length) phase = 'lifting'
      const k = (scale() || 0) / 1000
      if (phase === 'lifting' && (still(t, k) || t - seenAt > GONE || t - (spots[0]?.t ?? t) > LONGEST)) {
        // One short lift and then nothing is the bar coming off its hooks, not a set.
        phase = analysis.reps.length === 1 && analysis.rom < LIFT_OFF ? 'ready' : 'done'
        if (phase === 'ready') { spots = spots.slice(-1); analysis = EMPTY }
      }
      return phase
    },
    take(now = false) {
      if (phase !== 'done' && !(now && analysis.reps.length)) return null
      const samples = metres()
      const steps = samples.slice(1).map((s, i) => s.t - samples[i]!.t)
      const set: MeasuredSet = { analysis, track: trackOf(samples, analysis.reps), samples, fps: steps.length ? Math.round(1 / median(steps)) : 0 }
      phase = 'ready'; spots = []; analysis = EMPTY; looked = -Infinity
      return set
    },
  }
}

/**
 * Whether a set can be kept without asking: two reps are a set. One alone may be a heavy single, or
 * someone loading the bar or taking the disc off, so that one waits for a yes.
 */
export const isSure = (a: SetAnalysis): boolean => a.reps.length >= 2 && a.reps.filter(r => r.drift > r.rom).length < a.reps.length / 2
