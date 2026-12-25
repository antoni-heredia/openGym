import { describe, it, expect } from 'vitest'
import { analyseSet } from './reps.ts'
import { createSession, isSure } from './session.ts'
import { angleOf, bodyFirst, bodyOf, clearerSide, restsAt, figureOf, JOINTS, leadOf, leadPoint, leanOf, nextSquare, poseFrom, sideOn, trunkMm, trunkOf, wholeFrame, type Joint, type Pose, type Seen } from './body.ts'
import { trackOf, encodeTrack, decodeTrack } from './codec.ts'
import { gauss, seeded } from './synth.test-util.ts'
import { EXDB } from '../exercises-data.js'

const UP = { x: 0, y: -1 }
const rad = (d: number) => (d * Math.PI) / 180

/** A lifter in pixels (trunk 200): the elbow bent to `elbow`, the trunk leaning `lean` degrees. */
function lifter({ elbow = 170, lean = 0, front = false, x = 360, scale = 1, noise = 0, rnd = (() => 0.5) as () => number } = {}): Pose {
  const hip = { x, y: 760 }, L = (n: number) => n * scale
  const sh = { x: hip.x + L(200) * Math.sin(rad(lean)), y: hip.y - L(200) * Math.cos(rad(lean)) }
  const wide = front ? L(80) : L(12)
  const joint = (px: number, py: number, c = 0.6): Joint => ({ x: px + noise * gauss(rnd), y: py + noise * gauss(rnd), c })
  const arm = (dx: number, c: number) => {
    const el = { x: sh.x + dx, y: sh.y + L(130) }
    // The forearm folds up in front of the body; seen from the front only its height shows.
    const a = rad(180 - elbow)
    return [joint(sh.x + dx, sh.y, c), joint(el.x, el.y, c), joint(el.x + (front ? 0 : L(110) * Math.sin(a)), el.y + L(110) * Math.cos(a), c)]
  }
  const [ls, le, lw] = arm(wide, 0.7), [rs, re, rw] = arm(-wide, 0.45)
  const map: Record<string, Joint> = {
    nose: joint(sh.x + 10, sh.y - 60), l_shoulder: ls!, l_elbow: le!, l_wrist: lw!, r_shoulder: rs!, r_elbow: re!, r_wrist: rw!,
    l_hip: joint(hip.x + wide * 0.6, hip.y), r_hip: joint(hip.x - wide * 0.6, hip.y), l_knee: joint(hip.x + wide * 0.6, hip.y + L(190)), r_knee: joint(hip.x - wide * 0.6, hip.y + L(190)),
    l_ankle: joint(hip.x + wide * 0.6, hip.y + L(380)), r_ankle: joint(hip.x - wide * 0.6, hip.y + L(380)),
  }
  return JOINTS.map(id => map[id] || joint(sh.x + 8, sh.y - 64, 0.4))
}
/** Curls: `ups` seconds each, folding to 45°, at 15 poses a second, with the model's trembling. */
function curls(ups: number[], { front = false, swing = 0, seed = 1, after = 7, walk = false, reach = false } = {}): Seen[] {
  const rnd = seeded(seed), out: Seen[] = []
  let t = 0
  const say = (sec: number, f: (u: number) => Parameters<typeof lifter>[0]) => { for (let k = 0; k < sec * 15; k++) { out.push({ t, pose: lifter({ front, noise: 3, rnd, ...f(k / (sec * 15)) }) }); t += 1 / 15 } }
  const ease = (u: number) => u * u * (3 - 2 * u)
  say(2, () => ({}))
  for (const up of ups) {
    say(up, u => ({ elbow: 170 - 125 * ease(u), lean: -swing * Math.sin(Math.PI * u) }))
    say(0.3, () => ({ elbow: 45 }))
    say(1.4, u => ({ elbow: 45 + 125 * ease(u) }))
    say(0.5, () => ({}))
  }
  // The hand goes up to the phone and stays there, creeping higher.
  if (reach) { say(1, u => ({ elbow: 170 - 120 * ease(u) })); say(12, u => ({ elbow: 50 - 25 * u })) }
  if (walk) say(3, u => ({ scale: 1 + u, x: 360 + 150 * Math.sin(8 * u), elbow: 150 + 20 * Math.sin(20 * u) }))
  say(after, () => ({ scale: walk ? 2 : 1 }))
  return out
}
const CURL = { n: 'dumbbell hammer curl v. 2', bp: 'upper arms', eq: 'dumbbell', tg: 'biceps' }
const lead = leadOf(CURL)!
function measure(seen: Seen[]) {
  const mm = trunkMm(180), s = createSession({ mm, body: true, rests: restsAt(CURL, lead) })
  const side = clearerSide(seen.slice(0, 20).map(p => p.pose), lead)
  let endedAt = -1
  for (const p of seen) if (s.push(p.t, leadPoint(p.pose, lead, side, UP, mm)) === 'done' && endedAt < 0) endedAt = p.t
  return { set: s.take(), side, endedAt }
}

