// Records what you say from the glasses' raw microphone stream and has the phone turn it into text.
//
// The glasses' own speech service cancels a whole session at every tiny break in the audio. The raw
// stream has the same tiny breaks, but here they are simply filled with silence, so the recording
// is continuous. It is passed to the phone app piece by piece while you talk (over the on-phone
// link, not Bluetooth) and transcribed there when you finish. Nothing is stored on the glasses.
import { audioCapture, type AudioSource } from 'rapp'
import { mark } from './blackbox'
import { heardState, livePiece, sendAudio, startTranscribe } from './link'

const CHANNEL = 'microphone.asr'
const PIECE_BYTES = 24000            // three quarters of a second per piece sent to the phone
const MAX_FILL_SAMPLES = 16000       // never invent more than a second of silence for one break

export interface Recording {
  /** True once sound has been heard that is clearly louder than the background. */
  voiced(): boolean
  /** How loud the voice is right now, from 0 (background only) to 1. */
  level(): number
  /** When speech was last heard, as a Date.now() time. */
  lastVoiceAt(): number
  /** Stops recording and returns the words: `rough` when they have not been tidied yet. Throws with a plain reason when it cannot. */
  finish(): Promise<{ text: string; rough: boolean }>
  /** Stops recording and throws the sound away. */
  cancel(): Promise<void>
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function base64(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]
  }
  if (i + 1 === bytes.length) {
    const n = bytes[i] << 16
    out += B64[n >> 18] + B64[(n >> 12) & 63] + '=='
  } else if (i + 2 === bytes.length) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '='
  }
  return out
}

function reason(error: unknown): string {
  const e = error as { code?: unknown; message?: unknown }
  return String(e?.message ?? e?.code ?? error)
}

let counter = 0

// ---- The mic itself -------------------------------------------------------------------------------
//
// Opening it takes the glasses a moment. So when one listener hands over to the next (voice control to a
// dictation, and back), it stays open and only the sound goes somewhere else. Left alone, it closes at once
// or, with voice control on, a moment later.

interface Frame { sampleOffset: number; channels: number; bytes: ArrayLike<number> }
interface Tap { take(f: Frame): void; error(e: unknown): void }
export const keepMic = { on: false, ms: 700 }
let tap: Tap | undefined
let up = false
let soundAt = 0
let offMic: Array<() => void> = []
let opening: Promise<unknown> = Promise.resolve()
let closing: Promise<void> = Promise.resolve()
let idle: ReturnType<typeof setTimeout> | undefined

function shutMic(): Promise<void> {
  if (idle) clearTimeout(idle)
  idle = undefined
  if (!up) return closing
  up = false
  for (const off of offMic) off()
  offMic = []
  const was = opening
  // Closing while it is still opening: let it finish opening first, or it would stay on.
  closing = (async () => { try { await was; await audioCapture.stopStream() } catch { /* never opened, or already stopped */ } })()
  return closing
}

/** Sends the sound to this listener from now on, opening the mic when it is not open. Says whether it already was. */
async function openMic(to: Tap): Promise<boolean> {
  tap = to
  if (idle) clearTimeout(idle)
  idle = undefined
  if (up) {
    try { await opening } catch { /* tried again below */ }
    if (up && tap === to && Date.now() - soundAt < 1500) return true
    if (up && tap === to) await shutMic()
  }
  await closing
  if (tap !== to) return false
  const caps = await audioCapture.capabilities()
  const source: AudioSource | undefined = caps.sources.find(s => s.kind === 'glasses' && s.channelId === CHANNEL)
  if (!caps.available || !source) { if (tap === to) tap = undefined; throw new Error('The glasses microphone stream is not available.') }
  if (tap !== to) return false
  up = true
  soundAt = Date.now()
  const take = (f: Frame): void => { soundAt = Date.now(); tap?.take(f) }
  offMic = [
    audioCapture.onBinaryData(f => take(f)),
    audioCapture.onData(f => take(f)),
    audioCapture.onError(e => { const t = tap; if (t) t.error(e); else void shutMic() }),
  ]
  const mine = audioCapture.startStream({ sources: [source], mode: 'independent', onSourceLoss: 'stopAll', delivery: 'binary' })
  opening = mine
  try { await mine; soundAt = Date.now() } catch (error) {
    if (opening === mine) await shutMic()
    throw error
  }
  return false
}

