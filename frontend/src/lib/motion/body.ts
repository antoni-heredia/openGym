// The lifter instead of the load: the body's joints in each frame (pose.ts finds them), and from
// them the reps, the angles and the figure that is played back. For a dumbbell or a squat no
// disc is needed; for the speed of a bar the disc is far steadier (a joint is good to a
// centimetre or two, the disc to half a millimetre), so speeds read off a body are shown as rough.
//
// What counts a rep is how high one joint is, not an angle: seen from the front the arm of a curl
// points at the camera halfway, and its angle jumps from straight to folded, while the height of the
// hand is the same from every side. Only a movement that goes level (a row) or turns in place (a
// leg extension) goes by its angle. Angles are given when the lifter is seen from the side.
import type { AnalyseOptions } from './reps.ts'
import type { Up } from './session.ts'
import type { Rep, Sample } from './reps.ts'

export const JOINTS = ['nose', 'l_eye', 'r_eye', 'l_ear', 'r_ear', 'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist',
  'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle'] as const
export type JointId = (typeof JOINTS)[number]
/** What the figure is drawn and kept with: a head and twelve joints. */
export const FIGURE = ['head', ...JOINTS.slice(5)] as const

/** A joint in pixels of the frame, and how sure the model is of it, 0 to 1. */
export interface Joint { x: number; y: number; c: number }
export type Pose = Joint[]
export interface Square { x: number; y: number; side: number }

const SEEN = 0.25
export const at = (p: Pose, id: JointId): Joint => p[JOINTS.indexOf(id)]!
const sure = (j: Joint | undefined, c = SEEN): j is Joint => !!j && j.c >= c

/* ---------------------------------------------------------------- the model's square */

/** The whole frame, as the square it fits in. */
export const wholeFrame = (w: number, h: number): Square => { const side = Math.max(w, h); return { x: (w - side) / 2, y: (h - side) / 2, side } }

/**
 * The square to look at next, around where the lifter was (the model's own recipe: 1.9 times the
 * trunk or 1.2 times the body, whichever is more, around the hips). It keeps the last square while
 * that still fits: a square that moves with every frame makes the joints tremble.
 */
export function nextSquare(p: Pose | null, w: number, h: number, last: Square | null = null): Square {
  if (!p) return wholeFrame(w, h)
  const hips = [at(p, 'l_hip'), at(p, 'r_hip')], shoulders = [at(p, 'l_shoulder'), at(p, 'r_shoulder')]
  if (!hips.some(j => sure(j, 0.2)) || !shoulders.some(j => sure(j, 0.2))) return wholeFrame(w, h)
  const cx = (hips[0]!.x + hips[1]!.x) / 2, cy = (hips[0]!.y + hips[1]!.y) / 2
  let half = 0
  for (const j of [...hips, ...shoulders]) half = Math.max(half, 1.9 * Math.abs(j.x - cx), 1.9 * Math.abs(j.y - cy))
  for (const j of p) if (sure(j, 0.2)) half = Math.max(half, 1.2 * Math.abs(j.x - cx), 1.2 * Math.abs(j.y - cy))
  half = Math.min(half, Math.max(cx, w - cx, cy, h - cy))
  if (half > Math.max(w, h) / 2) return wholeFrame(w, h)
  const next = { x: cx - half, y: cy - half, side: 2 * half }
  if (last && Math.abs(next.side - last.side) < 0.18 * last.side && Math.hypot(next.x + half - last.x - last.side / 2, next.y + half - last.y - last.side / 2) < 0.12 * last.side) return last
  return next
}

/** The model's answer (17 × y, x, score, 0 to 1 of the square) in pixels of the frame. */
export const poseFrom = (out: ArrayLike<number>, s: Square): Pose =>
  JOINTS.map((_, i) => ({ x: s.x + out[i * 3 + 1]! * s.side, y: s.y + out[i * 3]! * s.side, c: out[i * 3 + 2]! }))

/* ---------------------------------------------------------------- the lifter */

const mid = (a: Joint, b: Joint): Joint | null => (sure(a) && sure(b) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, c: Math.min(a.c, b.c) } : sure(a) ? a : sure(b) ? b : null)

