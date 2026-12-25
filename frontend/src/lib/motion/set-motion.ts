// What a measured set keeps, and where.
//
//   set.motion   the numbers of each rep, small enough for the synced profile (some 30 bytes a
//                rep): { v: 1, at, src: 'live' | 'video', start, reps: [[mean, peak, rom, up, down,
//                pause, flags]] } in mm/s, mm and hundredths of a second, -1 for what was not seen.
//                Followed by the body (body.ts): by: 'body', angle: the joint, and per rep its
//                smallest and largest angle and the trunk's swing, in degrees
//   set.media    a ref to the movement itself (codec.ts), beside the set's form video: so it goes
//                where the video goes, into the saved workout, the zip backup and the clean-up
//                (lib/set-videos.js says how), without a rule of its own
//
// Measuring never touches what was logged: not the reps, not the weight, not the tick.
// `media` is kept from the Coach and MCP as videos are, and `motion` too (their payloads name
// each field they read; the tests pin it).
import type { SetRow } from '../../types/model.ts'
import { normalizeMediaRef } from '../media-refs.js'
import { isWarmupRow } from '../workout-model.ts'
import { sha256Hex } from '../sha256.js'
import { encodeTrack, MOTION_MIME, type Track } from './codec.ts'
import { lossOf, type SetAnalysis } from './reps.ts'
import type { AngleId, RepBody } from './body.ts'

export type MotionSource = 'live' | 'video'
/** Metres a second, metres and seconds. */
export interface RepNumbers { mean: number; peak: number; rom: number; up: number; down: number | null; pause: number | null; doubt: boolean; min: number | null; max: number | null; swing: number | null }
export interface MotionNumbers { reps: RepNumbers[]; loss: number | null; best: number; src: MotionSource; at: number; by: 'disc' | 'body'; angle: AngleId | null }
export interface MediaRef { kind: string; hash: string; mime: string; size: number; width: number; height: number; at: number; dur?: number; local?: boolean }
/** Which set: the entry's and the row's index in the session in progress. */
export interface SetAt { entry: number; set: number }
interface Entry { id: string; sets: SetRow[] }
interface Live { active?: { entries?: Entry[] } | null }

const VERSION = 1
/** Reps kept of one set. */
export const REPS_MAX = 60
const DOUBT = 1

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The numbers of a set as they are kept. */
export function summaryOf(a: SetAnalysis, { src = 'live', at = Date.now(), body = null }: { src?: MotionSource; at?: number; body?: { angle: AngleId; reps: RepBody[]; only: boolean } | null } = {}) {
  const cs = (s: number | null) => (s === null ? -1 : Math.round(s * 100))
  const deg = (n: number | null | undefined) => (n == null ? -1 : n)
  return {
    v: VERSION, at, src, start: a.start, ...(body ? { angle: body.angle } : {}), ...(body?.only ? { by: 'body' } : {}),
    reps: a.reps.slice(0, REPS_MAX).map((r, i) => [
      Math.round(r.up.mean * 1000), Math.round(r.up.peak * 1000), Math.round(r.rom * 1000),
      cs(r.up.t1 - r.up.t0), cs(r.down ? r.down.t1 - r.down.t0 : null), cs(r.pause), r.doubt ? DOUBT : 0,
      ...(body ? [deg(body.reps[i]?.min), deg(body.reps[i]?.max), deg(body.reps[i]?.swing)] : []),
    ]),
  }
}

const ANGLES = ['elbow', 'knee', 'hip', 'shoulder']
const degrees = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 360 ? (v as number) : null)

