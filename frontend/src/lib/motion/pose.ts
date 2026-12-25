// Asking the pose model about the frames of a video, one at a time and never waiting for it: a frame
// that comes while it is thinking is passed by, so the disc's tracker keeps every frame.
import { nextSquare, poseFrom, type Pose, type Square } from './body.ts'

const SIZE = 192
const EVERY = 1 / 16       // s: more than fifteen looks a second say nothing new about a body

export interface PoseFinder {
  /** Offers the frame shown now (`t` seconds). */
  offer(video: HTMLVideoElement, t: number): void
  /** How many frames a second it gets through. */
  readonly rate: number
  close(): void
}

/** Starts the model; `on` hears each pose with the time of its frame, `ready` once it can begin. */
export function createPoseFinder({ on, ready, failed }: { on: (pose: Pose, t: number) => void; ready?: () => void; failed?: (why: string) => void }): PoseFinder {
  const worker = new Worker(new URL('./pose.worker.ts', import.meta.url))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  let up = false, busy = false, asked = -Infinity, n = 0
  let square: Square | null = null, now: { t: number; w: number; h: number } | null = null
  const times: number[] = []
  worker.onmessage = e => {
    const m = e.data as { ready?: boolean; joints?: Float32Array; error?: string }
    if (m.ready) { up = true; ready?.(); return }
    busy = false
    if (m.error) { if (!up || ++n > 5) failed?.(m.error); return }
    if (!m.joints || !square || !now) return
    n = 0
    const pose = poseFrom(m.joints, square)
    square = nextSquare(pose, now.w, now.h, square)
    times.push(now.t); if (times.length > 20) times.shift()
    on(pose, now.t)
  }
  worker.onerror = e => failed?.(e.message)
  worker.postMessage({ dir: new URL('pose/', document.baseURI).href })
  return {
    get rate() { return times.length > 4 ? (times.length - 1) / (times[times.length - 1]! - times[0]!) : 0 },
    offer(video, t) {
      const w = video.videoWidth, h = video.videoHeight
      if (!up || busy || !w || (t - asked < EVERY && t >= asked)) return
      asked = t; busy = true
      if (!square || now?.w !== w || now?.h !== h) square = nextSquare(null, w, h)
      now = { t, w, h }
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, SIZE, SIZE)
      const k = SIZE / square.side
      ctx.drawImage(video, -square.x * k, -square.y * k, w * k, h * k)
      const px = ctx.getImageData(0, 0, SIZE, SIZE).data, rgb = new Uint8Array(SIZE * SIZE * 3)
      for (let i = 0, j = 0; j < rgb.length; i += 4) { rgb[j++] = px[i]!; rgb[j++] = px[i + 1]!; rgb[j++] = px[i + 2]! }
      worker.postMessage({ id: 1, rgb }, [rgb.buffer])
    },
    close() { worker.terminate() },
  }
}
