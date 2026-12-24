// What belongs to this phone and the disc in its owner's bag: never synced.
const DISC = 'og_motion_disc', MUTE = 'og_motion_mute'
export const DISC_MM = { def: 80, min: 30, max: 500, step: 5 }

const read = (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* private mode: for this time only */ } }

/** The disc's width in millimetres. */
export function discMm(): number {
  const n = Number(read(DISC))
  return Number.isFinite(n) && n >= DISC_MM.min && n <= DISC_MM.max ? n : DISC_MM.def
}
export const setDiscMm = (n: number) => write(DISC, String(n))
/** Whether the result of a set is said out loud. On until it is switched off here. */
export const saysResult = (): boolean => read(MUTE) !== '1'
export const setSaysResult = (on: boolean) => write(MUTE, on ? null : '1')
