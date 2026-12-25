// @vitest-environment happy-dom
// Measuring a set on screen (components/MeasureSet.jsx, MotionPlayer.jsx) with the camera and the
// pixels swapped out: a tap on the disc, a made-up set, and what ends up on which set. The motion
// itself is lib/motion's, with its own tests.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

const said = vi.hoisted(() => [])
vi.mock('../lib/speech.js', async o => ({ ...await o(), speak: async (text, opts) => { said.push([text, opts.queue]); return true } }))
const cam = vi.hoisted(() => ({ frame: null, stopped: 0, fail: null, disc: null }))
vi.mock('../lib/motion/camera.ts', () => ({
  openCamera: async v => {
    if (cam.fail) throw cam.fail
    Object.defineProperty(v, 'videoWidth', { value: 720, configurable: true })
    Object.defineProperty(v, 'videoHeight', { value: 1280, configurable: true })
    v.getBoundingClientRect = () => ({ left: 0, top: 0, width: 360, height: 640 })
    return () => { cam.stopped++ }
  },
  onFrames: (v, on) => { cam.frame = on; return () => { cam.frame = null } },
  readerOf: () => () => null,
}))
vi.mock('../lib/motion/track.ts', () => ({
  GOOD_D: 28,
  pickDisc: () => cam.pick,
  createTracker: (f, p, t0) => { let seen = t0; return { next: (r, t) => { if (cam.disc) seen = t; return cam.disc }, lostFor: t => t - seen } },
}))

const pose = vi.hoisted(() => ({ on: null, closed: 0, failed: null }))
vi.mock('../lib/motion/pose.ts', () => ({ createPoseFinder: o => { pose.on = o.on; pose.failed = o.failed; return { offer() {}, rate: 15, close: () => { pose.closed++ } } } }))

import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { _setLangState } from '../lib/i18n-core.ts'
import { bindUI } from './ui.jsx'
import { createMediaStore, memoryBackend, _setMediaStore, mediaStore } from '../lib/media-store.js'
import { motionOf, motionRefOf } from '../lib/motion/set-motion.ts'
import { benchSet, filmed } from '../lib/motion/synth.test-util.ts'
import { measureSet } from './MeasureSet.jsx'
import MotionPlayer, { MotionBadge, motionLine } from './MotionPlayer.jsx'

bindUI(useUI)
const mounted = []
const sets = () => useStore.getState().S.active.entries[0].sets
const disc = (x, y) => ({ x: 360 + (x * 1000 * 50) / 80, y: 900 - (y * 1000 * 50) / 80, d: 50, area: 1960, round: 1 })
const row = (extra = {}) => ({ w: 80, r: 6, done: false, ...extra })

function render(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(el))
  return host
}
async function open(at = { entry: 0, set: 1 }) {
  measureSet(at)
  const sheet = useUI.getState().sheets.at(-1)
  let host
  await act(async () => { host = render(sheet.render(() => useUI.getState().closeSheet(sheet.id))) })
  await act(async () => {})
  return host
}
// Keeping a set hashes and stores a file first: wait for what is expected, not for a while.
const until = async ok => { for (let i = 0; i < 300 && !ok(); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)) }); expect(ok()).toBeTruthy() }
const settled = () => until(() => !document.body.textContent.includes('Saving…'))
const tapDisc = async host => { await act(async () => { host.querySelector('.pp-cam-frame').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 180, clientY: 450 })) }) }
async function lift(ups, t0 = 0, tail = 7) {
  const legs = [{ to: 0.38, sec: 1.5 }, ...benchSet(ups), { to: 0.38, sec: tail }]
  await act(async () => { for (const p of filmed(legs, { from: 0.38, seed: 4 })) { cam.disc = disc(p.x, p.y); cam.frame(t0 + p.t) } })
  await settled()
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  said.length = 0
  _setLangState('en')
  _setMediaStore(createMediaStore(memoryBackend()))
  Object.assign(cam, { frame: null, stopped: 0, fail: null, disc: null, pick: { colour: { h: 95, s: 0.8, v: 0.9 }, disc: disc(0, 0.38) } })
  useStore.setState({ S: { ...structuredClone(DEF), active: { id: 'w', d: '2026-12-24', entries: [{ id: '0025', target: { reps: 6, sets: 3 }, sets: [row({ phase: 'warmup' }), row(), row(), row()] }] } }, user: null, config: null })
})
afterEach(() => { act(() => { mounted.splice(0).forEach(r => r.unmount()) }); document.body.innerHTML = ''; useUI.getState().closeAll() })

