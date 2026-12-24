// Made-up sets for the tests: a load that rests, comes down, waits and goes up, with a phone's
// noise and dropped frames on top. Never a real person's track.
import type { Sample } from './reps.ts'

/** A repeatable random source (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function gauss(rnd: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd())
}

/** One stretch: to height `to` (and `x`) in `sec` seconds, `stick` 0 to 1 slows it halfway. */
export interface Leg { to: number; sec: number; x?: number; stick?: number }

const ease = (u: number) => u * u * u * (10 - 15 * u + 6 * u * u)
const eased = (u: number, k: number) => ease(u) + k * 0.5 * Math.sin(2 * Math.PI * u) * u * (1 - u)

/** Height and sideways place at `t` of a path of `legs` from `from`. */
export function pathAt(legs: Leg[], from: number, t: number): { x: number; y: number } {
  let y = from, x = 0, t0 = 0
  for (const l of legs) {
    const tx = l.x ?? x
    if (t < t0 + l.sec) { const u = (t - t0) / l.sec; return { y: y + (l.to - y) * eased(u, l.stick || 0), x: x + (tx - x) * ease(u) } }
    t0 += l.sec; y = l.to; x = tx
  }
  return { x, y }
}
export const lengthOf = (legs: Leg[]) => legs.reduce((a, l) => a + l.sec, 0)

export function filmed(legs: Leg[], { from = 0, fps = 30, noise = 0.001, drop = 0.02, seed = 1, holes = [] }:
  { from?: number; fps?: number; noise?: number; drop?: number; seed?: number; holes?: [number, number][] } = {}): Sample[] {
  const rnd = seeded(seed)
  const out: Sample[] = []
  const end = lengthOf(legs)
  for (let t = rnd() / fps; t < end; t += 1 / fps) {
    if (rnd() < drop || holes.some(([a, b]) => t >= a && t <= b)) continue
    const p = pathAt(legs, from, t)
    out.push({ t: t + (rnd() - 0.5) * 0.002, x: p.x + noise * gauss(rnd), y: p.y + noise * gauss(rnd) })
  }
  return out
}

/** A bench set: rest at the top, then per rep `down` s, `pause` s and `up` s, and a breath. */
export function benchSet(ups: number[], { rom = 0.38, down = 1.6, pause = 0.2, breath = 0.7, stick = 0.5 } = {}): Leg[] {
  const legs: Leg[] = [{ to: rom, sec: 1.2 }]
  for (const up of ups) legs.push({ to: 0, sec: down }, { to: 0, sec: pause }, { to: rom, sec: up, stick }, { to: rom, sec: breath })
  legs.push({ to: rom, sec: 1.5 })
  return legs
}

/** The mean speed of the leg `i` as the studies define it: from first moving to standing still. */
export function trueMean(legs: Leg[], from: number, i: number, moving = 0.05): number {
  const t0 = lengthOf(legs.slice(0, i)), sec = legs[i]!.sec, dt = 0.0005
  let a = -1, b = -1
  for (let t = t0; t < t0 + sec; t += dt) {
    const v = Math.abs(pathAt(legs, from, t + dt).y - pathAt(legs, from, t).y) / dt
    if (v > moving) { if (a < 0) a = t; b = t + dt }
  }
  return Math.abs(pathAt(legs, from, b).y - pathAt(legs, from, a).y) / (b - a)
}