describe('a curl by the body', () => {
  for (const front of [false, true]) {
    it(`counts and times it from ${front ? 'the front' : 'the side'}`, () => {
      for (let seed = 1; seed <= 8; seed++) {
        const { set } = measure(curls([1, 1, 1.2, 1.6, 2], { front, seed }))
        expect(set!.analysis.reps.length).toBe(5)
        expect(isSure(set!.analysis, true)).toBe(true)
        const ups = set!.analysis.reps.map(r => r.up.t1 - r.up.t0)
        // Fifteen looks a second and a trembling hand: a rep twice as slow is seen to be slower,
        // not how much. That is why the screen says ≈ by the body, and what the disc is for.
        expect(ups[4]!).toBeGreaterThan(ups[0]! * 1.15)
        expect(set!.analysis.loss!).toBeGreaterThan(0.2)
      }
    })
  }
  it('gives the elbow and the swing from the side, and neither from the front', () => {
    const seen = curls([1, 1, 1], { swing: 15 })
    const { set, side } = measure(seen)
    for (const r of bodyOf(seen, set!.analysis.reps, lead, side, UP)) {
      expect(Math.abs(r.min! - 45)).toBeLessThan(10)
      expect(r.max!).toBeGreaterThan(155)
      expect(Math.abs(r.swing! - 15)).toBeLessThan(6)
    }
    const calm = curls([1, 1, 1]), quiet = measure(calm)
    for (const r of bodyOf(calm, quiet.set!.analysis.reps, lead, quiet.side, UP)) expect(r.swing!).toBeLessThan(6)
    const front = curls([1, 1, 1], { front: true }), f = measure(front)
    expect(bodyOf(front, f.set!.analysis.reps, lead, f.side, UP)[0]).toEqual({ min: null, max: null, swing: null })
  })
  it('walking up to the phone afterwards adds no rep', () => {
    for (let seed = 1; seed <= 6; seed++) expect(measure(curls([1, 1, 1, 1], { walk: true, seed })).set!.analysis.reps.length).toBe(4)
  })
  it('a hand held up to the phone after the last rep neither counts nor keeps the set open', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const seen = curls(Array.from({ length: 10 }, () => 0.9), { reach: true, seed })
      const { set, endedAt } = measure(seen)
      expect(set!.analysis.reps.length).toBe(10)
      expect(endedAt).toBeGreaterThan(0)
      expect(endedAt).toBeLessThan(2 + 10 * 3.1 + 1 + 6.5)
    }
  })
  it('says how long until it ends by itself', () => {
    const mm = trunkMm(180), s = createSession({ mm, body: true, rests: 'bottom' })
    let last = 0
    for (const p of curls([1, 1, 1], { after: 2 })) { s.push(p.t, leadPoint(p.pose, lead, 'l', UP, mm)); last = p.t }
    expect(s.phase).toBe('lifting')
    expect(s.endsIn(last)).toBeGreaterThan(1)
    expect(s.endsIn(last)).toBeLessThan(5)
    expect(s.endsIn(last + 1)).toBeCloseTo(s.endsIn(last) - 1, 5)
  })
  it('standing there is no set', () => {
    expect(measure(curls([], { after: 30 })).set).toBeNull()
  })
  it('its figure goes into the same file as a bar, and comes out again', () => {
    const seen = curls([1, 1, 1])
    const { set, side } = measure(seen)
    const points = figureOf(seen, lead, side, UP, set!.mmPerPx).map(p => ({ ...p, every: 2 }))
    expect(points[0]!.id).toBe(side + '_wrist')
    const track = trackOf(points, set!.analysis.reps)!
    const bytes = encodeTrack(track)
    expect(bytes.length).toBeLessThan(12000)
    expect(decodeTrack(bytes)!.points.map(p => p.id).sort()).toEqual(['head', 'l_ankle', 'l_elbow', 'l_hip', 'l_knee', 'l_shoulder', 'l_wrist', 'r_ankle', 'r_elbow', 'r_hip', 'r_knee', 'r_shoulder', 'r_wrist'])
    const y = (id: string) => track.points.find(p => p.id === id)!.at[5]!.y
    expect(y('head')).toBeGreaterThan(y('l_hip'))
    expect(y('l_hip')).toBeGreaterThan(y('l_ankle'))
  })
})

