// Measuring a set with the camera (lib/motion): lean the phone against something with the bar in
// view, tap the coloured disc on its end once, and lift. It sees the set begin and end by itself,
// says how it went, keeps it on the set it belongs to and waits for the next one, so between sets
// nobody has to touch the phone.
//
// What it keeps are numbers and the path of the disc, never the picture. It never ticks a set or
// changes its reps or weight. A single lift alone may be someone loading the bar, so that one is
// only kept after a tap (session.ts isSure).
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { exerciseNameText } from '../lib/format.ts'
import { exOr } from '../lib/exercises.ts'
import { setLabel } from '../lib/history.ts'
import { speedUnitOf } from '../lib/speed.js'
import { viewEntry } from '../lib/ex-unit.js'
import { isWarmupRow } from '../lib/workout-model.ts'
import { useWakeLock } from '../lib/wakelock.js'
import { speak, voiceOpts } from '../lib/speech.js'
import { mediaStore } from '../lib/media-store.js'
import { openCamera, onFrames, readerOf } from '../lib/motion/camera.ts'
import { createTracker, pickDisc, GOOD_D } from '../lib/motion/track.ts'
import { createSession, isSure, UPRIGHT } from '../lib/motion/session.ts'
import { watchUp } from '../lib/motion/gravity.ts'
import { attachMotion, detachMotion, motionFile, motionOf, motionStaysHere, nextToMeasure, summaryOf } from '../lib/motion/set-motion.ts'
import { discMm, setDiscMm, saysResult, setSaysResult, DISC_MM } from '../lib/motion/prefs.ts'
import { fmtSpeed, motionLine, RepColumns } from './MotionPlayer.jsx'
import { Button, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'

const toast = m => useUI.getState().toast(m)
const LOST = 1.2            // s without the disc before the screen says so

// The disc of the last time, so the next set of the workout needs no tap.
let known = null

/** Opens the measuring screen on set `at` ({ entry, set }) of the session in progress. */
export function measureSet(at) {
  useUI.getState().openSheet(close => <MeasureSet at={at} close={close} />, { kind: 'viewer' })
}

const PICK_ERROR = () => ({
  dull: t('That has no strong colour. Tap the coloured disc.'),
  small: t('Too small. Bring the phone closer.'),
  big: t('Too much of that colour. Tap the disc on the bar.'),
  shape: t('That isn’t round. Film straight from the side.'),
})

export default function MeasureSet({ at, close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const entry = S.active?.entries?.[at.entry]
  const video = useRef(null)
  const ring = useRef(null)
  const [error, setError] = useState(null)      // null, 'denied' or 'unavailable'
  const [live, setLive] = useState(false)
  const [ratio, setRatio] = useState(null)
  const [hint, setHint] = useState(null)        // why the last tap did not do
  const [phase, setPhase] = useState('aim')     // aim, ready, lost or lifting
  const [reps, setReps] = useState([])
  const [last, setLast] = useState(null)        // the set just measured: { n, set, kept, file, summary }
  const [mm, setMm] = useState(discMm)
  const [says, setSays] = useState(saysResult)
  const [small, setSmall] = useState(false)
  const [target, setTarget] = useState(() => nextToMeasure(entry, at.set) ?? at.set)
  const box = useRef({ read: null, tracker: null, session: null, up: UPRIGHT })
  // What the frame loop reads without being started again.
  const now = useRef({})
  now.current = { S, user, config, target, says, mm }
  useWakeLock(true)

  const ex = exOr(entry?.id)
  const axis = ex.eq === 'sled machine' ? 'path' : 'vertical'
  const newSession = width => createSession({ mm: width, axis, up: box.current.up })

  const follow = (picked, t0, lost = false) => {
    const v = video.current
    known = picked
    box.current.tracker = createTracker({ width: v.videoWidth, height: v.videoHeight }, picked, t0, { lost })
    box.current.session = newSession(now.current.mm)
    setHint(null)
    setSmall(!lost && picked.disc.d < GOOD_D)
    setPhase(lost ? 'lost' : 'ready')
  }

  const store = async (set, index) => {
    const c = now.current
    const summary = summaryOf(set.analysis)
    let file = null
    if (set.track) {
      try {
        file = await motionFile(set.track)
        await mediaStore.put(file.ref.hash, file.blob, { mime: file.ref.mime, pending: true })
      } catch { file = null }   // no room, or a private window: the numbers are kept all the same
    }
    let kept = false
    update(s => { kept = attachMotion(s, { entry: at.entry, set: index }, summary, file?.ref || null, { local: motionStaysHere(c.user, c.config) }) })
    if (!kept) toast(t('That set is gone.'))
    return kept
  }

  const finish = async set => {
    const { target: index, says: aloud } = now.current
    const n = motionOf({ motion: summaryOf(set.analysis) })
    if (!n) return
    const sure = isSure(set.analysis) && index != null
    setLast({ n, set, index, kept: false, sure })
    if (aloud) speak(tn('{0} rep', '{0} reps', n.reps.length) + (n.loss != null ? '. ' + t('{0}% slower at the end', Math.round(n.loss * 100)) : ''), voiceOpts(now.current.S))
    if (sure) await keep(set, index)
  }
  const keep = async (set, index) => {
    if (!await store(set, index)) return
    setLast(l => (l && l.set === set ? { ...l, index, kept: true } : l))
    const active = useStore.getState().S.active
    setTarget(nextToMeasure(active?.entries?.[at.entry], index))
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  // The camera, and what happens on each of its frames.
  useEffect(() => {
    const v = video.current
    let stop = null, offFrames = null, done = false, shown = 0
    const measure = () => { if (v.videoWidth) setRatio(v.videoWidth / v.videoHeight) }
    const offUp = watchUp(up => { box.current.up = up; if (box.current.session?.phase === 'ready') box.current.session.setUp(up) })
    v.addEventListener('loadedmetadata', measure)
    v.addEventListener('resize', measure)
    const frame = time => {
      const b = box.current
      if (!v.videoWidth) return
      b.time = time
      if (!b.tracker) { if (known && !b.tried) { b.tried = true; follow(known, time, true) } return }
      const disc = b.tracker.next(b.read, time)
      const p = b.session.push(time, disc)
      draw(ring.current, v, disc)
      const lost = b.tracker.lostFor(time) > LOST
      const state = p === 'lifting' ? 'lifting' : lost ? 'lost' : 'ready'
      if (state !== b.state) { b.state = state; setPhase(state); if (state === 'lifting') { setLast(null); shown = 0 } }
      const count = b.session.analysis.reps.length
      if (p === 'lifting' && count !== shown) { shown = count; setReps(b.session.analysis.reps.map(r => ({ mean: r.up.mean }))) }
      if (p === 'done') { const set = b.session.take(); b.state = null; shown = 0; if (set) finishRef.current(set) }
    }
    ;(async () => {
      let off
      try { off = await openCamera(v) } catch (e) { if (!done) setError(e === 'denied' ? 'denied' : 'unavailable'); return }
      if (done) { off(); return }
      stop = off
      box.current.read = readerOf(v)
      measure()
      setLive(true)
      offFrames = onFrames(v, frame)
    })()
    return () => {
      done = true
      offFrames?.()
      offUp()
      v.removeEventListener('loadedmetadata', measure)
      v.removeEventListener('resize', measure)
      stop?.()
      // Closed in the middle of a set, or before it was seen to end: what was done counts.
      const set = box.current.session?.take(true)
      if (set && isSure(set.analysis) && now.current.target != null) store(set, now.current.target)
      box.current.session = null
    }
  }, [])

  const tap = e => {
    const v = video.current, b = box.current
    if (!live || !b.read || phase === 'lifting') return
    const r = v.getBoundingClientRect()
    if (!r.width || !v.videoWidth) return
    const got = pickDisc(b.read, { width: v.videoWidth, height: v.videoHeight }, ((e.clientX - r.left) / r.width) * v.videoWidth, ((e.clientY - r.top) / r.height) * v.videoHeight)
    if (typeof got === 'string') { setHint(got); return }
    follow(got, b.time ?? 0)
  }
  const resize = n => {
    setMm(n); setDiscMm(n)
    if (box.current.session && phase !== 'lifting') box.current.session = newSession(n)
  }

  const rows = viewEntry(S, entry)?.sets || []
  const name = i => {
    if (i == null || !rows[i]) return t('No set left')
    const warm = isWarmupRow(rows[i])
    return (warm ? t('Warm-up') : t('Set {0}', rows.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length)) + ' · ' + setLabel(entry.id, rows[i], entry.target, speedUnitOf(S))
  }
  const move = d => setTarget(i => Math.min(rows.length - 1, Math.max(0, (i ?? rows.length - (d < 0 ? 0 : 1)) + d)))
  const drop = () => { update(s => { detachMotion(s, { entry: at.entry, set: last.index }) }); setTarget(last.index); setLast(null) }

  const say = error ? null
    : phase === 'aim' ? t('Tap the disc on the bar')
    : phase === 'lost' ? t('Looking for the disc')
    : phase === 'ready' ? (small ? t('Closer would be better') : t('Ready'))
    : null
  return <div className="mviewer mo-measure" role="dialog" aria-modal="true" aria-label={t('Measure')}>
    <div className="mviewer-bar">
      <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}><Icon name="xmark" /></button>
      <span className="mviewer-count">{exerciseNameText(ex)}</span>
      <button type="button" className={'iconbtn' + (says ? '' : ' off')} aria-label={t('Say the result')} aria-pressed={says} onClick={() => { setSays(!says); setSaysResult(!says) }}><Icon name="speaker" /></button>
    </div>
    <div className="pp-cam-stage" dir="ltr">
      <div className="pp-cam-frame" style={ratio ? { '--r': ratio } : undefined} onClick={tap}>
        <video ref={video} playsInline muted autoPlay />
        <canvas ref={ring} className="mo-ring" />
      </div>
      {error && <div className="pp-cam-error">{error === 'denied'
        ? t('Camera access was denied. Allow it in your browser and try again.')
        : t('No camera available here.')}</div>}
      {phase === 'lifting' && <div className="mo-big" aria-live="polite">
        <b>{reps.length}</b>
        {reps.length > 0 && <span>{t('{0} m/s', fmtSpeed(reps[reps.length - 1].mean))}</span>}
      </div>}
      {phase !== 'lifting' && last && <div className="mo-big done"><b>{last.n.reps.length}</b><span>{motionLine(last.n)}</span></div>}
      {(hint || (live && say)) && phase !== 'lifting' && <div className={'mo-say' + (hint ? ' warn' : phase === 'ready' && !small ? ' ok' : '')} role="status">{hint ? PICK_ERROR()[hint] : say}</div>}
    </div>
    <div className="mo-controls">
      {last && phase !== 'lifting' && <div className="mo-last">
        <RepColumns reps={last.n.reps} />
        <div className="mo-last-row">
          <span>{last.kept ? t('Saved with {0}', name(last.index)) : last.sure ? t('Saving…') : name(target)}</span>
          {last.kept ? <Button size="sm" variant="tinted" icon="trash" onClick={drop}>{t('Remove')}</Button>
            : !last.sure && <>
              <Button size="sm" variant="ghost" onClick={() => setLast(null)}>{t('Discard')}</Button>
              <Button size="sm" variant="primary" disabled={target == null} onClick={() => keep(last.set, target)}>{t('Save')}</Button>
            </>}
        </div>
      </div>}
      <div className="mo-target">
        <button type="button" className="iconbtn" aria-label={t('Previous set')} disabled={target === 0} onClick={() => move(-1)}><Icon name="chevronLeft" /></button>
        <span><small>{t('Next up')}</small>{name(target)}</span>
        <button type="button" className="iconbtn" aria-label={t('Next set')} disabled={target != null && target >= rows.length - 1} onClick={() => move(1)}><Icon name="chevronRight" /></button>
      </div>
      {phase !== 'lifting' && !last && <div className="mo-disc">
        <span>{t('Disc width')}</span>
        <Stepper value={mm / 10} step={DISC_MM.step / 10} min={DISC_MM.min / 10} max={DISC_MM.max / 10} unit="cm" ariaLabel={t('Disc width')} onChange={v => resize(Math.round(v * 10))} />
      </div>}
    </div>
  </div>
}

// A ring around the disc, on a canvas the size of the frame.
function draw(canvas, video, disc) {
  if (!canvas) return
  if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) { canvas.width = video.videoWidth; canvas.height = video.videoHeight }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!disc) return
  ctx.lineWidth = Math.max(3, canvas.width / 180)
  ctx.strokeStyle = '#fff'
  ctx.beginPath()
  ctx.arc(disc.x, disc.y, disc.d / 2 + ctx.lineWidth * 1.5, 0, 2 * Math.PI)
  ctx.stroke()
}
