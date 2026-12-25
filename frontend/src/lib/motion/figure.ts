// The app's own muscle drawing (lib/body-geometry.js) as a puppet: cut at the joints, and every
// piece hung on the bone it belongs to, so it stands as the lifter stands. The drawing is seen from the
// front or from the back; from the side the trunk is only drawn narrower, since there is no
// third drawing to turn to.
//
// Pure: joints in, one matrix per piece out. components/BodyFigure.jsx draws it.

export interface Spot { x: number; y: number }
export type Joints = Record<string, Spot | null | undefined>
export type View = 'front' | 'back'
export type BodyKind = 'male' | 'female'

interface Model { mid: number; head: Spot; shoulder: Spot; elbow: Spot; wrist: Spot; hip: Spot; knee: Spot; ankle: Spot }
// Where the joints are in each drawing, on its left half (the other half mirrors around `mid`):
// read off the drawing, between the pieces they join.
export const MODEL: Record<BodyKind, Record<View, Model>> = {
  male: {
    front: { mid: 364, head: { x: 364, y: 185 }, shoulder: { x: 240, y: 345 }, elbow: { x: 194, y: 512 }, wrist: { x: 134, y: 686 }, hip: { x: 298, y: 690 }, knee: { x: 288, y: 975 }, ankle: { x: 288, y: 1245 } },
    back: { mid: 1083, head: { x: 1083, y: 185 }, shoulder: { x: 959, y: 345 }, elbow: { x: 912, y: 526 }, wrist: { x: 853, y: 688 }, hip: { x: 1017, y: 690 }, knee: { x: 1010, y: 975 }, ankle: { x: 1006, y: 1275 } },
  },
  female: {
    front: { mid: 320, head: { x: 320, y: 170 }, shoulder: { x: 205, y: 330 }, elbow: { x: 166, y: 494 }, wrist: { x: 82, y: 650 }, hip: { x: 262, y: 660 }, knee: { x: 262, y: 1000 }, ankle: { x: 270, y: 1315 } },
    back: { mid: 1143, head: { x: 1143, y: 170 }, shoulder: { x: 1025, y: 330 }, elbow: { x: 984, y: 500 }, wrist: { x: 900, y: 648 }, hip: { x: 1085, y: 680 }, knee: { x: 1078, y: 1000 }, ankle: { x: 1090, y: 1350 } },
  },
}

export type Piece = 'trunk' | 'head' | 'shoulder' | 'arm' | 'forearm' | 'thigh' | 'shin'
const PIECE: Record<string, Piece> = {
  head: 'head', hair: 'head',
  'front-delts': 'shoulder', 'side-delts': 'shoulder', 'rear-delts': 'shoulder',
  biceps: 'arm', triceps: 'arm', forearm: 'forearm', hands: 'forearm',
  quadriceps: 'thigh', adductors: 'thigh', hamstring: 'thigh', knees: 'thigh',
  calves: 'shin', tibialis: 'shin', ankles: 'shin', feet: 'shin',
}
/** Which piece a muscle is on; what is not named is on the trunk. */
export const pieceOf = (slug: string): Piece => PIECE[slug] || 'trunk'

/** Which half of the drawing a path is on, by where it starts. */
export const halfOf = (d: string, mid: number): 'left' | 'right' => (Number(/^\s*M\s*(-?[\d.]+)/i.exec(d)?.[1]) < mid ? 'left' : 'right')
/** The lifter's own side on that half: seen from the front it is the other one. */
export const sideOfHalf = (half: 'left' | 'right', view: View): 'l' | 'r' => ((half === 'left') === (view === 'back') ? 'l' : 'r')

/** [a, b, c, d, e, f] of an SVG matrix. */
export type Matrix = [number, number, number, number, number, number]
export type Placed = Record<string, Matrix>

const mid = (a: Spot, b: Spot): Spot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const len = (a: Spot, b: Spot): number => Math.hypot(b.x - a.x, b.y - a.y)
const turn = (p: Spot, o: Spot, a: number): Spot => ({ x: o.x + (p.x - o.x) * Math.cos(a) - (p.y - o.y) * Math.sin(a), y: o.y + (p.x - o.x) * Math.sin(a) + (p.y - o.y) * Math.cos(a) })

/** The drawing's a→b laid on the lifter's A→B: as long as the bone, `across` times as wide. */
export function hang(a: Spot, b: Spot, A: Spot, B: Spot, across: number): Matrix {
  const l = len(a, b) || 1, L = len(A, B) || 1e-6
  const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }, U = { x: (B.x - A.x) / L, y: (B.y - A.y) / L }
  const v = { x: -u.y, y: u.x }, V = { x: -U.y, y: U.x }
  const k = L / l
  const m: Matrix = [k * u.x * U.x + across * v.x * V.x, k * u.x * U.y + across * v.x * V.y, k * u.y * U.x + across * v.y * V.x, k * u.y * U.y + across * v.y * V.y, 0, 0]
  m[4] = A.x - m[0] * a.x - m[2] * a.y
  m[5] = A.y - m[1] * a.x - m[3] * a.y
  return m
}

/**
 * Which drawing to show: from the front or the back as the lifter stands, by which shoulder is
 * where. From the side both would do, so the one that shows more of what is being worked (`work`,
 * muscle → weight) is taken; `last` keeps it from flickering in between.
 */