/** What was measured of `set`, or null: it can come from any device or file, so it is checked. */
export function motionOf(set: unknown): MotionNumbers | null {
  const m = isObj(set) ? set.motion : null
  if (!isObj(m) || m.v !== VERSION || !Array.isArray(m.reps) || !m.reps.length) return null
  const reps: RepNumbers[] = []
  for (const r of m.reps.slice(0, REPS_MAX)) {
    if (!Array.isArray(r) || r.length < 7 || !r.slice(0, 7).every(x => Number.isInteger(x) && x >= -1 && x <= 60000)) return null
    const [mean, peak, rom, up, down, pause, flags] = r as [number, number, number, number, number, number, number]
    if (mean < 0 || peak < 0 || rom < 0 || up < 0) return null
    reps.push({ mean: mean / 1000, peak: peak / 1000, rom: rom / 1000, up: up / 100, down: down < 0 ? null : down / 100, pause: pause < 0 ? null : pause / 100, doubt: (flags & DOUBT) !== 0, min: degrees(r[7]), max: degrees(r[8]), swing: degrees(r[9]) })
  }
  const speeds = reps.map(r => r.mean)
  return { reps, loss: lossOf(speeds), best: Math.max(...speeds), src: m.src === 'video' ? 'video' : 'live', at: typeof m.at === 'number' && m.at > 0 ? m.at : 0, by: m.by === 'body' ? 'body' : 'disc', angle: ANGLES.includes(m.angle as string) ? (m.angle as AngleId) : null }
}

/** The refs of a set's movement (at most one), checked. */
export function setMotionRefs(set: unknown): MediaRef[] {
  const list = isObj(set) && Array.isArray(set.media) ? set.media : []
  for (const r of list) {
    const m = normalizeMediaRef(r) as MediaRef | null
    if (m && m.kind === 'motion') return [m]
  }
  return []
}
export const motionRefOf = (set: unknown): MediaRef | null => setMotionRefs(set)[0] || null

/** The file of a track and the ref that names it. */
export async function motionFile(track: Track, at = Date.now()): Promise<{ ref: MediaRef; blob: Blob }> {
  const blob = new Blob([encodeTrack(track) as Uint8Array<ArrayBuffer>], { type: MOTION_MIME })
  const ref = { kind: 'motion', hash: await sha256Hex(blob), mime: MOTION_MIME, size: blob.size, width: 1, height: 1, dur: Math.round((track.frames / track.hz) * 10) / 10, at }
  return { ref, blob }
}

const rowAt = (state: Live, { entry, set }: SetAt): SetRow | null => state?.active?.entries?.[entry]?.sets?.[set] ?? null
const rest = (row: SetRow, kind: string): unknown[] => (Array.isArray(row.media) ? row.media.filter(x => !(isObj(x) && x.kind === kind)) : [])

/**
 * Keeps what was measured on set `at` of the session in progress, in place of an earlier
 * measurement of it. `local` marks the file as staying on this phone (a server that does not keep
 * these). Returns whether the set was there. Mutates `state`, made for useStore's update().
 */
export function attachMotion(state: Live, at: SetAt, summary: ReturnType<typeof summaryOf>, ref: MediaRef | null, { local = false } = {}): boolean {
  const row = rowAt(state, at)
  if (!isObj(row)) return false
  row.motion = summary
  const media = rest(row, 'motion')
  if (ref) media.push(local ? { ...ref, local: true } : ref)
  if (media.length) row.media = media
  else delete row.media
  return true
}

/** Takes the measurement off set `at`; its file goes with the local clean-up. */
export function detachMotion(state: Live, at: SetAt): boolean {
  const row = rowAt(state, at)
  if (!isObj(row) || (!('motion' in row) && !setMotionRefs(row).length)) return false
  delete row.motion
  const media = rest(row, 'motion')
  if (media.length) row.media = media
  else delete row.media
  return true
}

/**
 * The set the next measurement belongs to: from `from` on, the first one neither ticked nor
 * measured. Warm-ups count only when the measuring was opened on one. Null when none is left, and
 * then nothing is kept without asking.
 */
export function nextToMeasure(entry: Entry | null | undefined, from = 0): number | null {
  const sets = entry?.sets || []
  const warm = !!sets[from] && isWarmupRow(sets[from]!)
  for (let i = from; i < sets.length; i++) {
    const s = sets[i]!
    if (!s.done && !motionOf(s) && (warm || !isWarmupRow(s))) return i
  }
  return null
}

/** The movement is not sent to a server that does not say it keeps it (GET /api/config media.motion). */
export const motionStaysHere = (user: unknown, config: { media?: { motion?: boolean } } | null | undefined): boolean => !!user && !config?.media?.motion
