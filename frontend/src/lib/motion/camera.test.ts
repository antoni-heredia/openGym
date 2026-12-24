import { describe, it, expect } from 'vitest'
import { frameClock } from './camera.ts'

describe('frameClock', () => {
  it('goes by when the camera took the frame', () => {
    const c = frameClock()
    expect(c(1000, { captureTime: 900, mediaTime: 3 })).toBeCloseTo(0.9)
    expect(c(1033, { captureTime: 933, mediaTime: 3.03 })).toBeCloseTo(0.933)
  })
  it('else by its place in the stream, else by now', () => {
    expect(frameClock()(1000, { mediaTime: 3 })).toBe(3)
    expect(frameClock()(1000, null)).toBe(1)
  })
  it('leaves a clock that stands still', () => {
    const c = frameClock()
    const got = Array.from({ length: 10 }, (_, i) => c(1000 + i * 33, { mediaTime: 0 }))
    expect(got[9]!).toBeCloseTo(1.297)
  })
})
