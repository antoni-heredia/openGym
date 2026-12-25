// Measuring a set with the camera (lib/motion): lean the phone against something and lift. It goes
// by a coloured disc on the bar (tapped once), by the lifter's own body, or by both: the disc for
// the speed, the body for the figure, the reps of a curl and its angles. It sees the set begin and
// end by itself, says how it went, keeps it on the set it belongs to and waits for the next one, so
// between sets nobody has to touch the phone.
//
// What it keeps are numbers and the way the points moved, never the picture. It never ticks a set or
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
import { trackOf } from '../lib/motion/codec.ts'
import { bodyFirst, bodyOf, clearerSide, figureOf, jointsOf, leadOf, leadPoint, restsAt, sideOn, trunkMm, trunkOf } from '../lib/motion/body.ts'
import { createCalm, glowOf, REST_GLOW } from '../lib/motion/figure.ts'
import { createPoseFinder } from '../lib/motion/pose.ts'
import { attachMotion, detachMotion, motionFile, motionOf, motionStaysHere, nextToMeasure, summaryOf } from '../lib/motion/set-motion.ts'
import { discMm, setDiscMm, saysResult, setSaysResult, DISC_MM } from '../lib/motion/prefs.ts'
import { fmtSec, fmtSpeed, motionLine, RepColumns } from './MotionPlayer.jsx'
import { musclesOf } from '../lib/muscles.ts'
import BodyFigure from './BodyFigure.jsx'
import { Button, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'

const toast = m => useUI.getState().toast(m)
const LOST = 1.2            // s without the disc before the screen says so
const LOOK = 10             // poses before an arm is picked to go by
const POSES = 4800          // kept of the last minutes, for the figure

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
  const [size, setSize] = useState(null)        // the camera's picture, in pixels
  const [hint, setHint] = useState(null)        // why the last tap did not do
  const [phase, setPhase] = useState('aim')     // aim, ready, lost or lifting
  const [reps, setReps] = useState([])
  const [last, setLast] = useState(null)        // the set just measured: { n, set, kept, file, summary }
  const [mm, setMm] = useState(discMm)
  const [says, setSays] = useState(saysResult)
  const [small, setSmall] = useState(false)
  const [target, setTarget] = useState(() => nextToMeasure(entry, at.set) ?? at.set)
  const box = useRef({ read: null, tracker: null, session: null, up: UPRIGHT, poses: [], side: null, finder: null })
  const ex = exOr(entry?.id)
  const axis = ex.eq === 'sled machine' ? 'path' : 'vertical'
  const lead = useRef(leadOf(ex)).current
  const [body, setBody] = useState(() => bodyFirst(ex))
  const [byDisc, setByDisc] = useState(false)
  const [figure, setFigure] = useState(null)    // { joints, glow, near }: the body as it stands now
  const [ending, setEnding] = useState(null)    // seconds until the set ends by itself, once it is close
  const work = useRef(musclesOf(ex)).current
  const [aside, setAside] = useState(null)      // the lifter seen from the side: true, false, or not seen yet
  // What the frame loop reads without being started again.
  const now = useRef({})
  now.current = { S, user, config, target, says, mm, body }
  useWakeLock(true)

  const trunk = trunkMm(S.heightCm)
  const newSession = width => createSession({ mm: width, axis, up: box.current.up })
  // By the body: its point already comes with up as up (body.ts leadPoint).
  const bodySession = () => createSession({ mm: trunk, body: true, rests: restsAt(ex, lead) })

  const follow = (picked, t0, lost = false) => {
    const v = video.current
    known = picked
    box.current.tracker = createTracker({ width: v.videoWidth, height: v.videoHeight }, picked, t0, { lost })
    box.current.session = newSession(now.current.mm)
    box.current.state = null
    setByDisc(true)
    setHint(null)
    setSmall(!lost && picked.disc.d < GOOD_D)
    setPhase(lost ? 'lost' : 'ready')
  }

  // What was seen of the lifter during `set`, joined to it: the figure and each rep's angles.
  const complete = set => {
    const b = box.current, first = set.samples[0]?.t ?? 0, end = set.samples.at(-1)?.t ?? 0
    const seen = b.poses.filter(p => p.t >= first && p.t <= end)
    const side = b.side || (lead ? clearerSide(seen.map(p => p.pose), lead) : 'r')
    const enough = seen.length > 12
    const figure = enough ? figureOf(seen, lead, side, b.up, set.mmPerPx).map(p => ({ ...p, every: 2 })) : []
    const bar = b.tracker ? [{ id: 'bar', samples: set.samples }] : []
    return {
      ...set, byBody: !b.tracker,
      track: trackOf([...bar, ...figure], set.analysis.reps),
      body: enough && lead ? { angle: lead.angle, reps: bodyOf(seen, set.analysis.reps, lead, side, b.up), only: !b.tracker } : null,
    }
  }
  const store = async (set, index) => {
    const c = now.current
    const summary = summaryOf(set.analysis, { body: set.body })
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

  const finish = async raw => {
    const set = complete(raw)
    const { target: index, says: aloud } = now.current
    const n = motionOf({ motion: summaryOf(set.analysis, { body: set.body }) })
    if (!n) return
    const sure = isSure(set.analysis, set.byBody) && index != null
    setLast({ n, set, index, kept: false, sure })
    if (aloud) tell(t('Set done') + '. ' + tn('{0} rep', '{0} reps', n.reps.length) + (n.loss > 0.05 ? '. ' + t('{0}% slower at the end', Math.round(n.loss * 100)) : ''))
    if (sure) await keep(set, index)
  }
  const keep = async (set, index) => {
    if (!await store(set, index)) return
    setLast(l => (l && l.set === set ? { ...l, index, kept: true } : l))
    const active = useStore.getState().S.active
    setTarget(nextToMeasure(active?.entries?.[at.entry], index))
  }
  // Said on the phone's own voice, over the music. `cut`: at once, in place of what is being said.
  const tell = (text, cut = false) => {
    if (!now.current.says) return
    speak(text, { ...voiceOpts(now.current.S), queue: !cut }).then(ok => {
      if (ok || box.current.mute) return
      box.current.mute = true
      toast(t('This phone has no voice to say it with.'))
    }).catch(() => {})
  }
  const calls = useRef({})
  calls.current = { finish, complete, store }

  // One step of the session, whoever feeds it: the disc on every frame, or the body on its own.
  const step = (p, lost) => {
    const b = box.current
    const state = p === 'lifting' ? 'lifting' : lost ? 'lost' : 'ready'
    if (state !== b.state) {
      b.state = state; setPhase(state)
      if (state === 'lifting') { setLast(null); b.shown = 0; b.told = 0 }
      // Once per opening: from three metres away it says that it sees you, and that it can be heard.
      if (state === 'ready' && !b.greeted) { b.greeted = true; tell(t('Ready to measure')) }
    }
    const { reps: seen } = b.session.analysis
    // A rep counts halfway up; its speed and its time are only right once it is up.
    const top = seen[seen.length - 1], sign = top ? seen.length + ':' + top.up.t1.toFixed(1) : ''
    if (p === 'lifting' && sign !== b.sign) {
      b.sign = sign; b.shown = seen.length
      setReps(seen.map(r => ({ mean: r.up.mean, up: r.up.t1 - r.up.t0 })))
      if (seen.length > b.told) { b.told = seen.length; tell(String(seen.length), true) }
    }
    const left = p === 'lifting' ? Math.ceil(b.session.endsIn(b.time)) : Infinity
    const near = left > 0 && left <= 3 ? left : null
    if (near !== b.near) { b.near = near; setEnding(near) }
    if (p === 'done') end()
  }
  // The set is over: by itself, or because someone said so.
  const end = () => {
    const b = box.current, set = b.session?.take(true)
    b.state = null; b.shown = 0; b.near = null
    setEnding(null); setPhase('ready')
    if (set) calls.current.finish(set)
  }

  const onPose = (pose, time) => {
    const b = box.current
    b.poses.push({ t: time, pose })
    if (b.poses.length > POSES) b.poses.splice(0, 600)
    b.pose = { t: time, pose }
    const view = sideOn(pose)
    b.view = view === null ? b.view ?? null : (b.view ?? (view ? 1 : 0)) * 0.9 + (view ? 0.1 : 0)
    const looks = b.view == null ? null : b.view > 0.5
    if (looks !== b.looks) { b.looks = looks; setAside(looks) }
    // The muscles light up with the load: by the followed joint, or by the disc when there is one.
    const size = trunkOf(pose) || 1
    if (lead && !b.tracker && b.side) { const p = leadPoint(pose, lead, b.side, b.up, trunk); if (p) moved(b, time, -p.y / size) }
    else if (b.tracker?.lostFor(time) < 0.3) { const d = b.tracker.disc; moved(b, time, (d.x * b.up.x + d.y * b.up.y) / size) }
    b.calm ||= createCalm()
    setFigure({ joints: b.calm(jointsOf(pose), time, size), glow: b.glow ?? REST_GLOW, near: b.side || clearerSide([pose], lead || { by: 'angle', angle: 'elbow', sign: 1 }) })
    if (b.tracker || !lead) return
    // The arm to go by is picked while nothing is happening, and kept through the set.
    if (!b.session) { b.session = bodySession(); b.seenAt = -Infinity }
    if (b.session.phase === 'ready' && b.poses.length >= LOOK && b.poses.length % LOOK === 0) {
      const side = clearerSide(b.poses.slice(-3 * LOOK).map(p => p.pose), lead)
      if (side !== b.side && b.session.analysis.reps.length === 0) { b.side = side; b.session = bodySession() }
    }
    const point = b.side ? leadPoint(pose, lead, b.side, b.up, trunk) : null
    if (point) b.seenAt = time
    step(b.session.push(time, point), time - b.seenAt > LOST)
  }
  calls.current.onPose = onPose
  calls.current.step = step

  // The camera, and what happens on each of its frames.
  useEffect(() => {
    const v = video.current
    let stop = null, offFrames = null, done = false
    const measure = () => { if (v.videoWidth) setSize({ w: v.videoWidth, h: v.videoHeight }) }
    const offUp = watchUp(up => { box.current.up = up; if (box.current.session?.phase === 'ready') box.current.session.setUp(up) })
    v.addEventListener('loadedmetadata', measure)
    v.addEventListener('resize', measure)
    const frame = time => {
      const b = box.current
      if (!v.videoWidth) return
      b.time = time
      if (now.current.body) b.finder?.offer(v, time)
      if (!b.tracker && known && !b.tried && !now.current.body) { b.tried = true; follow(known, time, true) }
      const disc = b.tracker ? b.tracker.next(b.read, time) : null
      if (b.tracker) calls.current.step(b.session.push(time, disc), b.tracker.lostFor(time) > LOST)
      draw(ring.current, v, disc)
      if (b.pose && time - b.pose.t > 0.8) { b.pose = null; setFigure(null) }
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
      const raw = box.current.session?.take(true)
      if (raw && isSure(raw.analysis, !box.current.tracker) && now.current.target != null) calls.current.store(calls.current.complete(raw), now.current.target)
      box.current.session = null
    }
  }, [])

  // The model of the body, only while it is wanted: it loads on the first use.
  useEffect(() => {
    if (!body) return undefined
    const b = box.current
    let over = false
    b.finder = createPoseFinder({
      on: (pose, time) => { if (!over) calls.current.onPose(pose, time) },
      failed: () => { if (over) return; over = true; toast(t('The body can’t be followed on this device.')); setBody(false) },
    })
    return () => {
      over = true
      b.finder?.close(); b.finder = null; b.pose = null; b.calm = null; b.trail = null
      setFigure(null)
      if (!b.tracker) { b.session = null; b.state = null; setPhase('aim') }
    }
  }, [body])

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
    if (box.current.tracker && phase !== 'lifting') box.current.session = newSession(n)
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
    : body && !byDisc && lead && (phase === 'aim' || phase === 'lost') ? t('Step into the picture')
    : phase === 'aim' ? t('Tap the disc on the bar')
    : phase === 'lost' ? t('Looking for the disc')
    : phase === 'lifting' ? (ending ? t('Set done in {0}', ending) : null)
    : phase === 'ready' ? (byDisc && small ? t('Closer would be better') : body && aside === false ? t('Ready. From the side you also get angles') : t('Ready to measure'))
    : null
  return <div className="mviewer mo-measure" role="dialog" aria-modal="true" aria-label={t('Measure')}>
    <div className="mviewer-bar">
      <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}><Icon name="xmark" /></button>
      <span className="mviewer-count">{exerciseNameText(ex)}</span>
      <button type="button" className={'iconbtn' + (body ? '' : ' off')} aria-label={t('Follow the body')} aria-pressed={body} disabled={phase === 'lifting'} onClick={() => setBody(!body)}><Icon name="person" /></button>
      <button type="button" className={'iconbtn' + (says ? '' : ' off')} aria-label={t('Say the result')} aria-pressed={says} onClick={() => { setSays(!says); setSaysResult(!says) }}><Icon name="speaker" /></button>
    </div>
    <div className="pp-cam-stage" dir="ltr">
      <div className="pp-cam-frame" style={size ? { '--r': size.w / size.h } : undefined} onClick={tap}>
        <video ref={video} playsInline muted autoPlay />
        {figure && size && <svg className="mo-ring" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <BodyFigure live joints={figure.joints} kind={S.body === 'female' ? 'female' : 'male'} work={work} glow={figure.glow} near={figure.near} />
        </svg>}
        <canvas ref={ring} className="mo-ring" />
      </div>
      {error && <div className="pp-cam-error">{error === 'denied'
        ? t('Camera access was denied. Allow it in your browser and try again.')
        : t('No camera available here.')}</div>}
      {phase === 'lifting' && <div className="mo-big" aria-live="polite">
        <b>{reps.length}</b>
        {reps.length > 0 && <span dir="auto">{byDisc ? t('{0} m/s', fmtSpeed(reps[reps.length - 1].mean)) : t('{0} s up', fmtSec(reps[reps.length - 1].up))}</span>}
      </div>}
      {phase !== 'lifting' && last && <div className="mo-big done"><b>{last.n.reps.length}</b><span dir="auto">{motionLine(last.n)}</span></div>}
      {(hint || (live && say)) && <div className={'mo-say' + (hint ? ' warn' : phase === 'ready' && !small ? ' ok' : '')} role="status" dir="auto">{hint ? PICK_ERROR()[hint] : say}</div>}
    </div>
    <div className="mo-controls">
      {phase === 'lifting' && <Button variant="primary" className="mo-end" icon="check" onClick={end}>{t('End set')}</Button>}
      {last && phase !== 'lifting' && <div className="mo-last">
        <RepColumns reps={last.n.reps} rough={last.n.by === 'body'} />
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
      {phase !== 'lifting' && !last && (byDisc || !body || !lead) && <div className="mo-disc">
        <span>{t('Disc width')}</span>
        <Stepper value={mm / 10} step={DISC_MM.step / 10} min={DISC_MM.min / 10} max={DISC_MM.max / 10} unit="cm" ariaLabel={t('Disc width')} onChange={v => resize(Math.round(v * 10))} />
      </div>}
    </div>
  </div>
}

// How brightly the muscles are lit, from the height of the load (in trunks) over the last moments.
function moved(b, t, h) {
  b.trail = [...(b.trail || []).filter(p => t - p.t < 0.3 && t > p.t), { t, h }]
  const a = b.trail[0]
  if (t - a.t < 0.1) return
  const to = glowOf((h - a.h) / (t - a.t)), from = b.glow ?? REST_GLOW
  // On at once, off slowly: a muscle does not blink at the top of a rep.
  b.glow = from + (to > from ? 0.65 : 0.22) * (to - from)
}

// The ring around the disc, on a canvas the size of the frame.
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
