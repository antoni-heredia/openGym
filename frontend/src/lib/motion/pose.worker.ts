// The pose model, off the page's thread: 192 × 192 pixels in, seventeen joints out. MoveNet
// Lightning on LiteRT (TensorFlow Lite), both served with the app: nothing is fetched from or sent
// to anyone. A classic worker, because LiteRT loads its own script with importScripts.
import { loadAndCompile, loadLiteRt, Tensor, type CompiledModel } from '@litertjs/core'

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage: (m: unknown) => void; Module?: unknown }
let model: CompiledModel | null = null

scope.onmessage = async (e: MessageEvent<{ dir?: string; id?: number; rgb?: Uint8Array }>) => {
  const { dir, id, rgb } = e.data
  try {
    if (dir) {
      // It looks for its .wasm beside the page otherwise.
      scope.Module = { locateFile: (f: string) => dir + f }
      await loadLiteRt(dir)
      model = await loadAndCompile(dir + 'movenet.tflite', { accelerator: 'wasm' })
      scope.postMessage({ ready: true })
      return
    }
    if (!model || !rgb) return
    const input = new Tensor(rgb, [1, 192, 192, 3])
    const [out] = await model.run(input)
    const joints = Float32Array.from(out!.toTypedArray() as Float32Array)
    out!.delete(); input.delete()
    scope.postMessage({ id, joints })
  } catch (err) { scope.postMessage({ id, error: String((err as Error)?.message || err) }) }
}
