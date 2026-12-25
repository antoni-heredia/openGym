import { describe, it, expect } from 'vitest'
import { analyseSet } from './reps.ts'
import { decodeTrack, encodeTrack, isTrack, onClock, placeAt, trackOf, type Track } from './codec.ts'
import { benchSet, filmed, seeded } from './synth.test-util.ts'
import { sniffKind } from '../media-sniff.js'

const samples = filmed(benchSet([1, 1.1, 1.4]), { from: 0.38, holes: [[6.9, 7.3]] })
const track = trackOf([{ id: 'bar', samples }], analyseSet(samples).reps)!

describe('the movement file', () => {
  it('comes back as it went in', () => {
    const back = decodeTrack(encodeTrack(track))!
    expect(back.points).toEqual(track.points)
    expect(back.frames).toBe(track.frames)
    expect(back.reps.length).toBe(3)
    back.reps.forEach((r, i) => {
      expect(r.up0).toBeCloseTo(track.reps[i]!.up0, 2)
      expect(r.mean).toBeCloseTo(track.reps[i]!.mean, 2)
    })
  })
  it('is small: a bar for 40 seconds is under 3.5 KB', () => {
    const long = filmed(benchSet(Array.from({ length: 11 }, () => 1.2)), { from: 0.38 })
    const t = trackOf([{ id: 'bar', samples: long }], analyseSet(long).reps)!
    expect(t.frames / t.hz).toBeGreaterThan(38)
    expect(encodeTrack(t).length).toBeLessThan(3500)
  })
  it('starts at the bottom and keeps the hole a hole', () => {
    const at = track.points[0]!.at
    expect(Math.min(...at.filter(p => p).map(p => p!.y))).toBe(0)
    expect(at.filter(p => !p).length).toBeGreaterThan(5)
  })
  it('carries a body as it carries a bar', () => {
    const every = 2, n = Math.ceil(track.frames / every)
    const wrist = { id: 'l_wrist', every, at: Array.from({ length: n }, (_, i) => (i % 7 === 0 ? null : { x: i, y: -3 * i })) }
    const t: Track = { ...track, points: [...track.points, wrist] }
    expect(decodeTrack(encodeTrack(t))!.points[1]).toEqual(wrist)
  })
  it('is known by its first bytes, as the media store and the server tell files', () => {
    const b = encodeTrack(track)
    expect(isTrack(b)).toBe(true)
    expect(sniffKind(b.subarray(0, 64))).toMatchObject({ kind: 'motion', mime: 'application/vnd.opengym.motion' })
  })
  it('takes nothing broken, and never throws or hangs on it', () => {
    const good = encodeTrack(track)
    expect(decodeTrack(new Uint8Array(0))).toBeNull()
    expect(decodeTrack(good.subarray(0, good.length - 1))).toBeNull()
    expect(decodeTrack(new Uint8Array([...good, 0]))).toBeNull()
    const rnd = seeded(5)
    for (let k = 0; k < 400; k++) {
      const b = good.slice()
      for (let n = 0; n < 3; n++) b[Math.floor(rnd() * (k % 2 ? 260 : b.length))] = Math.floor(rnd() * 256)
      const t = decodeTrack(b)
      if (t) expect(t.points[0]!.at.length).toBe(Math.ceil(t.frames / t.points[0]!.every))
    }
  })
})

describe('onClock and placeAt', () => {
  it('reads between two samples, and not across a hole', () => {
    const at = onClock([{ t: 0, x: 0, y: 0 }, { t: 0.1, x: 0, y: 0.1 }, { t: 0.6, x: 0, y: 0.6 }, { t: 0.65, x: 0, y: 0.65 }], 0, 14, 20)
    expect(at[1]).toEqual({ x: 0, y: 50 })
    expect(at[7]).toBeNull()
    expect(at[13]).toEqual({ x: 0, y: 650 })
  })
  it('gives the place at any moment', () => {
    const t: Track = { hz: 10, frames: 3, reps: [], points: [{ id: 'bar', every: 1, at: [{ x: 0, y: 0 }, { x: 0, y: 100 }, null] }] }
    expect(placeAt(t, t.points[0]!, 0.05)).toEqual({ x: 0, y: 50 })
    expect(placeAt(t, t.points[0]!, 0.15)).toEqual({ x: 0, y: 100 })
    expect(placeAt(t, t.points[0]!, 9)).toBeNull()
  })
})
