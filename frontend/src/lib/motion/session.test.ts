import { describe, it, expect } from 'vitest'
import { createSession, isSure, type Session } from './session.ts'
import { upInPicture } from './gravity.ts'
import { benchSet, filmed, type Leg } from './synth.test-util.ts'
import type { Disc } from './track.ts'

// An 80 mm disc that is 50 px wide: 1.6 mm a pixel, in a frame whose y points down.
const PX = 50, MM = 80
const discAt = (x: number, y: number): Disc => ({ x: 360 + (x * 1000 * PX) / MM, y: 900 - (y * 1000 * PX) / MM, d: PX, area: 1960, round: 1 })

function play(s: Session, legs: Leg[], { from = 0.38, t0 = 0, turn = (d: Disc) => d } = {}) {
  let doneAt = -1
  const samples = filmed(legs, { from, seed: 3 })
  for (const p of samples) if (s.push(t0 + p.t, turn(discAt(p.x, p.y))) === 'done' && doneAt < 0) doneAt = p.t
  return doneAt
}
const still = (sec: number): Leg => ({ to: 0.38, sec })

describe('createSession', () => {
  it('waits, counts, notices the end by itself and gives the set in metres', () => {
    const s = createSession({ mm: MM })
    const legs = [still(3), ...benchSet([1, 1.1, 1.3]), still(8)]
    const at = play(s, legs)
    expect(s.phase).toBe('done')
    expect(at).toBeGreaterThan(18)
    const set = s.take()!
    expect(set.analysis.reps.length).toBe(3)
    expect(set.analysis.rom).toBeCloseTo(0.38, 1)
    expect(set.fps).toBe(30)
    expect(set.track!.reps.length).toBe(3)
    expect(isSure(set.analysis)).toBe(true)
    expect(s.phase).toBe('ready')
    expect(s.take()).toBeNull()
  })

  it('is ready for the next set at once', () => {
    const s = createSession({ mm: MM })
    play(s, [still(2), ...benchSet([1, 1]), still(7)])
    expect(s.take()!.analysis.reps.length).toBe(2)
    play(s, [still(60), ...benchSet([1, 1, 1, 1]), still(7)], { t0: 200 })
    expect(s.take()!.analysis.reps.length).toBe(4)
  })

  it('a long breath between two hard reps does not end the set', () => {
    const s = createSession({ mm: MM })
    play(s, [still(2), ...benchSet([1.5, 2.2], { breath: 3.5 }), still(7)])
    expect(s.take()!.analysis.reps.length).toBe(2)
  })

  it('ends when the disc is taken away, and when asked to', () => {
    const s = createSession({ mm: MM })
    const legs = benchSet([1, 1, 1])
    play(s, legs)
    expect(s.phase).toBe('lifting')
    for (let t = 0; t < 7; t += 0.1) s.push(20 + t, null)
    expect(s.phase).toBe('done')
    const again = createSession({ mm: MM })
    play(again, legs)
    expect(again.take()).toBeNull()
    expect(again.take(true)!.analysis.reps.length).toBe(3)
  })

  it('unhooking the bar and holding it is no set', () => {
    const s = createSession({ mm: MM })
    play(s, [{ to: 0.31, sec: 2 }, { to: 0.38, sec: 0.6 }, still(9)], { from: 0.31 })
    expect(s.phase).toBe('ready')
  })

  it('one lift alone is counted, but not sure', () => {
    const s = createSession({ mm: MM })
    play(s, [still(2), ...benchSet([2.4]), still(7)])
    const set = s.take()!
    expect(set.analysis.reps.length).toBe(1)
    expect(isSure(set.analysis)).toBe(false)
  })

  it('goes by gravity when the phone lies on its side', () => {
    const s = createSession({ mm: MM, up: { x: 1, y: 0 } })
    play(s, [still(1), ...benchSet([1, 1]), still(7)], { turn: d => ({ ...d, x: 900 - d.y, y: d.x }) })
    const set = s.take()!
    expect(set.analysis.reps.length).toBe(2)
    expect(set.analysis.reps[0]!.drift).toBeLessThan(0.02)
  })
})

describe('upInPicture', () => {
  const near = (a: { x: number; y: number }, x: number, y: number) => { expect(a.x).toBeCloseTo(x, 5); expect(a.y).toBeCloseTo(y, 5) }
  it('upright, on its side with the screen locked or turned, and upside down', () => {
    near(upInPicture(0, 9.8), 0, -1)
    near(upInPicture(9.8, 0), 1, 0)
    near(upInPicture(9.8, 0, 90), 0, -1)
    near(upInPicture(-9.8, 0, 270), 0, -1)
    near(upInPicture(0, -9.8, 0, true), 0, -1)
  })
  it('without a sensor, or lying flat, the picture is taken as upright', () => {
    near(upInPicture(null, null), 0, -1)
    near(upInPicture(0.3, 0.4), 0, -1)
  })
})
