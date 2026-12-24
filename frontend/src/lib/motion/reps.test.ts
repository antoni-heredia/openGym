import { describe, it, expect } from 'vitest'
import { analyseSet, lossOf } from './reps.ts'
import { benchSet, filmed, trueMean, type Leg } from './synth.test-util.ts'

const ROM = 0.38
// How far off a rep's speed may be, at 30 and at 60 frames a second. A light, fast rep is over in
// some 18 frames at 30, so 60 is worth having for it.
const SETS: [string, number[], Record<number, number>][] = [
  ['heavy, slowing down', [1.0, 1.05, 1.15, 1.3, 1.6, 2.2], { 30: 0.06, 60: 0.05 }],
  ['light and fast', [0.6, 0.6, 0.62, 0.65, 0.65, 0.7, 0.75, 0.8], { 30: 0.09, 60: 0.06 }],
]

describe('analyseSet', () => {
  for (const [name, ups, off] of SETS) {
    for (const fps of [30, 60]) {
      it(`${name} at ${fps} fps: every rep, its speed and its range`, () => {
        const legs = benchSet(ups, { rom: ROM })
        for (let seed = 1; seed <= 12; seed++) {
          const a = analyseSet(filmed(legs, { from: ROM, fps, seed }))
          expect(a.reps.length).toBe(ups.length)
          expect(a.start).toBe('top')
          a.reps.forEach((r, i) => {
            const real = trueMean(legs, ROM, 3 + i * 4)
            expect(Math.abs(r.up.mean - real) / real, `rep ${i + 1} seed ${seed}: ${r.up.mean} for ${real}`).toBeLessThan(off[fps]!)
            expect(Math.abs(r.rom - ROM)).toBeLessThan(0.01)
            expect(r.doubt).toBe(false)
          })
        }
      })
    }
  }

  it('times the lowering and the pause', () => {
    const a = analyseSet(filmed(benchSet([1, 1, 1], { down: 2, pause: 1 }), { from: ROM, noise: 0.0008 }))
    for (const r of a.reps) {
      expect(r.down!.t1 - r.down!.t0).toBeGreaterThan(1.5)
      expect(r.down!.t1 - r.down!.t0).toBeLessThan(2.05)
      expect(r.pause!).toBeGreaterThan(0.95)
      expect(r.pause!).toBeLessThan(1.6)
    }
  })

  it('a grinding rep that sinks a little halfway is one rep, with its sticking point', () => {
    const legs: Leg[] = [{ to: 0.4, sec: 1 }, { to: 0, sec: 1.5 }, { to: 0.2, sec: 0.7 }, { to: 0.18, sec: 0.8 }, { to: 0.4, sec: 1.1 }, { to: 0.4, sec: 2 }]
    const a = analyseSet(filmed(legs, { from: 0.4 }))
    expect(a.reps.length).toBe(1)
    expect(a.reps[0]!.stick!).toBeGreaterThan(0.35)
    expect(a.reps[0]!.stick!).toBeLessThan(0.6)
  })

  it('leaves out taking the bar from the rack and putting it back', () => {
    const legs: Leg[] = [
      { to: 0.33, sec: 1.5 }, { to: 0.38, sec: 0.5 }, { to: 0.38, sec: 0.8, x: 0.15 },
      ...benchSet([1, 1.1, 1.2]).slice(1, -1),
      { to: 0.4, sec: 0.6, x: 0 }, { to: 0.33, sec: 0.4 }, { to: 0.33, sec: 2 },
    ]
    expect(analyseSet(filmed(legs, { from: 0.33 })).reps.length).toBe(3)
  })

  it('leaves out bringing the dumbbells up from the floor and down again', () => {
    const legs: Leg[] = [
      { to: -0.5, sec: 1 }, { to: 0.35, sec: 1.2 }, { to: 0.35, sec: 1 },
      ...benchSet([0.8, 0.9, 0.9, 1], { rom: 0.35 }).slice(1, -1),
      { to: -0.5, sec: 1 }, { to: -0.5, sec: 1 },
    ]
    const a = analyseSet(filmed(legs, { from: -0.5 }))
    expect(a.reps.length).toBe(4)
    expect(a.start).toBe('top')
  })

  it('a deadlift starts at the bottom, and each lowering belongs to the lift before it', () => {
    const legs: Leg[] = [{ to: 0, sec: 1.5 }]
    for (const up of [0.9, 1, 1.2]) legs.push({ to: 0.5, sec: up }, { to: 0.5, sec: 0.5 }, { to: 0, sec: 1 }, { to: 0, sec: 1 })
    const a = analyseSet(filmed(legs))
    expect(a.reps.length).toBe(3)
    expect(a.start).toBe('bottom')
    expect(a.reps[0]!.pause).toBeNull()
    expect(a.reps[0]!.down!.t0).toBeGreaterThan(a.reps[0]!.up.t1)
    expect(a.reps[1]!.pause!).toBeGreaterThan(0.8)
  })

  it('counts a calf raise of 8 cm', () => {
    const legs = benchSet([0.6, 0.6, 0.6, 0.6, 0.6], { rom: 0.08, down: 0.8, stick: 0 })
    expect(analyseSet(filmed(legs, { from: 0.08 })).reps.length).toBe(5)
  })

  it('follows a slanted leg press along its rail', () => {
    const legs = benchSet([1, 1, 1], { rom: 0.4, stick: 0 })
    const k = Math.SQRT1_2
    const tilted = filmed(legs, { from: 0.4 }).map(s => ({ t: s.t, x: s.y * k, y: s.y * k }))
    const a = analyseSet(tilted, { axis: 'path' })
    expect(a.reps.length).toBe(3)
    expect(a.rom).toBeCloseTo(0.4, 1)
  })

  it('a half rep at the end is there, and shorter', () => {
    const legs = benchSet([1, 1, 1])
    legs.splice(-1, 1, { to: 0, sec: 1.5 }, { to: 0.24, sec: 1.5 }, { to: 0, sec: 1 }, { to: 0, sec: 1 })
    const a = analyseSet(filmed(legs, { from: ROM }))
    expect(a.reps.length).toBe(4)
    expect(a.reps[3]!.rom).toBeLessThan(0.7 * a.rom)
  })

  it('marks only the rep someone walked in front of', () => {
    const legs = benchSet([1, 1, 1])
    const a = analyseSet(filmed(legs, { from: ROM, holes: [[6.9, 7.25]] }))
    expect(a.reps.map(r => r.doubt)).toEqual([false, true, false])
  })

  it('says nothing about a load that stays put, noise or not', () => {
    expect(analyseSet(filmed([{ to: 0, sec: 20 }], { noise: 0.004 })).reps).toEqual([])
    expect(analyseSet([]).reps).toEqual([])
    expect(analyseSet([{ t: 0, x: 0, y: NaN }]).reps).toEqual([])
  })

  it('keeps counting on a noisy track', () => {
    for (let seed = 1; seed <= 10; seed++) {
      expect(analyseSet(filmed(benchSet([1, 1.1, 1.2, 1.4]), { from: ROM, noise: 0.004, seed })).reps.length).toBe(4)
    }
  })
})

describe('lossOf', () => {
  it('compares the last rep with the fastest', () => {
    expect(lossOf([0.4, 0.5, 0.3])).toBeCloseTo(0.4)
    expect(lossOf([0.4])).toBeNull()
    expect(lossOf([0.3, 0.4])).toBe(0)
  })
})
