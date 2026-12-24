// Which way is up in the camera's picture, from the phone's own motion sensor: a phone that leans
// against a dumbbell is never quite straight, and a bar going straight up would drift sideways.
//
// The browser gives gravity along the phone's own axes (x to its right, y to its top), whatever
// way the screen is turned; the picture is turned with the screen. Android and the standard point
// it up at rest, iOS down.
import type { Up } from './session.ts'
import { UPRIGHT } from './session.ts'

export function upInPicture(ax: number | null | undefined, ay: number | null | undefined, angle = 0, ios = false): Up {
  if (typeof ax !== 'number' || typeof ay !== 'number' || !Number.isFinite(ax) || !Number.isFinite(ay)) return UPRIGHT
  const g = Math.hypot(ax, ay)
  // Lying on its back there is no up in the picture worth the name.
  if (g < 4) return UPRIGHT
  const s = ios ? -1 : 1
  const a = (angle * Math.PI) / 180
  const x = (s * ax) / g, y = (s * ay) / g
  // From the phone's axes to the screen's, and to a y that points down.
  return { x: x * Math.cos(a) - y * Math.sin(a), y: -(x * Math.sin(a) + y * Math.cos(a)) }
}

export const isIOS = (): boolean => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

/** Calls `on` with the way up, averaged over the sensor's shaking, until the returned function runs. */
export function watchUp(on: (up: Up) => void): () => void {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return () => {}
  let x = 0, y = 0, n = 0
  const ios = isIOS()
  const hear = (e: DeviceMotionEvent) => {
    const g = e.accelerationIncludingGravity
    if (!g || typeof g.x !== 'number' || typeof g.y !== 'number') return
    const k = n < 20 ? 1 / ++n : 0.05
    x += k * (g.x - x); y += k * (g.y - y)
    on(upInPicture(x, y, window.screen?.orientation?.angle || 0, ios))
  }
  window.addEventListener('devicemotion', hear)
  return () => window.removeEventListener('devicemotion', hear)
}
