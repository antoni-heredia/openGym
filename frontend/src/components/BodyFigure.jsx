// The muscle drawing standing as the lifter stands (lib/motion/figure.ts), with a dot on every joint
// and the muscles the exercise works lit up as the load goes up. An SVG group: MeasureSet.jsx
// lays it over the camera, MotionPlayer.jsx plays a saved set with it.
import { memo, useEffect, useRef, useState } from 'react'
import { drawOrder, halfOf, MODEL, pieceOf, placeFigure, sideOfHalf, viewOf } from '../lib/motion/figure.ts'
import { BONES } from '../lib/motion/body.ts'

let CACHE = null
let PENDING = null
/** The drawing, cut into pieces once: { male: { front: { pieces: { arm_l: [[slug, d]…] }, shown } } }. */
function cut(all) {
  const out = {}
  for (const [kind, views] of Object.entries(all)) {
    out[kind] = {}
    for (const [view, v] of Object.entries(views)) {
      const pieces = {}
      for (const [slug, list] of Object.entries(v.p)) for (const d of list) {
        const piece = pieceOf(slug)
        const key = piece === 'trunk' || piece === 'head' ? piece : piece + '_' + sideOfHalf(halfOf(d, MODEL[kind][view].mid), view)
        ;(pieces[key] ||= []).push([slug, d])
      }
      out[kind][view] = { pieces, blend: v.blend || {}, shown: Object.keys(v.p) }
    }
  }
  return out
}
function useDrawing() {
  const [d, setD] = useState(CACHE)
  useEffect(() => {
    if (CACHE) return undefined
    let alive = true
    PENDING = PENDING || import('../lib/body-geometry.js').then(m => (CACHE = cut(m.default)))
    PENDING.then(x => { if (alive) setD(x) }).catch(() => { PENDING = null })
    return () => { alive = false }
  }, [])
  return d
}

// The shapes of one piece never change; only the group around them moves.
const Shapes = memo(function Shapes({ list }) {
  return list.map(([, d], i) => <path key={i} className="bf-m" d={d} />)
})
const Lit = memo(function Lit({ list, blend, work }) {
  const at = slug => Math.max(work[slug] || 0, ...(blend[slug] || []).map(m => work[m] || 0))
  return list.map(([slug, d], i) => at(slug) > 0.05 && <path key={i} className="bf-w" d={d} style={{ '--w': Math.min(1, 0.25 + 0.75 * at(slug)).toFixed(2) }} />)
})

/**
 * `joints`: { l_shoulder: { x, y }, …, head }, y pointing down. `work`: muscle → weight (musclesOf).
 * `glow`: 0 to 1, how brightly those are lit now. `near`: the arm towards the camera.
 */
export default function BodyFigure({ joints, kind = 'male', work, glow = 0.22, near = 'l', live = false }) {
  const drawing = useDrawing()
  const last = useRef(null)
  const body = drawing?.[kind]
  const view = body ? viewOf(joints, work, { front: body.front.shown, back: body.back.shown }, last.current) : 'front'
  if (body) last.current = view
  const placed = body && placeFigure(joints, kind, view)
  const pieces = !placed ? [] : drawOrder(near).filter(k => placed.at[k] && body[view].pieces[k])
    .map(k => [k, body[view].pieces[k], `matrix(${placed.at[k].map(n => n.toFixed(4)).join(' ')})`])
  const trunk = placed ? placed.scale * 340 : 0
  const r = trunk ? Math.max(trunk * 0.028, 1) : 6
  const dots = Object.entries(joints).filter(([id, p]) => p && id !== 'head')
  return <g className={'bf' + (live ? ' live' : '')} style={{ '--glow': glow.toFixed(2) }}>
    {pieces.map(([key, list, at]) => <g key={view + key} transform={at}><Shapes list={list} /></g>)}
    {/* The working muscles over everything: at the top of a curl the hand is in front of the biceps,
        just when it should be seen. */}
    {pieces.map(([key, list, at]) => <g key={'w' + view + key} transform={at}><Lit list={list} blend={body[view].blend} work={work} /></g>)}
    {BONES.map(([a, b]) => joints[a] && joints[b] && <line key={a + b} className="mo-bone" x1={joints[a].x} y1={joints[a].y} x2={joints[b].x} y2={joints[b].y} />)}
    {!placed && joints.head && <circle className="mo-head" cx={joints.head.x} cy={joints.head.y} r={r * 2.4} />}
    {dots.map(([id, p]) => <circle key={id} className="bf-j" cx={p.x} cy={p.y} r={r} />)}
  </g>
}