describe('measuring', () => {
  it('keeps each set on its own row by itself, and touches nothing else on it', async () => {
    const host = await open()
    expect(host.textContent).toContain('Tap the disc on the bar')
    await tapDisc(host)
    await lift([1, 1.1, 1.3])
    expect(motionOf(sets()[1]).reps.length).toBe(3)
    expect(sets()[1]).toMatchObject({ w: 80, r: 6, done: false })
    expect(host.textContent).toContain('Saved with Set 1')
    expect(await mediaStore.has(motionRefOf(sets()[1]).hash)).toBe(true)
    await lift([1, 1], 100)
    expect(motionOf(sets()[2]).reps.length).toBe(2)
    expect(motionOf(sets()[1]).reps.length).toBe(3)
    expect(motionOf(sets()[0])).toBeNull()
  })
  it('takes a measurement back', async () => {
    const host = await open()
    await tapDisc(host)
    await lift([1, 1.1, 1.3])
    await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Remove').click() })
    expect(sets()[1]).toEqual(row())
  })
  it('asks before it keeps a single lift', async () => {
    const host = await open()
    await tapDisc(host)
    await lift([2])
    expect(motionOf(sets()[1])).toBeNull()
    await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Save').click() })
    await until(() => motionOf(sets()[1]))
    expect(motionOf(sets()[1]).reps.length).toBe(1)
  })
  it('closed right after the last rep, it keeps the set and lets go of the camera', async () => {
    const host = await open()
    await tapDisc(host)
    await lift([1, 1.1], 0, 0.5)
    expect(motionOf(sets()[1])).toBeNull()
    await act(async () => { mounted.pop().unmount() })
    await until(() => motionOf(sets()[1]))
    expect(motionOf(sets()[1]).reps.length).toBe(2)
    expect(cam.stopped).toBe(1)
  })
  it('says what is wrong with a tap, and with the camera', async () => {
    cam.pick = 'dull'
    const host = await open()
    await tapDisc(host)
    expect(host.textContent).toContain('no strong colour')
    cam.fail = 'denied'
    expect((await open()).textContent).toContain('Camera access was denied')
  })
  it('leaves the file on the phone when the server does not keep these', async () => {
    useStore.setState({ user: { id: 'u' }, config: { media: { sets: true } } })
    const host = await open()
    await tapDisc(host)
    await lift([1, 1])
    expect(motionRefOf(sets()[1]).local).toBe(true)
  })
})

