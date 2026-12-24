// A measured set, watched back without a video: the point (later the body's joints as well) moving
// as it moved, its trail, and each rep's numbers. The file is lib/motion/codec.ts, the numbers
// lib/motion/set-motion.ts; a set whose file is on another phone still shows its numbers.
import { useEffect, useMemo, useRef, useState } from 'react'
import { t, tn } from '../lib/i18n.js'
import { dateLocale } from '../lib/i18n-core.ts'
import { fmtNum } from '../lib/format.ts'
import { nameIn } from '../lib/a11y-name.js'
import { mediaStore } from '../lib/media-store.js'
import { fetchToStore } from '../lib/media-sync.js'
import { decodeTrack, placeAt } from '../lib/motion/codec.ts'
import { Slider } from './ui.jsx'
import Icon from './Icon.jsx'

const BAR_H = 64            // px, the tallest column
const PAD = 60              // mm around the path
const MIN_W = 420           // mm: a straight path still gets some room beside it
const GRID = 100            // mm between two lines
// The joints a body is drawn with; a pair whose points are not in the file is not drawn.
const BONES = [
  ['l_shoulder', 'r_shoulder'], ['l_hip', 'r_hip'], ['l_shoulder', 'l_hip'], ['r_shoulder', 'r_hip'],
  ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'], ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'],
  ['l_hip', 'l_knee'], ['l_knee', 'l_ankle'], ['r_hip', 'r_knee'], ['r_knee', 'r_ankle'],
]

/** Always two decimals: a tenth of a metre a second is the difference between easy and failing. */
export const fmtSpeed = v => v.toLocaleString(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = x => Math.round(x * 100)
/** "0.31 m/s · 28% slower": a set in a line. */
export const motionLine = n => t('{0} m/s', fmtSpeed(n.reps.reduce((a, r) => a + r.mean, 0) / n.reps.length)) + (n.loss != null && pct(n.loss) > 0 ? ' · ' + t('{0}% slower', pct(n.loss)) : '')

/** The badge under a set row: how many reps were seen and how fast, a tap opens the player. */
export function MotionBadge({ n, open, onToggle }) {
  return <button type="button" className={'fv-badge' + (open ? ' on' : '')} aria-expanded={open} onClick={onToggle}>
    <Icon name="chartLine" />
    <span>{tn('{0} rep', '{0} reps', n.reps.length)}</span>
    <span className="dim">{motionLine(n)}</span>
    <Icon name={open ? 'chevronUp' : 'chevronDown'} />
  </button>
}

/** One column per rep, as tall as it was fast. The fastest and the last say their number. */
export function RepColumns({ reps, sel = -1, onPick }) {
  const best = Math.max(...reps.map(r => r.mean), 0.01)
  const top = reps.findIndex(r => r.mean === best)
  return <div className="mo-cols" role="group" aria-label={t('Speed of each rep')} dir="ltr">
    {reps.map((r, i) => <button key={i} type="button" className={'mo-col' + (sel === i ? ' on' : '') + (r.doubt ? ' doubt' : '')} disabled={!onPick}
      aria-pressed={onPick ? sel === i : undefined} aria-label={nameIn(t('Rep {0}', i + 1), t('{0} m/s', fmtSpeed(r.mean)))} onClick={() => onPick?.(sel === i ? -1 : i)}>
      <span className="mo-val">{i === top || i === reps.length - 1 || i === sel ? fmtSpeed(r.mean) : ''}</span>
      <span className="mo-bar" style={{ height: Math.max(3, (BAR_H * r.mean) / best) }} />
      <span className="mo-n">{i + 1}</span>
    </button>)}
  </div>
}

/** Every number of every rep. */
export function RepTable({ reps, sel = -1 }) {
  const s = v => (v == null ? '–' : fmtNum(Math.round(v * 10) / 10))
  return <table className="mo-table">
    <thead><tr><th scope="col">{t('Rep')}</th><th scope="col">m/s</th><th scope="col">{t('Up')}</th><th scope="col">{t('Down')}</th><th scope="col">{t('Paused for')}</th><th scope="col">cm</th></tr></thead>
    <tbody>{reps.map((r, i) => <tr key={i} className={sel === i ? 'on' : undefined}>
      <th scope="row">{i + 1}{r.doubt && <span title={t('The bar was out of sight for a moment')} aria-label={t('The bar was out of sight for a moment')}> ?</span>}</th>
      <td>{fmtSpeed(r.mean)}</td><td>{s(r.up)}</td><td>{s(r.down)}</td><td>{s(r.pause)}</td><td>{Math.round(r.rom * 100)}</td>
    </tr>)}</tbody>
  </table>
}

// The track of a ref: from this device, or fetched here first. { track, status }.
function useTrack(m) {
  const [state, setState] = useState({ track: null, status: m ? 'loading' : 'none' })
  useEffect(() => {
    if (!m) { setState({ track: null, status: 'none' }); return }
    let alive = true
    const set = v => { if (alive) setState(v) }
    set({ track: null, status: 'loading' })
    ;(async () => {
      let rec = await mediaStore.get(m.hash).catch(() => null)
      if (!rec && m.local !== true) {
        try { await fetchToStore(m.hash, m); rec = await mediaStore.get(m.hash) } catch { /* said below */ }
      }
      if (!rec) return set({ track: null, status: m.local === true ? 'elsewhere' : 'missing' })
      const track = decodeTrack(new Uint8Array(await rec.blob.arrayBuffer()))
      set({ track, status: track ? 'ready' : 'missing' })
    })().catch(() => set({ track: null, status: 'missing' }))
    return () => { alive = false }
  }, [m?.hash])
  return state
}

/** The box all the points stay in, in mm. */
export function boundsOf(track) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const p of track.points) for (const a of p.at) {
    if (!a) continue
    x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); y0 = Math.min(y0, a.y); y1 = Math.max(y1, a.y)
  }
  if (!(x1 >= x0)) return { x: 0, y: 0, w: MIN_W, h: MIN_W }
  const w = Math.max(MIN_W, x1 - x0 + 2 * PAD), h = y1 - y0 + 2 * PAD
  return { x: (x0 + x1) / 2 - w / 2, y: y0 - PAD, w, h }
}