/** This listener is done. `now` closes the mic at once; otherwise the next listener may still pick it up. */
function leaveMic(from: Tap, now: boolean): Promise<void> {
  if (tap === from) tap = undefined
  else if (tap) return Promise.resolve()                     // someone else has it already
  if (now || !keepMic.on) return shutMic()
  if (idle) clearTimeout(idle)
  idle = setTimeout(() => { idle = undefined; if (!tap) void shutMic() }, keepMic.ms)
  return Promise.resolve()
}
// Voice control's ear gives the mic up the moment something is to be recorded.
let closeEar: (() => Promise<void>) | undefined

/** Opens the mic and starts recording. `opened` is called when the first sound arrives. */
export async function startRecording(opened: () => void, note: (line: string) => void, soFar?: (words: string) => void): Promise<Recording> {
  if (closeEar) await closeEar()

  const id = `r${Date.now().toString(36)}${(counter++).toString(36)}`
  let pending: Uint8Array[] = []
  let pendingBytes = 0
  let seq = 0
  let nextOffset = -1
  let frames = 0
  let filledMs = 0
  let stopped = false
  let sendError = ''
  let chain: Promise<void> = Promise.resolve()

  // Telling speech from background: the background level is learned as the quietest recent sound.
  let floor = 0
  let recent = 0                     // the level over the last few frames
  let lastFrameAt = 0
  let voiced = false
  let lastVoice = 0

  const flush = (): void => {
    if (pendingBytes === 0) return
    const piece = new Uint8Array(pendingBytes)
    let at = 0
    for (const p of pending) { piece.set(p, at); at += p.length }
    pending = []
    pendingBytes = 0
    const n = seq++
    chain = chain.then(async () => {
      if (sendError) return
      try { await sendAudio(id, n, base64(piece)) } catch (error) { sendError = reason(error) }
    })
  }

  // The words as they are said, only to be seen meanwhile: what counts is still worked out from the whole
  // recording at the end. When the phone cannot do it live, nothing is shown and nothing is lost.
  const live = soFar ? liveWords('*', () => { if (!stopped) soFar(live!.text()) }) : undefined

  const push = (bytes: Uint8Array): void => {
    pending.push(bytes)
    live?.push(bytes)
    pendingBytes += bytes.length
    if (pendingBytes >= PIECE_BYTES) flush()
  }

  const take = (f: { sampleOffset: number; channels: number }, raw: ArrayLike<number>): void => {
    if (stopped) return
    const bytes = raw instanceof Uint8Array ? raw.slice() : Uint8Array.from(raw as ArrayLike<number>)
    const n = Math.floor(bytes.length / 2)
    if (frames++ === 0) opened()
    if (nextOffset >= 0) {
      if (f.sampleOffset < nextOffset) return                      // a repeat of sound already kept
      const gap = f.sampleOffset - nextOffset
      if (gap > 0) {                                               // a break: fill it with silence
        const fill = Math.min(gap, MAX_FILL_SAMPLES)
        push(new Uint8Array(fill * 2))
        filledMs += fill / 16
      }
    }
    nextOffset = f.sampleOffset + n
    push(bytes)

    let sum = 0
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      let v = bytes[i] | (bytes[i + 1] << 8)
      if (v > 32767) v -= 65536
      sum += v * v
    }
    const rms = n ? Math.sqrt(sum / n) : 0
    const now = Date.now()
    floor = floor === 0 ? rms : Math.min(rms, voiced ? floor * 1.005 + 0.2 : floor * 1.03 + 1)   // drifts up slowly (hardly, once there is speech), drops at once
    if (rms > Math.max(floor * 3, 260)) {
      voiced = true
      lastVoice = now
    } else if (recent > Math.max(rms * 3, 260)) {
      // It just went much quieter than it had been: what came before was speech, even if the
      // recording started mid-word and the background level had not been learned yet.
      voiced = true
      lastVoice = Math.max(lastVoice, lastFrameAt)
    }
    recent = recent === 0 ? rms : recent * 0.7 + rms * 0.3
    lastFrameAt = now
  }

  const me: Tap = {
    take: f => take(f, f.bytes),
    error: e => { note(`recording error ${reason(e)}`) },
  }
  const ready = await openMic(me)
  note(ready ? 'recording started (the mic was open already)' : 'recording started')
  mark('mic on: dictation')

  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    mark('mic off: dictation')
    await leaveMic(me, false)
  }

  return {
    voiced: () => voiced,
    level: () => (stopped || Date.now() - lastFrameAt > 500) ? 0 : Math.max(0, Math.min(1, (recent - Math.max(floor * 2, 150)) / 2500)),
    lastVoiceAt: () => lastVoice,
    cancel: async () => { live?.drop(); await stop() },
    finish: async () => {
      await stop()
      // The words were worked out while they were said. When nothing was cut up by a pause they are all there,
      // and only the last one has to be waited for.
      if (live && frames > 0) {
        try {
          const words = (await live.end()).trim()
          if (words && live.whole()) { note('words taken as they were heard live'); return { text: words, rough: true } }
          note(words ? 'live words had a gap: going over the recording' : 'no live words: going over the recording')
        } catch (error) { note(`no live words (${reason(error)}): going over the recording`) }
      }
      flush()
      await chain
      note(`recorded ${(Math.max(0, nextOffset) / 16000).toFixed(1)} s in ${frames} frames, ${filledMs.toFixed(0)} ms of breaks filled, ${seq} pieces sent`)
      if (frames === 0) throw new Error('No sound came from the glasses microphone.')
      if (sendError) throw new Error(`Could not pass the recording to the phone app: ${sendError}`)
      if (live) await new Promise<void>(resolve => setTimeout(resolve, 100))      // one recognizer lets go before the next begins
      await startTranscribe(id, seq)
      const began = Date.now()
      for (;;) {
        await new Promise<void>(resolve => setTimeout(resolve, 100))
        let now: { state: string; text: string; detail: string }
        try { now = await heardState(id) } catch { if (Date.now() - began > 55000) throw new Error('The phone app stopped answering.'); continue }
        if (now.state === 'done') { note(`transcribed: ${now.detail}`); return { text: now.text, rough: false } }
        if (now.state === 'error') { note(`transcription failed: ${now.detail}`); throw new Error(now.detail || 'The phone could not transcribe it.') }
        if (now.state === 'idle') throw new Error('The phone app lost the recording.')
        if (Date.now() - began > Math.max(55000, nextOffset / 16)) throw new Error('The phone took too long to transcribe it.')
      }
    },
  }
}