describe('by the body', () => {
  // A curl seen from the side: the hand goes up and down 0.4 trunks beside a trunk of 200 px.
  const JO = ['nose', 'l_eye', 'r_eye', 'l_ear', 'r_ear', 'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist', 'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle']
  const body = y => { const m = { shoulder: [360, 500], elbow: [365, 630], wrist: [400, 740 - y * 180], hip: [360, 700], knee: [365, 890], ankle: [360, 1080] }; return JO.map(id => { const [x, h] = m[id.slice(2)] || [370, 440]; return { x: x + (id[0] === 'r' ? 8 : 0), y: h, c: id[0] === 'l' ? 0.8 : 0.5 } }) }
  const curl = async (n, tail = 8) => {
    const legs = [{ to: 0, sec: 2 }]
    for (let i = 0; i < n; i++) legs.push({ to: 1, sec: 1.2 }, { to: 1, sec: 0.3 }, { to: 0, sec: 1.3 }, { to: 0, sec: 0.4 })
    legs.push({ to: 0, sec: tail })
    await act(async () => { for (const p of filmed(legs, { fps: 15, noise: 0.01 })) pose.on(body(p.y), p.t) })
    await settled()
  }
  beforeEach(() => { pose.on = null; useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, entries: [{ ...s.S.active.entries[0], id: '0312' }] } } })) })
  it('a hammer curl needs no disc: reps, angles and the figure, on its set', async () => {
    const host = await open()
    expect(host.textContent).toContain('Step into the picture')
    await curl(4)
    const n = motionOf(sets()[1])
    expect(n).toMatchObject({ by: 'body', angle: 'elbow' })
    expect(n.reps.length).toBe(4)
    expect(n.reps[0].max - n.reps[0].min).toBeGreaterThan(40)
    expect(n.reps[0].swing).toBeLessThan(5)
    let view
    await act(async () => { view = render(<MotionPlayer m={motionRefOf(sets()[1])} n={n} autoPlay={false} />) })
    await until(() => !view.textContent.includes('Loading…'))
    expect(view.querySelectorAll('.mo-bone').length).toBe(12)
    expect(view.querySelectorAll('.bf-j').length).toBe(12)
    expect(view.textContent).toContain('Elbow')
    expect(view.textContent).not.toContain('m/s')
  })
  it('counts out loud, and says when the set is over', async () => {
    await open()
    await curl(4)
    expect(said.map(x => x[0])).toEqual(['Ready to measure', '1', '2', '3', '4', expect.stringMatching(/^Set done\. 4 reps/)])
    expect(said[2][1]).toBe(false)
  })
  it('says nothing with the speaker off', async () => {
    const host = await open()
    await act(async () => { host.querySelector('[aria-label="Say the result"]').click() })
    await curl(3)
    expect(said).toEqual([])
  })
  it('the set can be ended by hand, without waiting', async () => {
    const host = await open()
    await curl(4, 0.6)
    expect(motionOf(sets()[1])).toBeNull()
    expect(host.querySelector('.mo-big b').textContent).toBe('4')
    // How long the rep took, not how long it had taken when it was counted.
    expect(parseFloat(host.querySelector('.mo-big span').textContent)).toBeGreaterThan(0.7)
    await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === 'End set').click() })
    await until(() => motionOf(sets()[1]))
    expect(motionOf(sets()[1]).reps.length).toBe(4)
    expect([...host.querySelectorAll('button')].some(b => b.textContent === 'End set')).toBe(false)
  })
  it('stands the muscle drawing over the lifter, the biceps lit as the hand goes up', async () => {
    const host = await open()
    await act(async () => { await import('../lib/body-geometry.js'); await new Promise(r => setTimeout(r, 30)) })
    const at = async (from, to) => { await act(async () => { for (let i = 0; i <= 12; i++) pose.on(body(from + (to - from) * i / 12), (cam.t = (cam.t || 0) + 1 / 15)) }); return Number(host.querySelector('.bf').style.getPropertyValue('--glow')) }
    const still = await at(0, 0), up = await at(0, 1), down = await at(1, 0)
    expect(host.querySelectorAll('.bf-w').length).toBeGreaterThan(1)
    expect(host.querySelectorAll('.bf-j').length).toBe(12)
    expect(up).toBeGreaterThan(0.8)
    expect(still).toBeLessThan(0.3)
    expect(down).toBeLessThan(up)
  })
  it('switched off, or not possible here, it goes back to the disc', async () => {
    const host = await open()
    await act(async () => { host.querySelector('[aria-label="Follow the body"]').click() })
    expect(pose.closed).toBeGreaterThan(0)
    expect(host.textContent).toContain('Tap the disc on the bar')
    await act(async () => { host.querySelector('[aria-label="Follow the body"]').click() })
    await act(async () => { pose.failed('no wasm') })
    expect(host.textContent).toContain('Tap the disc on the bar')
  })
})

describe('watching it back', () => {
  const measured = async () => { const host = await open(); await tapDisc(host); await lift([1, 1.1, 1.5]); return sets()[1] }
  it('draws the path, a column and a row per rep, and follows the rep that is picked', async () => {
    const set = await measured()
    let host
    await act(async () => { host = render(<MotionPlayer m={motionRefOf(set)} n={motionOf(set)} autoPlay={false} />) })
    await until(() => !host.textContent.includes('Loading…'))
    expect(host.querySelector('.mo-dot')).not.toBeNull()
    expect(host.querySelectorAll('.mo-col').length).toBe(3)
    expect(host.querySelectorAll('.mo-table tbody tr').length).toBe(3)
    expect(host.querySelector('.mo-path.up')).toBeNull()
    await act(async () => { host.querySelectorAll('.mo-col')[2].click() })
    expect(host.querySelector('.mo-path.up').getAttribute('d').length).toBeGreaterThan(50)
    expect(host.querySelectorAll('.mo-table tr.on').length).toBe(1)
  })
  it('without the file, the numbers are still there', async () => {
    const set = await measured()
    _setMediaStore(createMediaStore(memoryBackend()))
    let host
    await act(async () => { host = render(<MotionPlayer m={{ ...motionRefOf(set), local: true }} n={motionOf(set)} />) })
    await until(() => !host.textContent.includes('Loading…'))
    expect(host.textContent).toContain('on the phone that measured it')
    expect(host.querySelectorAll('.mo-table tbody tr').length).toBe(3)
  })
  it('a badge says it in a line', async () => {
    const n = motionOf(await measured())
    expect(motionLine(n)).toMatch(/^0\.\d+ m\/s · \d+% slower$/)
    expect(render(<MotionBadge n={n} open={false} onToggle={() => {}} />).textContent).toContain('3 reps')
  })
})