/** Shoulders to hips, in pixels: the one length that hardly changes while lifting. */
export function trunkOf(p: Pose): number | null {
  const s = mid(at(p, 'l_shoulder'), at(p, 'r_shoulder')), h = mid(at(p, 'l_hip'), at(p, 'r_hip'))
  return s && h ? Math.hypot(s.x - h.x, s.y - h.y) : null
}
/** That length in millimetres for someone of this height (0.288 of it, by the usual body tables). */
export const trunkMm = (heightCm: unknown): number => {
  const h = Number(heightCm)
  return 2.88 * (h >= 120 && h <= 230 ? h : 172)
}
/** Whether the lifter is seen from the side: the shoulders are then nearly one behind the other. */
export function sideOn(p: Pose): boolean | null {
  const l = at(p, 'l_shoulder'), r = at(p, 'r_shoulder'), trunk = trunkOf(p)
  return trunk && sure(l, 0.15) && sure(r, 0.15) ? Math.abs(l.x - r.x) < 0.42 * trunk : null
}

export type AngleId = 'elbow' | 'knee' | 'hip' | 'shoulder'
export type Side = 'l' | 'r'
const ANGLE: Record<AngleId, [string, string, string]> = {
  elbow: ['shoulder', 'elbow', 'wrist'], knee: ['hip', 'knee', 'ankle'], hip: ['shoulder', 'hip', 'knee'], shoulder: ['hip', 'shoulder', 'elbow'],
}
/** The angle at a joint in degrees, 180 straight; null when one of its three points was not seen. */
export function angleOf(p: Pose, id: AngleId, side: Side): number | null {
  const [a, b, c] = ANGLE[id].map(k => at(p, `${side}_${k}` as JointId)) as [Joint, Joint, Joint]
  if (!sure(a) || !sure(b) || !sure(c)) return null
  const u = Math.atan2(a.y - b.y, a.x - b.x), v = Math.atan2(c.y - b.y, c.x - b.x)
  const d = Math.abs(u - v) % (2 * Math.PI)
  return ((d > Math.PI ? 2 * Math.PI - d : d) * 180) / Math.PI
}
/** How far the trunk leans from upright, in degrees, to the right positive. */
export function leanOf(p: Pose, up: Up): number | null {
  const s = mid(at(p, 'l_shoulder'), at(p, 'r_shoulder')), h = mid(at(p, 'l_hip'), at(p, 'r_hip'))
  if (!s || !h) return null
  const x = s.x - h.x, y = s.y - h.y
  return (Math.atan2(x * -up.y + y * up.x, x * up.x + y * up.y) * 180) / Math.PI
}

/* ---------------------------------------------------------------- what to follow */

/** What counts the reps of an exercise: a joint's height, or an angle; `sign` -1 when the effort
 *  brings it down (a pushdown) or closes it (a row). `angle` is the joint worth a number. */
export type Lead =
  | { by: 'height'; joint: 'wrist' | 'shoulder' | 'hip'; sign: 1 | -1; angle: AngleId }
  | { by: 'angle'; angle: AngleId; sign: 1 | -1 }

interface Ex { n?: string; bp?: string; tg?: string; eq?: string }

/**
 * What to follow on the body for `ex`, or null when a body says nothing (a leg press, a calf raise,
 * a machine fly): the figure is drawn all the same. By the catalogue's English name first, then
 * by the muscle it is filed under, so an exercise of one's own with a muscle works too.
 */
