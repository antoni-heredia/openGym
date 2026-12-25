import { describe, it, expect } from 'vitest'
import { createCalm, drawOrder, glowOf, halfOf, hang, MODEL, pieceOf, placeFigure, sideOfHalf, viewOf, type Joints, type Matrix, type Spot } from './figure.ts'
import { splitBody } from '../body-geometry.js'

const on = (m: Matrix, p: Spot): Spot => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })
const near = (a: Spot, b: Spot, within = 0.5) => { expect(Math.hypot(a.x - b.x, a.y - b.y), JSON.stringify([a, b])).toBeLessThan(within) }
// Seen from the front: the lifter's right on the left of the picture.
const standing: Joints = {
  head: { x: 300, y: 150 }, r_shoulder: { x: 240, y: 240 }, l_shoulder: { x: 360, y: 240 }, r_elbow: { x: 220, y: 330 }, l_elbow: { x: 380, y: 330 }, r_wrist: { x: 200, y: 420 }, l_wrist: { x: 400, y: 420 },
  r_hip: { x: 268, y: 420 }, l_hip: { x: 332, y: 420 }, r_knee: { x: 262, y: 560 }, l_knee: { x: 338, y: 560 }, r_ankle: { x: 262, y: 700 }, l_ankle: { x: 338, y: 700 },
}
const drawing = splitBody() as Record<'male' | 'female', Record<'front' | 'back', { p: Record<string, string[]> }>>

describe('hang', () => {
  it('lays a bone of the drawing on a bone of the lifter, whichever way it points', () => {
    const a = { x: 10, y: 10 }, b = { x: 10, y: 110 }
    for (const [A, B] of [[{ x: 0, y: 0 }, { x: 0, y: 50 }], [{ x: 5, y: 5 }, { x: 80, y: 5 }], [{ x: 0, y: 0 }, { x: -20, y: -90 }]] as [Spot, Spot][]) {
      const m = hang(a, b, A, B, 0.5)
      near(on(m, a), A); near(on(m, b), B)
      // Never mirrored: a drawing seen from the front stays one.
      expect(m[0] * m[3] - m[1] * m[2]).toBeGreaterThan(0)
    }
  })
})

describe('placeFigure', () => {
  for (const kind of ['male', 'female'] as const) for (const view of ['front', 'back'] as const) {
    it(`puts every joint of the ${kind} ${view} drawing on the lifter's`, () => {
      const j = view === 'front' ? standing : Object.fromEntries(Object.entries(standing).map(([k, p]) => [k.replace(/^[lr]_/, s => (s === 'l_' ? 'r_' : 'l_')), p]))
      const { at } = placeFigure(j, kind, view)!
      const m = MODEL[kind][view]
      const s = sideOfHalf('left', view), o = sideOfHalf('right', view)
      near(on(at['arm_' + s]!, m.elbow), j[s + '_elbow']!)
      near(on(at['forearm_' + s]!, m.wrist), j[s + '_wrist']!)
      near(on(at['shin_' + s]!, m.ankle), j[s + '_ankle']!)
      near(on(at['thigh_' + o]!, { x: 2 * m.mid - m.knee.x, y: m.knee.y }), j[o + '_knee']!)
      near(on(at.trunk!, { x: m.mid, y: m.shoulder.y }), { x: 300, y: 240 })
      near(on(at.trunk!, { x: m.mid, y: m.hip.y }), { x: 300, y: 420 })
      expect(on(at.head!, m.head).y).toBeLessThan(200)
    })
  }
  it('leaves out an arm it cannot see, and everything without a trunk', () => {
    const { l_wrist: _w, ...rest } = standing
    const p = placeFigure(rest, 'male', 'front')!
    expect(p.at.forearm_l).toBeUndefined()
    expect(p.at.arm_l).toBeDefined()
    expect(placeFigure({ l_shoulder: { x: 0, y: 0 } }, 'male', 'front')).toBeNull()
  })
  it('from the side the trunk keeps some width', () => {
    const side: Joints = { ...standing, r_shoulder: { x: 298, y: 240 }, l_shoulder: { x: 302, y: 240 }, r_hip: { x: 299, y: 420 }, l_hip: { x: 301, y: 420 } }
    const { at, scale } = placeFigure(side, 'male', 'front')!
    expect(at.trunk![0]).toBeCloseTo(0.55 * scale, 2)
  })
})

describe('the pieces', () => {
  it('every shape of the drawing hangs somewhere, limbs on their own side', () => {
    for (const kind of ['male', 'female'] as const) for (const view of ['front', 'back'] as const) {
      const count: Record<string, number> = {}
      for (const [slug, list] of Object.entries(drawing[kind][view].p)) for (const d of list) {
        const piece = pieceOf(slug)
        const key = piece === 'trunk' || piece === 'head' ? piece : piece + '_' + sideOfHalf(halfOf(d, MODEL[kind][view].mid), view)
        count[key] = (count[key] || 0) + 1
      }
      for (const key of drawOrder('l')) expect(count[key], `${kind} ${view} ${key}`).toBeGreaterThan(0)
      expect(count.arm_l).toBe(count.arm_r)
      expect(count.forearm_l).toBe(count.forearm_r)
      expect(count.thigh_l).toBe(count.thigh_r)
    }
  })
})

describe('viewOf', () => {
  const shown = { front: ['biceps', 'chest', 'quadriceps'], back: ['triceps', 'lats', 'gluteal'] }
  const side: Joints = { ...standing, r_shoulder: { x: 298, y: 240 }, l_shoulder: { x: 302, y: 240 } }
  it('faces as the lifter faces', () => {
    expect(viewOf(standing, {}, shown)).toBe('front')
    expect(viewOf({ ...standing, l_shoulder: standing.r_shoulder, r_shoulder: standing.l_shoulder }, {}, shown)).toBe('back')
  })
  it('from the side it shows what is worked, and does not flicker', () => {
    expect(viewOf(side, { biceps: 1 }, shown)).toBe('front')
    expect(viewOf(side, { triceps: 1 }, shown)).toBe('back')
    expect(viewOf(side, { triceps: 1 }, shown, 'front')).toBe('front')
  })
})

describe('glow and calm', () => {
  it('is brightest going up, dim at rest', () => {
    expect(glowOf(0.8)).toBe(1)
    expect(glowOf(0)).toBeCloseTo(0.22)
    expect(glowOf(-0.8)).toBeGreaterThan(glowOf(0))
    expect(glowOf(-0.8)).toBeLessThan(0.6)
  })
  it('holds a trembling joint still, follows a moving one, and forgets a lost one', () => {
    const calm = createCalm()
    let last = 0, wobble = 0
    for (let i = 0; i < 30; i++) { const p = calm({ a: { x: 100 + (i % 2 ? 2 : -2), y: 0 } }, i / 15, 200).a!; if (i > 5) wobble = Math.max(wobble, Math.abs(p.x - 100)); last = i / 15 }
    expect(wobble).toBeLessThan(1.2)
    expect(calm({ a: { x: 180, y: 0 } }, last + 0.07, 200).a!.x).toBeGreaterThan(175)
    expect(calm({}, last + 0.3, 200).a).toBeDefined()
    expect(calm({}, last + 1.5, 200).a).toBeUndefined()
  })
})
