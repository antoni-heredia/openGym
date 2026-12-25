import { describe, it, expect } from 'vitest'
import { analyseSet } from './reps.ts'
import { trackOf, decodeTrack } from './codec.ts'
import { attachMotion, detachMotion, motionFile, motionOf, motionRefOf, motionStaysHere, nextToMeasure, summaryOf } from './set-motion.ts'
import { benchSet, filmed } from './synth.test-util.ts'
import { attachSetVideo, setVideoOf } from '../set-videos.js'
import { normalizeMediaRef, referencedHashes, uploadableFiles } from '../media-refs.js'
import { copyRowAt } from '../history/row-edit.ts'

const samples = filmed(benchSet([1, 1.1, 1.5]), { from: 0.38 })
const analysis = analyseSet(samples)
const track = trackOf([{ id: 'bar', samples }], analysis.reps)!
const video = { kind: 'video', hash: 'a'.repeat(64), mime: 'video/mp4', size: 1000, width: 720, height: 1280, dur: 9, codec: 'avc1', at: 1 }
const row = (extra = {}) => ({ w: 80, r: 6, done: false, ...extra })
const live = () => ({ active: { entries: [{ id: '0025', sets: [row({ phase: 'warmup' }), row(), row(), row()] }] } })

describe('the numbers of a set', () => {
  it('survive the way into the profile and back', () => {
    const m = motionOf({ motion: JSON.parse(JSON.stringify(summaryOf(analysis))) })!
    expect(m.reps.length).toBe(3)
    expect(m.reps[0]!.mean).toBeCloseTo(analysis.reps[0]!.up.mean, 2)
    expect(m.reps[0]!.rom).toBeCloseTo(0.38, 1)
    expect(m.loss).toBeCloseTo(analysis.loss!, 1)
  })
  it('take little room: six reps in under 400 bytes', () => {
    const six = analyseSet(filmed(benchSet([1, 1, 1, 1, 1, 1]), { from: 0.38 }))
    expect(JSON.stringify(summaryOf(six)).length).toBeLessThan(400)
  })
  it('are not believed when they make no sense', () => {
    for (const motion of [null, 3, {}, { v: 2, reps: [[1, 1, 1, 1, 1, 1, 0]] }, { v: 1, reps: [] }, { v: 1, reps: [[1, 2]] }, { v: 1, reps: [['x', 1, 1, 1, 1, 1, 0]] }, { v: 1, reps: [[1e9, 1, 1, 1, 1, 1, 0]] }]) {
      expect(motionOf({ motion })).toBeNull()
    }
  })
})

describe('on the session in progress', () => {
  it('keeps numbers and movement on the set, and nothing else changes', async () => {
    const s = live(), before = JSON.stringify(s.active.entries[0]!.sets[1])
    const { ref, blob } = await motionFile(track)
    expect(normalizeMediaRef(ref)).toMatchObject({ kind: 'motion', hash: ref.hash })
    expect(decodeTrack(new Uint8Array(await blob.arrayBuffer()))!.reps.length).toBe(3)
    expect(attachMotion(s, { entry: 0, set: 1 }, summaryOf(analysis), ref)).toBe(true)
    const set = s.active.entries[0]!.sets[1]!
    expect(motionRefOf(set)!.hash).toBe(ref.hash)
    expect(set).toMatchObject(JSON.parse(before))
    expect(detachMotion(s, { entry: 0, set: 1 })).toBe(true)
    expect(JSON.stringify(set)).toBe(before)
  })
  it('lives beside the form video, whichever comes first', async () => {
    const { ref } = await motionFile(track)
    for (const order of ['video', 'motion']) {
      const s = live(), at = { entry: 0, set: 1 }
      if (order === 'video') attachSetVideo(s, at, video)
      attachMotion(s, at, summaryOf(analysis), ref)
      if (order === 'motion') attachSetVideo(s, at, video)
      attachSetVideo(s, at, { ...video, hash: 'b'.repeat(64) })
      const set = s.active.entries[0]!.sets[1]!
      expect(setVideoOf(set)!.hash).toBe('b'.repeat(64))
      expect(motionRefOf(set)!.hash).toBe(ref.hash)
      detachMotion(s, at)
      expect(setVideoOf(set)).not.toBeNull()
    }
  })
  it('says no when the set is gone', () => {
    expect(attachMotion(live(), { entry: 0, set: 9 }, summaryOf(analysis), null)).toBe(false)
    expect(attachMotion({ active: null }, { entry: 0, set: 0 }, summaryOf(analysis), null)).toBe(false)
  })
  it('goes on to the next set by itself, past the warm-ups', () => {
    const s = live(), e = s.active.entries[0]!
    expect(nextToMeasure(e, 1)).toBe(1)
    attachMotion(s, { entry: 0, set: 1 }, summaryOf(analysis), null)
    expect(nextToMeasure(e, 1)).toBe(2)
    ;(e.sets[2] as { done: boolean }).done = true
    expect(nextToMeasure(e, 1)).toBe(3)
    ;(e.sets[3] as { done: boolean }).done = true
    expect(nextToMeasure(e, 1)).toBeNull()
    expect(nextToMeasure(e, 0)).toBe(0)
  })
  it('a copied set starts unmeasured', () => {
    const measured = { ...row(), done: true, motion: summaryOf(analysis), media: [video] }
    const copy = (copyRowAt([measured], 0) as unknown as Record<string, unknown>[])[1]!
    expect(copy.motion).toBeUndefined()
    expect(copy.media).toBeUndefined()
  })
})

describe('the file and the server', () => {
  it('is known to the clean-up, and only sent to a server that keeps it', async () => {
    const { ref } = await motionFile(track)
    const S = { workouts: [{ id: 'w', entries: [{ id: '0025', sets: [{ media: [ref] }] }] }] }
    expect(referencedHashes(S).has(ref.hash)).toBe(true)
    expect(uploadableFiles(S, { motion: false })).toEqual([])
    expect(uploadableFiles(S, { motion: true }).map(f => f.hash)).toEqual([ref.hash])
    expect(motionStaysHere({ id: 'u' }, { media: {} })).toBe(true)
    expect(motionStaysHere({ id: 'u' }, { media: { motion: true } })).toBe(false)
    expect(motionStaysHere(null, null)).toBe(false)
  })
})
