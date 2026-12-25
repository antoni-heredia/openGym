// From where the load was to what the set was: its reps, how fast each went up, how long it took
// to come down, how far it travelled. Pure numbers in, pure numbers out; where the positions come
// from (a disc followed by the camera, a video, later the phone's own pose model) is lib/motion's
// other files' business.
//
// The rules, in the order they run:
//  1. Position and speed at every sample come from a small curve fitted to its neighbours, over
//     the real time of each frame (a phone drops frames, so counting them would be wrong). The
//     window grows with the noise of the track, so the speed stays usable.
//  2. The path is cut where it turns, with a hysteresis of 30% of a typical rep, so a sticking
//     point that sinks a little stays inside its rep.
//  3. An upward stretch of at least half a typical one is a rep. Lifting the bar out of the rack is
//     shorter than that; a dumbbell brought up from the floor starts somewhere no rep starts, so
//     the first and last ones have to begin and end where the others do.
//  4. The way up counts from the moment the load moves (MOVING m/s) to the moment it stops, and its
//     mean speed is the distance over that time: the "mean concentric velocity" of the studies.
// Up is always the effort: the disc goes on the load (the bar, a dumbbell, a machine's stack), and
// every load goes up when you work against it. So there is nothing to set per exercise.
// A rep with a hole in its track is counted but marked `doubt`; nothing is made up for it.

/** Where the load was at one moment: seconds, and metres to the right and up. */
export interface Sample { t: number; x: number; y: number }

/** A stretch of a rep, in seconds of the track. */
export interface Phase { t0: number; t1: number; mean: number; peak: number }

export interface Rep {
  /** The lowest and highest moments around the way up. */
  low: number
  high: number
  up: Phase
  /** The lowering that belongs to this rep: before it when the set starts at the top (a bench
   *  press), after it when it starts at the bottom (a deadlift). Null when it was not seen. */
  down: Phase | null
  /** Seconds still at the bottom before going up; null when nothing came down before. */
  pause: number | null
  /** Metres from the lowest to the highest point. */
  rom: number
  /** Metres the load strayed sideways on the way up. */
  drift: number
  /** Where it slowed down most on the way up, 0 to 1 of the height; null without a clear spot. */
  stick: number | null
  /** The track had a hole here: read the numbers with care. */
  doubt: boolean
}

export interface SetAnalysis {
  reps: Rep[]
  /** Where the set starts: 'top' lowers first (bench, squat), 'bottom' lifts first (deadlift). */
  start: 'top' | 'bottom' | null
  /** How much slower the last rep was than the fastest, 0 to 1; null under two reps. */
  loss: number | null
  /** The median rep's range in metres. */
  rom: number
}

export interface AnalyseOptions {
  /** 'path' follows a slanted track (a 45° leg press); the default only looks at the height. */
  axis?: 'vertical' | 'path'
  /** The shortest way up that is a rep, in metres (MIN_ROM; a body trembles more than a disc). */
  minRom?: number
  /** Where the exercise starts and rests, when that is known: a curl at the bottom, a squat at the
   *  top. Else it is read off the first rep. */
  rests?: 'top' | 'bottom'
}

/** Slower than this, in m/s, is standing still. */
export const MOVING = 0.05
/** Nothing shorter than this is a rep, in metres (a calf raise is about 8 cm). */
export const MIN_ROM = 0.045
const SPEED_NOISE = 0.012   // m/s: the smoothing window grows until the speed is this steady
const GAP_UP = 0.13         // s without a sample on the way up that makes a rep doubtful
const GAP_ANY = 0.25        // s without one anywhere else in it

export const EMPTY: SetAnalysis = { reps: [], start: null, loss: null, rom: 0 }

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
const quantile = (xs: number[], q: number): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!
}

interface Curve { p: Float64Array; v: Float64Array; noise: number }

