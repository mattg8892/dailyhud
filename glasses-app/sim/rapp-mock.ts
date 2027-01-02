// A stand-in for the glasses runtime, for running the app's logic on a computer. It draws nothing.
import net from 'node:net'
export const toasts: string[] = []
export const store = new Map<string, unknown>()
/** How often anything was sent to a screen. */
export const sent = { n: 0 }
export function state<T>(v: T) { let x = v; return { get: () => x, set: (n: T) => { x = n; sent.n++ }, update: (f: (d: T) => void) => { f(x) } } }
export function State(_: unknown, __?: unknown) { /* marks a class as watchable */ }
export const gps = { on: 0, at: undefined as Record<string, unknown> | undefined, push(_: Record<string, unknown>) { /* nobody listens yet */ } }
export const location = { phone: {
  getCurrentPosition: async () => { if (!gps.at) throw { code: 'LOCATION_UNAVAILABLE' }; return gps.at },
  watchPosition: async () => {
    gps.on++; let f: ((p: unknown) => void) | undefined
    gps.push = p => { gps.at = p; f?.(p) }
    return { current: gps.at ?? null, onUpdate: (g: (p: unknown) => void) => { f = g; return () => { f = undefined } }, onError: () => () => undefined, stop: async () => { gps.on-- } }
  },
} }
/** Paths are kept as SVG, so a sheet can be looked at. */
export class PathBuilder { d = ''; moveTo(x: number, y: number) { this.d += `M${x},${y}`; return this } lineTo(x: number, y: number) { this.d += `L${x},${y}`; return this } build() { return this.d } }
export const storage = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v) } }
export const Toast = { show: (m: string) => { toasts.push(m) }, clear() {} }
export function navigationController(o: { initialRoute: string }) {
  let stack = [o.initialRoute]
  return {
    current: () => ({ name: stack[stack.length - 1] }), push: (n: string) => { stack.push(n) },
    pop: () => { if (stack.length < 2) throw new Error('nothing to go back to'); stack.pop() }, reset: (n: string) => { stack = [n] }, replace: (n: string) => { stack[stack.length - 1] = n }, depth: () => stack.length,
  }
}
export const scrolls: number[] = []
export const scrollTos: number[] = []
export const scrollController = () => ({ scrollTo(n: number) { scrollTos.push(n) }, scrollBy(n: number) { scrolls.push(n) }, scrollToEnd() { scrolls.push(NaN) } })
export const speechRecognition = { onResult() {}, onState() {}, onError() {}, start: async () => { throw new Error('not simulated') }, finish: async () => undefined, cancel: async () => undefined }
export class TcpSocket {
  s = new net.Socket()
  onData(f: (b: Uint8Array) => void) { this.s.on('data', f); return () => { this.s.off('data', f) } }
  onError(f: (e: { code: string }) => void) { const g = (e: Error) => f({ code: (e as { code?: string }).code ?? 'ERR' }); this.s.on('error', g); return () => undefined }
  onClose(f: (e: { reason: string }) => void) { const g = () => f({ reason: 'closed' }); this.s.on('close', g); return () => { this.s.off('close', g) } }
  connect(o: { host: string; port: number }) { return new Promise<void>((ok, no) => { this.s.once('error', no); this.s.connect(o.port, o.host, () => ok()) }) }
  async send(b: Uint8Array) { this.s.write(b) }
  async close() { this.s.destroy() }
}
let onFrame: ((f: unknown) => void) | undefined
let feeding: ReturnType<typeof setInterval> | undefined
export const mic = { speakMs: 1500, open: 0, auto: true, loudUntil: 0, fail: '', talk(ms = 900) { mic.loudUntil = Date.now() + ms } }
export const audioCapture = {
  capabilities: async () => ({ available: true, sources: [{ kind: 'glasses', channelId: 'microphone.asr', sampleRate: 16000, channels: 1, format: 'pcm16' }] }),
  onBinaryData: (f: (x: unknown) => void) => { onFrame = f; return () => { onFrame = undefined } },
  onData: () => () => undefined, onError: () => () => undefined, onSourceChanged: () => () => undefined,
  startStream: async () => {
    if (mic.fail) throw new Error(mic.fail)
    mic.open++
    const began = Date.now(); let offset = 0
    feeding = setInterval(() => {
      const loud = Date.now() < mic.loudUntil || mic.auto && Date.now() - began > 300 && Date.now() - began < 300 + mic.speakMs
      const n = 1600; const b = new Uint8Array(n * 2)
      for (let i = 0; i < n; i++) { const v = Math.round(Math.sin(i / 5) * (loud ? 6000 : 30)) & 0xffff; b[i * 2] = v & 255; b[i * 2 + 1] = v >> 8 }
      onFrame?.({ sampleOffset: offset, channels: 1, sampleRate: 16000, bytes: b }); offset += n
    }, 100)
    return { delivery: 'binary', streaming: true, dropped: [] }
  },
  stopStream: async () => { if (feeding) { clearInterval(feeding); mic.open-- } feeding = undefined; return {} },
}
export const fetch = async () => { throw new Error('not simulated') }
export const shown = { tell: (_: { target: string; visible: boolean }) => { /* nobody listens yet */ } }
export const appContext = { onSceneVisibilityChanged: (f: (c: { target: string; visible: boolean }) => void) => { shown.tell = f; return () => undefined } }
export const lotties: string[] = []
export const lottieController = () => ({ play() { lotties.push('play') }, pause() { lotties.push('pause') }, stop() {}, seek() {} })