export function leadOf(ex: Ex | null | undefined): Lead | null {
  const n = (ex?.n || '').toLowerCase(), tg = ex?.tg || '', bp = ex?.bp || ''
  const is = (re: RegExp) => re.test(n)
  if (is(/leg press|calf|calves|fly|flye|crunch|plank|twist|stretch|shrug|adduct|abduct|hack|pullover|pull-over/) || tg === 'calves') return null
  if (is(/leg extension/)) return { by: 'angle', angle: 'knee', sign: 1 }
  if (is(/leg curl|hamstring curl/)) return { by: 'angle', angle: 'knee', sign: -1 }
  if (is(/hip thrust|glute bridge|hip raise/)) return { by: 'height', joint: 'hip', sign: 1, angle: 'hip' }
  if (is(/deadlift|good morning|swing|hyperextension/)) return { by: 'height', joint: 'shoulder', sign: 1, angle: 'hip' }
  if (is(/squat|lunge|step-up|step up/)) return { by: 'height', joint: 'shoulder', sign: 1, angle: 'knee' }
  if (is(/pull-up|pull up|chin-up|chin up|muscle up|push-up|push up|\bdips?\b/)) return { by: 'height', joint: 'shoulder', sign: 1, angle: 'elbow' }
  if (is(/pushdown|push-down|push down|pulldown|pull-down|pull down|kickback/)) return { by: 'height', joint: 'wrist', sign: -1, angle: 'elbow' }
  if (is(/upright row/)) return { by: 'height', joint: 'wrist', sign: 1, angle: 'shoulder' }
  if (is(/\brows?\b|face pull/)) return { by: 'angle', angle: 'elbow', sign: -1 }
  if (is(/raise/) && bp === 'shoulders') return { by: 'height', joint: 'wrist', sign: 1, angle: 'shoulder' }
  if (['biceps', 'triceps', 'pectorals', 'front delts', 'side delts', 'forearms'].includes(tg) || bp === 'upper arms') return { by: 'height', joint: 'wrist', sign: 1, angle: 'elbow' }
  if (['quads', 'glutes', 'hamstrings'].includes(tg)) return { by: 'height', joint: 'shoulder', sign: 1, angle: 'knee' }
  return null
}

/** Where the exercise rests between reps: a squat or a press at the top, everything else at the
 *  bottom, where the last rep ends too. Undefined for what could be either. */
export function restsAt(ex: Ex | null | undefined, lead: Lead | null): AnalyseOptions['rests'] {
  const n = (ex?.n || '').toLowerCase()
  if (!lead) return undefined
  if (/squat|lunge|push-up|push up|\bdips?\b|bench press|chest press|floor press/.test(n)) return 'top'
  if (/press|step/.test(n)) return undefined
  return 'bottom'
}

/** Whether measuring opens with the body on: where the lifter stands free and nothing is in front. */
export const bodyFirst = (ex: Ex | null | undefined): boolean => !!leadOf(ex) && (['dumbbell', 'kettlebell', 'body weight', 'band', 'ez barbell', 'cable'].includes(ex?.eq || '') || /squat|deadlift|curl|overhead|military|standing/.test((ex?.n || '').toLowerCase()) && ex?.eq === 'barbell')

const ARC = 250   // mm: an angle is counted as the way a hand goes at the end of a forearm

/** The followed joint as a point whose height is the effort, in pixels, with the trunk as its
 *  measure (session.ts takes it as it takes the disc); null while it is not seen. */
export function leadPoint(p: Pose, lead: Lead, side: Side, up: Up, mm: number): { x: number; y: number; d: number } | null {
  const d = trunkOf(p)
  if (!d) return null
  if (lead.by === 'angle') {
    const a = angleOf(p, lead.angle, side)
    return a === null ? null : { x: 0, y: -lead.sign * ((a * Math.PI) / 180) * ARC * (d / mm), d }
  }
  const j = lead.joint === 'wrist' ? at(p, `${side}_wrist`) : mid(at(p, `l_${lead.joint}`), at(p, `r_${lead.joint}`))
  if (!sure(j as Joint | undefined)) return null
  const q = j as Joint
  return { x: q.x * -up.y + q.y * up.x, y: -lead.sign * (q.x * up.x + q.y * up.y), d }
}

/** The arm or leg to go by: the one the model has been surer of. */
export function clearerSide(poses: Pose[], lead: Lead): Side {
  const names = lead.by === 'height' && lead.joint === 'wrist' ? ['shoulder', 'elbow', 'wrist'] : ANGLE[lead.angle]
  const sum = (s: Side) => poses.reduce((a, p) => a + names.reduce((b, k) => b + at(p, `${s}_${k}` as JointId).c, 0), 0)
  return sum('l') > sum('r') ? 'l' : 'r'
}

/* ---------------------------------------------------------------- after the set */

export interface Seen { t: number; pose: Pose }
/** The joint's smallest and largest angle and how far the trunk swung, in degrees. */
export interface RepBody { min: number | null; max: number | null; swing: number | null }