// Position and speed at each time, from the cubic that fits the samples within `w` seconds best.
// A cubic, not a parabola: the start of a fast rep bends so quickly that a parabola has it moving
// too early, and a rep of half a second came out a tenth slower than it was.
function fitCurve(ts: Float64Array, ys: Float64Array, w: number): Curve {
  const n = ts.length
  const p = new Float64Array(n), v = new Float64Array(n)
  let sum = 0, count = 0
  let a = 0, b = 0
  for (let i = 0; i < n; i++) {
    const t0 = ts[i]!, y0 = ys[i]!
    while (t0 - ts[a]! > w) a++
    while (b < n && ts[b]! - t0 <= w) b++
    const k = b - a, left = i - a, right = b - 1 - i
    // The start and the end of a stretch have neighbours on one side only, and there a curve bends
    // after the noise: a straight line, as with few samples.
    const degree = k >= 7 && left >= 2 && right >= 2 ? 3 : k >= 5 && left >= 2 && right >= 2 ? 2 : k >= 2 ? 1 : 0
    polyfit(ts, ys, a, b, t0, y0, w, degree)
    const c0 = C[0]!, c1 = C[1]!, c2 = C[2]!, c3 = C[3]!
    p[i] = y0 + c0; v[i] = c1 / w
    if (k > degree + 1 && degree > 1) {
      let ssr = 0
      for (let j = a; j < b; j++) {
        const d = (ts[j]! - t0) / w
        const e = ys[j]! - y0 - (c0 + d * (c1 + d * (c2 + d * c3)))
        ssr += e * e
      }
      sum += ssr / (k - degree - 1); count++
    }
  }
  return { p, v, noise: count ? Math.sqrt(sum / count) : 0 }
}

// Least squares of the samples [a, b) around (t0, y0), into C, time in units of `w` so the sums
// stay tame. This runs for every sample of the set several times a second while someone lifts,
// so it works in place and leaves nothing for the garbage collector.
const C = new Float64Array(4), SUM = new Float64Array(7), M = new Float64Array(20)
function polyfit(ts: Float64Array, ys: Float64Array, a: number, b: number, t0: number, y0: number, w: number, degree: number): void {
  const m = degree + 1
  C.fill(0); SUM.fill(0)
  let r0 = 0, r1 = 0, r2 = 0, r3 = 0
  for (let j = a; j < b; j++) {
    const d = (ts[j]! - t0) / w, y = ys[j]! - y0, d2 = d * d, d3 = d2 * d
    SUM[0]!++; SUM[1]! += d; SUM[2]! += d2; SUM[3]! += d3; SUM[4]! += d2 * d2; SUM[5]! += d2 * d3; SUM[6]! += d3 * d3
    r0 += y; r1 += y * d; r2 += y * d2; r3 += y * d3
  }
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < m; c++) M[r * 5 + c] = SUM[r + c]!
    M[r * 5 + 4] = r === 0 ? r0 : r === 1 ? r1 : r === 2 ? r2 : r3
  }
  // Symmetric and positive: it can be eliminated without swapping rows.
  for (let r = 0; r < m; r++) {
    const d = M[r * 6]!
    if (d < 1e-9) { if (degree > 0) polyfit(ts, ys, a, b, t0, y0, w, degree - 1); return }
    for (let q = 0; q < m; q++) {
      if (q === r) continue
      const f = M[q * 5 + r]! / d
      if (!f) continue
      for (let c = r; c < m; c++) M[q * 5 + c]! -= f * M[r * 5 + c]!
      M[q * 5 + 4]! -= f * M[r * 5 + 4]!
    }
  }
  for (let r = 0; r < m; r++) C[r] = M[r * 5 + 4]! / M[r * 6]!
}

/** The curve with a window as wide as its noise asks for, between ±3 frames and 0.24 s. */
function curveOf(ts: Float64Array, ys: Float64Array, dt: number): Curve {
  const w0 = 3.3 * dt
  const first = fitCurve(ts, ys, w0)
  // A cubic's speed at the middle of an even window of ±w is noise · sqrt(9.4 · dt / w³) steady.
  const w = Math.min(0.24, Math.cbrt(9.4 * dt * (first.noise / SPEED_NOISE) ** 2))
  return w > w0 * 1.1 ? fitCurve(ts, ys, w) : first
}

// The turning points of `s`, alternately low and high: a direction only changes once the way back
// is longer than `h`.
function turns(s: Float64Array, h: number): { i: number; hi: boolean }[] {
  const out: { i: number; hi: boolean }[] = []
  let dir = 0, lo = 0, hi = 0
  for (let i = 1; i < s.length; i++) {
    const y = s[i]!
    if (dir >= 0 && y > s[hi]!) hi = i
    if (dir <= 0 && y < s[lo]!) lo = i
    if (dir >= 0 && s[hi]! - y >= h) { out.push({ i: hi, hi: true }); dir = -1; lo = i }
    else if (dir <= 0 && y - s[lo]! >= h) { out.push({ i: lo, hi: false }); dir = 1; hi = i }
  }
  if (dir) out.push(dir > 0 ? { i: hi, hi: true } : { i: lo, hi: false })
  return out
}