export function viewOf(j: Joints, work: Record<string, number>, shown: Record<View, string[]>, last: View | null = null): View {
  const { l_shoulder: l, r_shoulder: r, l_hip: lh, r_hip: rh } = j
  if (l && r && lh && rh) {
    const wide = (l.x - r.x) / (len(mid(l, r), mid(lh, rh)) || 1)
    if (Math.abs(wide) > 0.5) return wide > 0 ? 'front' : 'back'
  }
  if (last) return last
  const sum = (v: View) => shown[v].reduce((a, m) => a + (work[m] || 0), 0)
  return sum('back') > sum('front') ? 'back' : 'front'
}

/**
 * Where every piece of the drawing goes: 'trunk', 'head', and 'arm_l', 'thigh_r'… for each side. A
 * piece whose joints are not there is left out. Null without a trunk to hang the rest on.
 */
export function placeFigure(j: Joints, kind: BodyKind, view: View): { at: Placed; scale: number } | null {
  const m = MODEL[kind][view]
  const { l_shoulder: ls, r_shoulder: rs, l_hip: lh, r_hip: rh } = j
  if (!ls || !rs || !lh || !rh) return null
  const top = mid(ls, rs), low = mid(lh, rh), trunk = len(top, low)
  if (!(trunk > 0)) return null
  const mTop = { x: m.mid, y: m.shoulder.y }, mLow = { x: m.mid, y: m.hip.y }
  const scale = trunk / len(mTop, mLow)
  // The joints of the drawing are inside the shoulders, so the trunk is as wide as they are apart;
  // from the side they are one behind the other, and it is drawn half as wide.
  const wide = len(ls, rs) / (2 * (m.mid - m.shoulder.x))
  const across = Math.min(1.15 * scale, Math.max(0.55 * scale, wide))
  const at: Placed = { trunk: hang(mTop, mLow, top, low, across) }
  const lean = Math.atan2(low.y - top.y, low.x - top.x) - Math.PI / 2
  const head = j.head
  const neck = turn({ x: top.x, y: top.y - scale * (m.shoulder.y - m.head.y) }, top, lean)
  // The face is followed, but never off the neck.
  const h = head && len(head, neck) < 0.5 * trunk ? mid(head, neck) : neck
  at.head = hang(mTop, { x: m.mid, y: m.head.y }, top, h, scale)
  for (const half of ['left', 'right'] as const) {
    const s = sideOfHalf(half, view)
    const flip = (p: Spot): Spot => (half === 'left' ? p : { x: 2 * m.mid - p.x, y: p.y })
    const bone = (name: string, a: Spot, b: Spot, A: Spot | null | undefined, B: Spot | null | undefined) => {
      if (A && B) at[`${name}_${s}`] = hang(flip(a), flip(b), A, B, 0.92 * scale)
    }
    const sh = j[`${s}_shoulder`], el = j[`${s}_elbow`]
    bone('arm', m.shoulder, m.elbow, sh, el)
    bone('forearm', m.elbow, m.wrist, el, j[`${s}_wrist`])
    bone('thigh', m.hip, m.knee, j[`${s}_hip`], j[`${s}_knee`])
    bone('shin', m.knee, m.ankle, j[`${s}_knee`], j[`${s}_ankle`])
    if (sh) {
      // The shoulder goes half the way the arm goes, as the muscle over it does.
      const a = flip(m.shoulder), rest = Math.atan2(flip(m.elbow).y - a.y, flip(m.elbow).x - a.x) + lean
      let by = el ? Math.atan2(el.y - sh.y, el.x - sh.x) - rest : 0
      by = Math.atan2(Math.sin(by), Math.cos(by)) / 2
      const down = turn({ x: sh.x, y: sh.y + scale * 100 }, sh, lean + by)
      at[`shoulder_${s}`] = hang(a, { x: a.x, y: a.y + 100 }, sh, down, scale)
    }
  }
  return { at, scale }
}

/** The order the pieces are drawn in: the far arm and leg first, the near arm last. */
export const drawOrder = (near: 'l' | 'r'): string[] => {
  const far = near === 'l' ? 'r' : 'l'
  return ['forearm_' + far, 'arm_' + far, 'shin_' + far, 'thigh_' + far, 'shoulder_' + far, 'trunk', 'head', 'shin_' + near, 'thigh_' + near, 'shoulder_' + near, 'arm_' + near, 'forearm_' + near]
}

/**
 * How brightly the working muscles are lit, 0 to 1, for a load moving at `speed` (up positive, in
 * trunks a second): bright on the way up, half on the way down, dim at rest.
 */
export const REST_GLOW = 0.22
export const glowOf = (speed: number): number => {
  const up = Math.min(1, Math.max(0, (speed - 0.12) / 0.5)), down = Math.min(1, Math.max(0, (-speed - 0.12) / 0.5))
  return REST_GLOW + up * (1 - REST_GLOW) + down * 0.33
}

/**
 * Joints as they are shown while they come in: each follows quickly when it moves and holds still
 * when it only trembles, and one that is lost for a moment stays where it was.
 */
export function createCalm({ hold = 0.6 } = {}) {
  const last: Record<string, Spot & { t: number }> = {}
  return (joints: Joints, t: number, size: number): Joints => {
    const out: Joints = {}
    for (const id of new Set([...Object.keys(last), ...Object.keys(joints)])) {
      const p = joints[id], q = last[id]
      if (p) {
        const moved = q && t - q.t < hold ? len(p, q) / (size || 1) : Infinity
        const k = Math.min(1, 0.3 + moved * 9)
        last[id] = q && moved < Infinity ? { x: q.x + k * (p.x - q.x), y: q.y + k * (p.y - q.y), t } : { ...p, t }
      }
      const now = last[id]
      if (now && t - now.t <= hold) out[id] = { x: now.x, y: now.y }
    }
    return out
  }
}