// Without the odd frame out: the tenth lowest and highest of a hundred.
const span = (xs: number[]): [number, number] | null => {
  if (xs.length < 5) return null
  const s = [...xs].sort((a, b) => a - b)
  const k = Math.floor(s.length * 0.08)
  return [s[k]!, s[s.length - 1 - k]!]
}

/** The angles of each rep, when the lifter was seen from the side; all null otherwise. */
export function bodyOf(seen: Seen[], reps: Rep[], lead: Lead, side: Side, up: Up): RepBody[] {
  const views = seen.map(s => sideOn(s.pose)).filter(v => v !== null)
  const aside = views.length > 0 && views.filter(Boolean).length > 0.6 * views.length
  return reps.map(r => {
    if (!aside) return { min: null, max: null, swing: null }
    const from = Math.min(r.low, r.down?.t0 ?? r.low), to = Math.max(r.high, r.down?.t1 ?? r.high)
    const during = seen.filter(s => s.t >= from && s.t <= to)
    const a = span(during.map(s => angleOf(s.pose, lead.angle, side)).filter(x => x !== null))
    const l = span(during.map(s => leanOf(s.pose, up)).filter(x => x !== null))
    return { min: a && Math.round(a[0]), max: a && Math.round(a[1]), swing: l && Math.round(l[1] - l[0]) }
  })
}

/** Every point of the figure as samples in metres, the followed one first. */
export function figureOf(seen: Seen[], lead: Lead | null, side: Side, up: Up, mmPerPx: number): { id: string; samples: Sample[] }[] {
  const k = mmPerPx / 1000
  const first = !lead ? null : lead.by === 'height' ? (lead.joint === 'wrist' ? `${side}_wrist` : `${side}_${lead.joint}`) : `${side}_${ANGLE[lead.angle][2]}`
  const ids = [...FIGURE].sort((a, b) => Number(b === first) - Number(a === first))
  return ids.map(id => ({
    id,
    samples: calm(seen.flatMap(({ t, pose }) => {
      const j = id === 'head' ? headOf(pose) : at(pose, id as JointId)
      return j && sure(j, 0.2) ? [{ t, x: k * (j.x * -up.y + j.y * up.x), y: k * (j.x * up.x + j.y * up.y) }] : []
    })),
  })).filter(p => p.samples.length > 3)
}
// The figure only, never the numbers: each place with its neighbours of the same moment, the
// nearest counting most, so a joint glides where the model trembles.
function calm(xs: Sample[], near = 0.16): Sample[] {
  return xs.map((s, i) => {
    let w = 0, x = 0, y = 0
    for (let j = i; j >= 0 && s.t - xs[j]!.t < near; j--) { const q = 1 - (s.t - xs[j]!.t) / near; w += q; x += q * xs[j]!.x; y += q * xs[j]!.y }
    for (let j = i + 1; j < xs.length && xs[j]!.t - s.t < near; j++) { const q = 1 - (xs[j]!.t - s.t) / near; w += q; x += q * xs[j]!.x; y += q * xs[j]!.y }
    return { t: s.t, x: x / w, y: y / w }
  })
}
/** The middle of what is seen of the face. */
export function headOf(p: Pose): Joint | null {
  const f = p.slice(0, 5).filter(j => sure(j, 0.2))
  return f.length ? { x: f.reduce((a, j) => a + j.x, 0) / f.length, y: f.reduce((a, j) => a + j.y, 0) / f.length, c: Math.max(...f.map(j => j.c)) } : null
}

/** What the lifter's joints are called in a pose, with the head: { l_wrist: { x, y }, … }. */
export function jointsOf(p: Pose, least = 0.18): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {}
  JOINTS.slice(5).forEach((id, i) => { const j = p[i + 5]!; if (j.c >= least) out[id] = { x: j.x, y: j.y } })
  const head = headOf(p)
  if (head) out.head = { x: head.x, y: head.y }
  return out
}

/** The lines of the figure. */
export const BONES: [string, string][] = [
  ['l_shoulder', 'r_shoulder'], ['l_hip', 'r_hip'], ['l_shoulder', 'l_hip'], ['r_shoulder', 'r_hip'],
  ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'], ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'],
  ['l_hip', 'l_knee'], ['l_knee', 'l_ankle'], ['r_hip', 'r_knee'], ['r_knee', 'r_ankle'],
]