interface Swing { a: number; b: number; amp: number }
const upSwings = (s: Float64Array, ts: { i: number; hi: boolean }[]): Swing[] => {
  const out: Swing[] = []
  for (let k = 1; k < ts.length; k++) {
    const a = ts[k - 1]!, b = ts[k]!
    if (!a.hi && b.hi) out.push({ a: a.i, b: b.i, amp: s[b.i]! - s[a.i]! })
  }
  return out
}

/** Each sample's place along the direction the load moves in most, pointing up. */
function alongPath(xs: Float64Array, ys: Float64Array): { s: Float64Array; side: Float64Array } {
  const n = xs.length
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n
  let xx = 0, yy = 0, xy = 0
  for (let i = 0; i < n; i++) { const dx = xs[i]! - mx, dy = ys[i]! - my; xx += dx * dx; yy += dy * dy; xy += dx * dy }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy)
  let ux = Math.cos(a), uy = Math.sin(a)
  if (uy < 0) { ux = -ux; uy = -uy }
  return { s: xs.map((x, i) => x * ux + ys[i]! * uy), side: xs.map((x, i) => x * uy - ys[i]! * ux) }
}

/**
 * One movement from sample `a` to sample `b`, `sign` 1 up or -1 down: when it started and stopped
 * moving, to a fraction of a frame, and its speeds. The start is looked for in the first quarter
 * of the way and the end in the last, so a load that all but stops halfway up is still one lift.
 */
function phase(ts: Float64Array, c: Curve, a: number, b: number, sign: 1 | -1): Phase | null {
  const { p, v } = c
  const amp = Math.abs(p[b]! - p[a]!)
  if (b <= a || !(amp > 0)) return null
  const done = (i: number) => (sign * (p[i]! - p[a]!)) / amp
  let q1 = a; while (q1 < b && done(q1) < 0.25) q1++
  let q3 = q1; while (q3 < b && done(q3) < 0.75) q3++
  let i0 = q1; while (i0 > a && sign * v[i0]! > MOVING) i0--
  let i1 = q3; while (i1 < b && sign * v[i1]! > MOVING) i1++
  const cross = (i: number, j: number): { t: number; y: number } => {
    const vi = sign * v[i]!, vj = sign * v[j]!
    const f = i === j || (vi > MOVING) === (vj > MOVING) ? 0 : (MOVING - vi) / (vj - vi)
    return { t: ts[i]! + f * (ts[j]! - ts[i]!), y: p[i]! + f * (p[j]! - p[i]!) }
  }
  const s = cross(i0, Math.min(b, i0 + 1)), e = cross(i1, Math.max(a, i1 - 1))
  if (e.t <= s.t) return null
  let peak = 0
  for (let i = i0; i <= i1; i++) peak = Math.max(peak, sign * v[i]!)
  return { t0: s.t, t1: e.t, mean: (sign * (e.y - s.y)) / (e.t - s.t), peak }
}

// The slowest spot between two faster ones on the way up, as a share of the height.
function stickingPoint(c: Curve, a: number, b: number, mean: number): number | null {
  const { p, v } = c
  const amp = p[b]! - p[a]!
  const at = (i: number) => (p[i]! - p[a]!) / amp
  let top = -1
  for (let i = a; i <= b && at(i) <= 0.6; i++) if (top < 0 || v[i]! > v[top]!) top = i
  if (top < 0) return null
  let low = top
  for (let i = top; i <= b && at(i) <= 0.92; i++) if (v[i]! < v[low]!) low = i
  let after = 0
  for (let i = low; i <= b; i++) after = Math.max(after, v[i]!)
  return low > top && v[low]! < 0.8 * mean && after > v[low]! + Math.max(0.03, 0.25 * mean) ? at(low) : null
}

const widestGap = (ts: Float64Array, t0: number, t1: number): number => {
  let g = 0
  for (let i = 1; i < ts.length; i++) {
    if (ts[i]! <= t0) continue
    g = Math.max(g, ts[i]! - ts[i - 1]!)
    if (ts[i]! >= t1) break
  }
  return g
}

