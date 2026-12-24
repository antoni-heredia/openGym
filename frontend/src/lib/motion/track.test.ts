import { describe, it, expect } from 'vitest'
import { pickDisc, createTracker, toHsv, type Picked, type Reader } from './track.ts'
import { seeded, gauss } from './synth.test-util.ts'

type RGB = [number, number, number]
const GREEN: RGB = [120, 235, 40]
interface Shape { x: number; y: number; rx: number; ry?: number; rgb: RGB; box?: boolean }

/** A painted gym: a grey wall, whatever shapes, soft edges (4×4 samples a pixel) and sensor noise. */
function scene(w: number, h: number, shapes: Shape[], { noise = 4, light = 1, seed = 1 } = {}): Reader {
  const rnd = seeded(seed)
  return (x0, y0, sw, sh, ow, oh) => {
    const data = new Uint8ClampedArray(ow * oh * 4)
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) {
      const c = [0, 0, 0]
      for (let a = 0; a < 16; a++) {
        const x = x0 + ((i + (a % 4) / 4 + 0.125) * sw) / ow - 0.5, y = y0 + ((j + Math.floor(a / 4) / 4 + 0.125) * sh) / oh - 0.5
        let rgb: RGB = [105 + (x % 50) / 5, 104, 98]
        for (const s of shapes) {
          const dx = (x - s.x) / s.rx, dy = (y - s.y) / (s.ry ?? s.rx)
          if (s.box ? Math.abs(dx) <= 1 && Math.abs(dy) <= 1 : dx * dx + dy * dy <= 1) rgb = s.rgb
        }
        for (let k = 0; k < 3; k++) c[k]! += (rgb[k]! * light) / 16
      }
      const o = (j * ow + i) * 4
      for (let k = 0; k < 3; k++) data[o + k] = c[k]! + noise * gauss(rnd)
      data[o + 3] = 255
    }
    return { data, width: ow, height: oh }
  }
}
const F = { width: 720, height: 1280 }
const disc = (x: number, y: number, r = 25): Shape => ({ x, y, rx: r, rgb: GREEN })
const picked = (r: Picked | string): Picked => { if (typeof r === 'string') throw new Error(r); return r }

describe('toHsv', () => {
  it('reads the plain colours', () => {
    expect(toHsv(255, 0, 0).h).toBe(0)
    expect(toHsv(0, 255, 0).h).toBe(120)
    expect(toHsv(0, 0, 255).h).toBe(240)
    expect(toHsv(80, 80, 80).s).toBe(0)
  })
})

describe('pickDisc', { timeout: 30000 }, () => {
  it('finds the disc under a tap that is off its centre, with its size', () => {
    const p = picked(pickDisc(scene(720, 1280, [disc(300.4, 611.7)]), F, 310, 600))
    expect(p.disc.x).toBeCloseTo(300.4, 0)
    expect(p.disc.y).toBeCloseTo(611.7, 0)
    expect(Math.abs(p.disc.d - 50)).toBeLessThan(1.5)
    expect(p.disc.round).toBeGreaterThan(0.95)
  })
  it('says why something else will not do', () => {
    expect(pickDisc(scene(720, 1280, []), F, 300, 600)).toBe('dull')
    expect(pickDisc(scene(720, 1280, [{ x: 300, y: 600, rx: 400, rgb: GREEN, box: true }]), F, 300, 600)).toBe('big')
    expect(pickDisc(scene(720, 1280, [{ x: 300, y: 600, rx: 60, ry: 12, rgb: GREEN }]), F, 300, 600)).toBe('shape')
    expect(['small', 'dull']).toContain(pickDisc(scene(720, 1280, [disc(300, 600, 2.5)]), F, 300, 600))
  })
  it('measures the widest side of a disc seen a little from the side', () => {
    const p = picked(pickDisc(scene(720, 1280, [{ x: 300, y: 600, rx: 22, ry: 28, rgb: GREEN }]), F, 300, 600))
    expect(Math.abs(p.disc.d - 56)).toBeLessThan(2)
    expect(p.disc.round).toBeCloseTo(22 / 28, 1)
  })
})

// Painting the frames is what takes the time, not following the disc.
describe('createTracker', { timeout: 30000 }, () => {
  // Down and up again at up to 1.2 m/s with a pixel about 1.6 mm: some 25 px a frame.
  const path = (i: number) => ({ x: 350 + 6 * Math.sin(i / 9), y: 500 + 240 * (1 - Math.cos(i / 10)) / 2 })
  const start = (extra: Shape[] = []) => picked(pickDisc(scene(720, 1280, [...extra, disc(path(0).x, path(0).y)]), F, path(0).x, path(0).y))

  it('follows it to a third of a pixel, in changing light', () => {
    const tr = createTracker(F, start())
    let worst = 0, n = 0
    for (let i = 1; i < 90; i++) {
      const p = path(i)
      const d = tr.next(scene(720, 1280, [disc(p.x, p.y)], { seed: i, light: 0.8 + 0.2 * Math.sin(i / 5) }), i / 30)
      if (d) { n++; worst = Math.max(worst, Math.hypot(d.x - p.x, d.y - p.y)) }
    }
    expect(n).toBe(89)
    expect(worst).toBeLessThan(0.35)
  })

  it('is not taken in by a bigger thing of the same colour beside its way', () => {
    const shirt: Shape = { x: 520, y: 620, rx: 60, ry: 90, rgb: [120, 230, 50], box: true }
    const tr = createTracker(F, start([shirt]))
    for (let i = 1; i < 60; i++) {
      const p = path(i)
      const d = tr.next(scene(720, 1280, [shirt, disc(p.x, p.y)], { seed: i }), i / 30)
      if (d) expect(Math.hypot(d.x - p.x, d.y - p.y)).toBeLessThan(1)
    }
    expect(tr.lostFor(59 / 30)).toBeLessThan(0.1)
  })

  it('a covered disc is not seen, and it is found again wherever it turns up', () => {
    const tr = createTracker(F, start())
    const hand: Shape = { x: 350, y: 512, rx: 60, ry: 14, rgb: [190, 140, 120], box: true }
    expect(tr.next(scene(720, 1280, [disc(350, 500), hand]), 0.03)).toBeNull()
    for (let i = 2; i < 30; i++) tr.next(scene(720, 1280, []), i / 30)
    expect(tr.lostFor(1)).toBeGreaterThan(0.9)
    let d = null
    for (let i = 31; i < 34 && !d; i++) d = tr.next(scene(720, 1280, [disc(200, 900)]), i / 30)
    expect(d!.x).toBeCloseTo(200, 0)
    expect(d!.y).toBeCloseTo(900, 0)
  })
})