// ---- The ear: listening for voice control -------------------------------------------------------
//
// With voice control on, the mic stays open between dictations. Here sound is only sorted into speech and
// quiet: a stretch of speech is kept just long enough to be turned into words, and quiet is dropped.

export interface Speech {
  /** When it began, as a Date.now() time. */
  at: number
  /** The sound so far, a little before the first word included. */
  sound(): Uint8Array
  /** Set to be given the rest of the sound as it comes in. */
  more?: (bytes: Uint8Array) => void
}

let level = 0
/** How loud the voice in the ear is, 0 to 1, for the orb. */
export function earLevel(): number { return level }

export interface EarEvents {
  began(s: Speech): void
  /** It has gone on for a while: enough to tell whether it starts with the wake words. */
  going(s: Speech): void
  ended(s: Speech): void
  lost(why: string): void
  /** How long a pause may be before what was said counts as finished. */
  pauseMs(): number
  /** How long one stretch of talking may be. */
  longestMs(): number
  /** A recording took the mic: the ear is closed. */
  taken(): void
}

const BEFORE_MS = 600              // kept from before the first loud sound, so a soft "hey" is not cut off
const GOING_MS = 2600
export const QUIET_MS = 750        // this much quiet ends a command
const LEAST_MS = 160               // a click or a cough is shorter than this