/** The set in `samples` (in time order; a moment the load was not seen simply has no sample). */
export function analyseSet(samples: Sample[], { axis = 'vertical', minRom = MIN_ROM, rests }: AnalyseOptions = {}): SetAnalysis {
  const ok = samples.filter((s, i) => Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y) && (i === 0 || s.t > samples[i - 1]!.t))
  if (ok.length < 8) return EMPTY
  const ts = Float64Array.from(ok, s => s.t), xs = Float64Array.from(ok, s => s.x), ys = Float64Array.from(ok, s => s.y)
  const steps: number[] = []
  for (let i = 1; i < ts.length; i++) steps.push(ts[i]! - ts[i - 1]!)
  const dt = median(steps)
  if (!(dt > 0)) return EMPTY
  const { s, side } = axis === 'path' ? alongPath(xs, ys) : { s: ys, side: xs }
  const c = curveOf(ts, s, dt)

  // A typical rep first (rough), then the cut with a hysteresis that fits it.
  const rough = upSwings(c.p, turns(c.p, minRom * 0.8)).map(u => u.amp).filter(a => a >= minRom)
  if (!rough.length) return EMPTY
  const typical = median(rough.filter(a => a >= 0.4 * quantile(rough, 0.75)))
  const cut = turns(c.p, 0.3 * typical)
  let ups = upSwings(c.p, cut).filter(u => u.amp >= 0.5 * typical && u.amp >= minRom)
  if (!ups.length) return EMPTY
  if (ups.length >= 3) {
    const rom = median(ups.map(u => u.amp))
    const bottom = median(ups.map(u => c.p[u.a]!)), top = median(ups.map(u => c.p[u.b]!))
    const stray = (u: Swing) => Math.abs(c.p[u.a]! - bottom) > 0.45 * rom || Math.abs(c.p[u.b]! - top) > 0.6 * rom
    while (ups.length > 1 && stray(ups[0]!)) ups = ups.slice(1)
    while (ups.length > 1 && Math.abs(c.p[ups[ups.length - 1]!.a]! - bottom) > 0.45 * rom) ups = ups.slice(0, -1)
  }

  // Lowered into the first rep, or lifted from where it lay?
  const lowerInto = (u: Swing): Swing | null => {
    const k = cut.findIndex(x => x.i === u.a)
    const from = cut[k - 1]
    return from && from.hi ? { a: from.i, b: u.a, amp: c.p[from.i]! - c.p[u.a]! } : null
  }
  const lowerFrom = (u: Swing): Swing | null => {
    const k = cut.findIndex(x => x.i === u.b)
    const to = cut[k + 1]
    return to && !to.hi ? { a: u.b, b: to.i, amp: c.p[u.b]! - c.p[to.i]! } : null
  }
  const first = ups[0]!
  const before = lowerInto(first)
  const start = rests || (before && before.amp >= 0.6 * first.amp ? 'top' as const : 'bottom' as const)

  const reps: Rep[] = []
  for (const u of ups) {
    const up = phase(ts, c, u.a, u.b, 1)
    if (!up) continue
    const into = lowerInto(u)
    const came = into && into.amp >= 0.5 * u.amp ? phase(ts, c, into.a, into.b, -1) : null
    const after = start === 'bottom' ? lowerFrom(u) : null
    const down = start === 'top' ? came : after && after.amp >= 0.5 * u.amp ? phase(ts, c, after.a, after.b, -1) : null
    let drift = 0
    const x0 = side[u.a]!
    for (let i = u.a; i <= u.b; i++) drift = Math.max(drift, Math.abs(side[i]! - x0))
    const from = down && start === 'top' ? down.t0 : ts[u.a]!
    reps.push({
      low: ts[u.a]!, high: ts[u.b]!, up, down,
      pause: came ? Math.max(0, up.t0 - came.t1) : null,
      rom: u.amp, drift, stick: stickingPoint(c, u.a, u.b, up.mean),
      doubt: widestGap(ts, up.t0, up.t1) > Math.max(GAP_UP, 3.2 * dt) || widestGap(ts, from, up.t1) > Math.max(GAP_ANY, 5 * dt),
    })
  }
  if (!reps.length) return EMPTY
  return { reps, start, loss: lossOf(reps.map(r => r.up.mean)), rom: median(reps.map(r => r.rom)) }
}

/** `a` without its last rep when that never came down, in a lift that rests at the bottom: a hand
 *  going up to the phone, not a curl. */
export function closed(a: SetAnalysis): SetAnalysis {
  const last = a.reps[a.reps.length - 1]
  if (a.start !== 'bottom' || a.reps.length < 2 || !last || last.down) return a
  const reps = a.reps.slice(0, -1)
  return { ...a, reps, loss: lossOf(reps.map(r => r.up.mean)), rom: median(reps.map(r => r.rom)) }
}

/** How much slower the last of `speeds` was than the fastest, 0 to 1; null under two. */
export function lossOf(speeds: number[]): number | null {
  if (speeds.length < 2) return null
  const best = Math.max(...speeds)
  return best > 0 ? Math.max(0, (best - speeds[speeds.length - 1]!) / best) : null
}