// The path of a point between two moments, broken where it was not seen.
function pathOf(track, p, from, to) {
  let d = '', pen = false
  const a = Math.max(0, Math.floor((from * track.hz) / p.every)), b = Math.min(p.at.length - 1, Math.ceil((to * track.hz) / p.every))
  for (let i = a; i <= b; i++) {
    const v = p.at[i]
    if (!v) { pen = false; continue }
    d += (pen ? 'L' : 'M') + v.x + ' ' + -v.y
    pen = true
  }
  return d
}

const stillFor = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

export default function MotionPlayer({ m, n, onRemove, autoPlay = true }) {
  const { track, status } = useTrack(m)
  const [sel, setSel] = useState(-1)
  const [rate, setRate] = useState(1)
  const [playing, setPlaying] = useState(() => autoPlay && !stillFor())
  const [at, setAt] = useState(0)
  const clock = useRef(0)
  const box = useMemo(() => (track ? boundsOf(track) : null), [track])
  const len = track ? (track.frames - 1) / track.hz : 0
  // All of the set, or one rep with its lowering.
  const [from, to] = useMemo(() => {
    const r = track?.reps[sel]
    if (!r) return [0, len]
    const ts = [r.low, r.high, r.up0, r.up1, r.down0, r.down1].filter(x => x >= 0)
    return [Math.max(0, Math.min(...ts) - 0.15), Math.min(len, Math.max(...ts) + 0.15)]
  }, [track, sel, len])
  useEffect(() => { clock.current = from; setAt(from) }, [from, to])
  useEffect(() => {
    if (!playing || !track) return undefined
    let id = 0, last = 0
    const tick = now => {
      id = requestAnimationFrame(tick)
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
      last = now
      let next = clock.current + dt * rate
      if (next > to) next = from
      clock.current = next
      setAt(next)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, track, rate, from, to])

  const bar = track?.points.find(p => p.id === 'bar') || track?.points[0]
  const paths = useMemo(() => {
    if (!track || !bar) return null
    const r = track.reps[sel]
    return { all: pathOf(track, bar, 0, len), up: r ? pathOf(track, bar, r.up0, r.up1) : '', down: r && r.down0 >= 0 ? pathOf(track, bar, r.down0, r.down1) : '' }
  }, [track, bar, sel, len])
  const now = track ? Object.fromEntries(track.points.map(p => [p.id, placeAt(track, p, at)])) : {}
  const dot = bar && now[bar.id]
  const doing = track ? track.reps.findIndex(r => at >= (r.down0 >= 0 ? Math.min(r.down0, r.up0) : r.up0) && at <= Math.max(r.up1, r.down1)) : -1
  const grid = []
  if (box) for (let y = Math.ceil(box.y / GRID) * GRID; y < box.y + box.h; y += GRID) grid.push(y)

  return <div className="mo-player">
    {track && box && <>
      <div className="mo-stage" dir="ltr">
        <svg viewBox={`${box.x} ${-(box.y + box.h)} ${box.w} ${box.h}`} role="img" aria-label={t('How the load moved')}>
          {grid.map(y => <line key={y} className="mo-grid" x1={box.x} x2={box.x + box.w} y1={-y} y2={-y} />)}
          <path className="mo-path" d={paths.all} />
          {paths.down && <path className="mo-path down" d={paths.down} />}
          {paths.up && <path className="mo-path up" d={paths.up} />}
          <path className="mo-path trail" d={pathOf(track, bar, Math.max(from, at - 0.5), at)} />
          {BONES.map(([a, b]) => now[a] && now[b] && <line key={a + b} className="mo-bone" x1={now[a].x} y1={-now[a].y} x2={now[b].x} y2={-now[b].y} />)}
          {dot && <circle className="mo-dot" cx={dot.x} cy={-dot.y} r={box.h * 0.022} />}
        </svg>
        {doing >= 0 && <span className="mo-now">{t('Rep {0}', doing + 1)}</span>}
      </div>
      <div className="fv-bar">
        <button type="button" className="iconbtn" aria-label={playing ? t('Pause') : t('Play')} onClick={() => setPlaying(p => !p)}><Icon name={playing ? 'pause' : 'play'} /></button>
        <div className="mo-seek" data-swipe-ignore><Slider value={at} min={from} max={Math.max(from + 0.01, to)} step={0.01} ariaLabel={t('Moment of the set')}
          onChange={v => { setPlaying(false); clock.current = v; setAt(v) }} /></div>
        <div className="fv-speed" role="group" aria-label={t('Playback speed')}>
          {[0.5, 1].map(r => <button key={r} type="button" className={'chip' + (rate === r ? ' on' : '')} aria-pressed={rate === r} onClick={() => setRate(r)} dir="ltr">{r === 0.5 ? '0.5×' : '1×'}</button>)}
        </div>
      </div>
    </>}
    {!track && m && <div className="small dim">{status === 'loading' ? t('Loading…') : status === 'elsewhere' ? t('The movement is on the phone that measured it') : t('The movement isn’t on this device')}</div>}
    {n && <>
      <RepColumns reps={n.reps} sel={sel} onPick={track ? setSel : undefined} />
      <RepTable reps={n.reps} sel={sel} />
    </>}
    {onRemove && <button type="button" className="mo-remove" onClick={onRemove}><Icon name="trash" />{t('Remove measurement')}</button>}
  </div>
}