/** Opens the ear. Returns a way to close it, which waits until the mic is free for something else. */
export async function openEar(on: EarEvents): Promise<(now?: boolean) => Promise<void>> {
  let shut = false
  let floor = 0
  let next = -1
  let frameAt = Date.now()
  let before: Uint8Array[] = []
  let beforeMs = 0
  let kept: Uint8Array[] | undefined
  let speech: Speech | undefined
  let length = 0
  let loud = 0
  let quiet = 0
  let told = false

  const join = (all: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of all) { out.set(p, at); at += p.length }
    return out
  }
  const end = (): void => {
    const s = speech
    const enough = loud >= LEAST_MS
    kept = undefined
    speech = undefined
    level = 0
    if (s && told && enough) on.ended(s)
  }
  const take = (f: { sampleOffset: number }, raw: ArrayLike<number>): void => {
    if (shut) return
    const bytes = raw instanceof Uint8Array ? raw.slice() : Uint8Array.from(raw as ArrayLike<number>)
    const n = Math.floor(bytes.length / 2)
    if (n === 0 || (next >= 0 && f.sampleOffset < next)) return
    const gap = next >= 0 ? Math.min(f.sampleOffset - next, MAX_FILL_SAMPLES) : 0
    next = f.sampleOffset + n
    frameAt = Date.now()
    if (gap > 0 && kept) { const fill = new Uint8Array(gap * 2); kept.push(fill); speech?.more?.(fill); length += gap / 16; quiet += gap / 16 }
    let sum = 0
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      let v = bytes[i] | (bytes[i + 1] << 8)
      if (v > 32767) v -= 65536
      sum += v * v
    }
    const rms = Math.sqrt(sum / n)
    const ms = n / 16
    // What counts as quiet drifts up, to get used to noise. Hardly at all while someone speaks, though: in a long
    // stretch the softer words would come to count as silence, and the speaker would be cut off.
    floor = floor === 0 ? rms : Math.min(rms, kept ? floor * (1 + 0.00005 * ms) + ms / 400 : floor * (1 + 0.0015 * ms / 2) + ms / 20)
    const isLoud = rms > Math.max(floor * 2.5, 200)
    if (!kept) {
      if (!isLoud) {
        before.push(bytes)
        beforeMs += ms
        while (before.length > 1 && beforeMs - before[0].length / 32 >= BEFORE_MS) beforeMs -= before.shift()!.length / 32
        return
      }
      const all = kept = before
      before = []
      length = beforeMs
      beforeMs = 0
      loud = 0
      quiet = 0
      told = false
      speech = { at: Date.now(), sound: () => join(all) }
    }
    kept.push(bytes)
    speech?.more?.(bytes)
    length += ms
    level = Math.max(0, Math.min(1, (rms - Math.max(floor * 2, 150)) / 2500))
    if (isLoud) { loud += ms; quiet = 0 } else quiet += ms
    if (!told && loud >= LEAST_MS) { told = true; on.began(speech!) }
    const was = length - ms
    if (told && was < GOING_MS && length >= GOING_MS) on.going(speech!)
    if (quiet >= on.pauseMs() || length >= on.longestMs()) end()
  }

  const close = async (now = true): Promise<void> => {
    if (shut) { await closing; return }
    shut = true
    clearInterval(watch)
    if (closeEar === yieldMic) closeEar = undefined
    await leaveMic(me, now)
  }
  const yieldMic = async (): Promise<void> => { on.taken(); await close(false) }
  const fail = (why: string): void => { if (!shut) { void close(); on.lost(why) } }
  const me: Tap = { take: f => take(f, f.bytes), error: e => { fail(reason(e)) } }
  // A stream that goes silent without an error (another app took the mic, say) is opened again.
  const watch = setInterval(() => { if (Date.now() - frameAt > 6000) fail('no sound is arriving') }, 1000)
  closeEar = yieldMic
  try {
    await openMic(me)
  } catch (error) {
    await close()
    throw new Error(reason(error))
  }
  return close
}

