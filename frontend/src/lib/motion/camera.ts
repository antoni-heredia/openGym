// The browser's side of measuring: the back camera at the highest rate it gives, the real time of
// each frame, and the few pixels the tracker asks for. The page's camera works the same in a
// browser, the installed web app and both phone apps. Nothing is recorded and nothing leaves the
// phone: a frame is looked at and gone.
import type { Reader } from './track.ts'

export type CameraError = 'denied' | 'unavailable'

/** Opens the back camera into `video`. Resolves a function that stops it; throws a CameraError. */
export async function openCamera(video: HTMLVideoElement, { fps = 60 } = {}): Promise<() => void> {
  const media = navigator.mediaDevices
  if (!media?.getUserMedia) throw 'unavailable' satisfies CameraError
  let stream: MediaStream
  try {
    // 720p is plenty: the disc is followed to a fraction of a pixel, and the rate matters more.
    // `resizeMode: none` is the camera's own picture: Chrome otherwise crops one to the shape
    // asked for, and an upright phone loses the top and the bottom of the lift.
    const picture: MediaTrackConstraints & { resizeMode: ConstrainDOMString } = { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: fps }, resizeMode: { ideal: 'none' } }
    stream = await media.getUserMedia({ audio: false, video: picture })
  } catch (e) {
    const name = (e as { name?: string } | null)?.name
    throw (name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable') satisfies CameraError
  }
  const stop = () => { stream.getTracks().forEach(tr => tr.stop()); if (video.srcObject === stream) video.srcObject = null }
  video.srcObject = stream
  try { await video.play() } catch { /* autoplay rules: the frames come once it plays */ }
  return stop
}

type FrameTime = Pick<VideoFrameCallbackMetadata, 'mediaTime'> & { captureTime?: number }

/**
 * Which of the times a browser gives a frame to go by, in seconds: when the camera took it, else
 * its place in the stream, else now. Kept to one of them, as their zeros differ; a time that
 * stands still is dropped for the next.
 */
export function frameClock(): (now: number, meta: FrameTime | null) => number {
  let kind = 0, last = -Infinity, stuck = 0
  const read = (k: number, now: number, meta: FrameTime | null) => (k === 0 ? (meta?.captureTime ?? NaN) / 1000 : k === 1 ? meta?.mediaTime ?? NaN : now / 1000)
  return (now, meta) => {
    while (kind < 2 && !Number.isFinite(read(kind, now, meta))) { kind++; last = -Infinity }
    let t = read(kind, now, meta)
    if (t <= last) { if (++stuck > 5 && kind < 2) { kind++; stuck = 0; last = -Infinity; t = read(kind, now, meta) } } else stuck = 0
    last = t
    return t
  }
}

/** Calls `on` with the time of every new frame of `video` until the returned function runs. */
export function onFrames(video: HTMLVideoElement, on: (t: number) => void): () => void {
  let over = false, id = 0
  const clock = frameClock()
  if (typeof video.requestVideoFrameCallback === 'function') {
    const next = (now: number, meta: FrameTime) => {
      if (over) return
      id = video.requestVideoFrameCallback(next)
      on(clock(now, meta))
    }
    id = video.requestVideoFrameCallback(next)
    return () => { over = true; video.cancelVideoFrameCallback(id) }
  }
  // An older browser says nothing about frames: look whenever the picture has moved on.
  let seen = -1
  const tick = (now: number) => {
    if (over) return
    id = requestAnimationFrame(tick)
    if (video.readyState < 2 || video.currentTime === seen) return
    seen = video.currentTime
    on(clock(now, { mediaTime: seen }))
  }
  id = requestAnimationFrame(tick)
  return () => { over = true; cancelAnimationFrame(id) }
}

/** Reads squares of what `video` shows, through one small canvas. */
export function readerOf(video: HTMLVideoElement): Reader {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  return (x, y, w, h, outW, outH) => {
    // It only grows: resizing a canvas clears it and costs more than drawing on a part of it.
    if (canvas.width < outW) canvas.width = outW
    if (canvas.height < outH) canvas.height = outH
    ctx.drawImage(video, x, y, w, h, 0, 0, outW, outH)
    return ctx.getImageData(0, 0, outW, outH)
  }
}