describe('the body in a frame', () => {
  it('knows its trunk, its lean, its angles and the side it is seen from', () => {
    const p = lifter({ elbow: 90, lean: 20 })
    expect(trunkOf(p)!).toBeCloseTo(200, 0)
    expect(leanOf(p, UP)!).toBeCloseTo(20, 0)
    expect(angleOf(p, 'elbow', 'l')!).toBeCloseTo(90, 0)
    expect(sideOn(p)).toBe(true)
    expect(sideOn(lifter({ front: true }))).toBe(false)
    expect(clearerSide([p], lead)).toBe('l')
  })
  it('looks at the lifter closely, and at everything when it has lost them', () => {
    expect(wholeFrame(720, 1280)).toEqual({ x: -280, y: 0, side: 1280 })
    const s = nextSquare(lifter({ scale: 0.6 }), 720, 1280)
    expect(s.side).toBeLessThan(800)
    expect(nextSquare(lifter({ scale: 0.6, x: 368 }), 720, 1280, s)).toBe(s)
    expect(nextSquare(lifter().map(j => ({ ...j, c: 0 })), 720, 1280, s)).toEqual(wholeFrame(720, 1280))
  })
  it('puts the model’s answer back on the frame', () => {
    const p = poseFrom(new Float32Array(51).fill(0.5), { x: 100, y: 200, side: 400 })
    expect(p[0]).toEqual({ x: 300, y: 400, c: 0.5 })
  })
})

describe('leadOf', () => {
  const ex = (id: string) => (EXDB as { id: string; n: string; tg: string; bp: string; eq: string }[]).find(e => e.id === id)
  const of = (id: string) => leadOf(ex(id))
  it('knows what counts a rep of the lifts people do', () => {
    expect(of('0312')).toEqual({ by: 'height', joint: 'wrist', sign: 1, angle: 'elbow' })      // hammer curl
    expect(of('0334')).toMatchObject({ joint: 'wrist', sign: 1, angle: 'shoulder' })           // lateral raise
    expect(of('0405')).toMatchObject({ joint: 'wrist', sign: 1 })                              // shoulder press
    expect(of('0241')).toMatchObject({ joint: 'wrist', sign: -1 })                             // pushdown
    expect(of('0194')).toMatchObject({ joint: 'wrist', sign: 1 })                              // overhead extension
    expect(of('0150')).toMatchObject({ joint: 'wrist', sign: -1 })                             // pulldown
    expect(of('0043')).toMatchObject({ joint: 'shoulder', sign: 1, angle: 'knee' })            // squat
    expect(of('0032')).toMatchObject({ joint: 'shoulder', sign: 1, angle: 'hip' })             // deadlift
    expect(of('0652')).toMatchObject({ joint: 'shoulder', sign: 1, angle: 'elbow' })           // pull-up
    expect(of('0571')).toEqual({ by: 'angle', angle: 'elbow', sign: -1 })                      // row
    expect(of('0585')).toEqual({ by: 'angle', angle: 'knee', sign: 1 })                        // leg extension
    expect(of('0599')).toEqual({ by: 'angle', angle: 'knee', sign: -1 })                       // leg curl
    expect(of('0739')).toBeNull()                                                              // leg press
    expect(leadOf(null)).toBeNull()
  })
  it('knows where a lift rests: a curl at the bottom, a squat at the top', () => {
    const rests = (id: string) => restsAt(ex(id), of(id))
    expect(rests('0312')).toBe('bottom')
    expect(rests('0032')).toBe('bottom')
    expect(rests('0652')).toBe('bottom')
    expect(rests('0043')).toBe('top')
    expect(rests('0025')).toBe('top')
    expect(rests('0405')).toBeUndefined()
  })
  it('opens with the body for a curl and a squat, and with the disc for a bench press', () => {
    const first = (id: string) => bodyFirst(ex(id))
    expect(first('0312')).toBe(true)
    expect(first('0043')).toBe(true)
    expect(first('0025')).toBe(false)
    expect(first('0739')).toBe(false)
  })
  it('a row counts by its angle', () => {
    const row = leadOf({ n: 'seated row', tg: 'upper back' })!, mm = trunkMm(172)
    const seen = curls([1, 1, 1])
    const pts = seen.map(s => ({ t: s.t, p: leadPoint(s.pose, row, 'l', UP, mm)! }))
    expect(analyseSet(pts.map(({ t, p }) => ({ t, x: 0, y: (-p.y * mm) / p.d / 1000 })), { minRom: 0.1 }).reps.length).toBe(3)
  })
})