/** Speech being turned into words as it is said. */
export interface Words {
  /** The words so far. */
  text(): string
  /** What else it may have been. */
  others(): string[]
  /** Nothing can have slipped through: it was heard in one go. */
  whole(): boolean
  /** Hands over more sound. */
  push(bytes: Uint8Array): void
  /** It is over: the final words. Throws when the phone cannot do this. */
  end(): Promise<string>
  /** Not for us after all. */
  drop(): void
}

export function liveWords(expect: string, changed: () => void): Words {
  const id = `l${Date.now().toString(36)}${(counter++).toString(36)}`
  let waiting: Uint8Array[] = []
  let text = ''
  let others: string[] = []
  let sending: Promise<void> | undefined
  let over = false
  let trouble: unknown
  let whole = false
  let cut = false                // the recognizer stopped before the speaker did
  const gather = (): string => {
    const all = new Uint8Array(waiting.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const p of waiting) { all.set(p, at); at += p.length }
    waiting = []
    return base64(all)
  }
  const heard = (t: string): void => { if (t && t !== text) { text = t; changed() } }
  // One piece at a time, each as big as what came in meanwhile. While nobody speaks up it still asks now and
  // then, because the words arrive a little after the sound.
  const pump = async (): Promise<void> => {
    while (!over && !trouble) {
      try {
        const now = await livePiece(id, gather(), { expect })
        others = now.others
        heard(now.text)
        if (now.final && !over) { cut = true; return }
      } catch (error) { trouble = error; return }
      await new Promise<void>(resolve => setTimeout(resolve, 90))
    }
  }
  return {
    text: () => text,
    others: () => others,
    whole: () => whole,
    push: bytes => { if (over) return; waiting.push(bytes); if (!sending) sending = pump() },
    drop: () => { if (over) return; over = true; void livePiece(id, '', { drop: true, expect }).catch(() => undefined) },
    end: async () => {
      over = true
      await sending
      if (trouble) throw trouble
      if (cut) throw new Error('it stopped early')
      const last = await livePiece(id, gather(), { end: true, expect })
      if (last.others.length) others = last.others
      whole = last.whole
      return last.text || text
    },
  }
}

/** The words in a piece of sound, worked out on the phone itself. '' when there are none. */
export async function wordsIn(sound: Uint8Array, expect: string): Promise<string> {
  const id = `v${Date.now().toString(36)}${(counter++).toString(36)}`
  let seq = 0
  for (let at = 0; at < sound.length; at += PIECE_BYTES * 2) await sendAudio(id, seq++, base64(sound.subarray(at, at + PIECE_BYTES * 2)))
  await startTranscribe(id, seq, true, expect)
  const began = Date.now()
  for (;;) {
    await new Promise<void>(resolve => setTimeout(resolve, 150))
    const now = await heardState(id)
    if (now.state === 'done') return now.text
    if (now.state === 'idle') return ''                        // a dictation took over
    if (now.state === 'error') {
      if (/not on this phone|not installed|Allow microphone|no speech recognizer|Android 13/.test(now.detail)) throw new Error(now.detail)
      return ''
    }
    if (Date.now() - began > Math.max(20000, sound.length / 32)) return ''
  }
}
