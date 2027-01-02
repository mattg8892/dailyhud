// Talks to the DailyHUD phone app over a connection that never leaves the phone.
// One line of JSON out, one line of JSON back.
import { storage, TcpSocket } from 'rapp'

const HOST = '127.0.0.1'
const PORT = 38927
const KEY_NAME = 'linkKey'

export interface Message {
  key: string
  who: string
  app: string
  text: string
  when: number
  gone: boolean
}

export class LinkError extends Error {
  constructor(readonly kind: 'nokey' | 'unreachable' | 'wrongkey' | 'refused', message: string) {
    super(message)
  }
}

let cachedKey: string | undefined

export async function getKey(): Promise<string> {
  if (cachedKey !== undefined) return cachedKey
  const saved = await storage.get(KEY_NAME)
  cachedKey = typeof saved === 'string' ? saved : ''
  return cachedKey
}

export async function setKey(key: string): Promise<void> {
  cachedKey = key.trim()
  await storage.set(KEY_NAME, cachedKey)
}

function encode(text: string): Uint8Array {
  // Nearly everything is plain letters, sound above all: one byte each, with nothing to work out.
  const plain = new Uint8Array(text.length)
  let n = 0
  for (; n < text.length; n++) { const c = text.charCodeAt(n); if (c >= 0x80) break; plain[n] = c }
  if (n === text.length) return plain
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)
        i++
      }
    }
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return new Uint8Array(out)
}

function decode(bytes: number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++]
    let c = b
    let more = 0
    if (b >= 0xf0) { c = b & 7; more = 3 }
    else if (b >= 0xe0) { c = b & 15; more = 2 }
    else if (b >= 0xc0) { c = b & 31; more = 1 }
    while (more-- > 0 && i < bytes.length) c = (c << 6) | (bytes[i++] & 63)
    if (c >= 0x10000) {
      c -= 0x10000
      out += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023))
    } else out += String.fromCharCode(c)
  }
  return out
}

export interface Person {
  id: string
  name: string
}

/**
 * Something Claude proposed from a spoken request, waiting for a press: a new text to a quick
 * contact, a reply to a waiting text, a phone call, or checking off a task.
 */
export interface Draft {
  /** What else was asked for in the same breath, and what could not be made out. */
  more?: Draft[]
  note?: string
  kind?: 'batch' | 'text' | 'reply' | 'call' | 'done' | 'add' | 'change' | 'event' | 'go' | 'stop'
  id: string
  name: string
  text: string
  /** For a task: its day (or day and time), and whether it is urgent. */
  due?: string
  urgent?: boolean
  /** For a calendar event: when, how long, which calendar, and whether it goes on the tasks too. */
  start?: string
  minutes?: number
  calendar?: string
  both?: boolean
}

export interface Task {
  id: string
  title: string
  label: string
  today: boolean
  /** Marked urgent on the phone: it stays on the dashboard. */
  urgent?: boolean
}

/** Everything the phone app knows that the glasses show. */
/** A notification from another app, waiting to pop up. */
export interface Alert {
  id: string
  app: string
  text: string
}

/** The next turn, while Google Maps is navigating. */
export interface Nav {
  distance: string
  turn: string
  arrive: string
  /** Which arrow to draw (a nav-….svg), or empty when Maps does not say which way. */
  arrow?: string
  road?: string
}

/** Where DailyHUD's own directions are going. */
export interface Trip { id: number; name: string; lat: number; lon: number }

export interface Place { name: string; address: string; lat: number; lon: number; meters: number }

export interface Hub {
  access: boolean
  messages: Message[]
  call: { ringing: boolean; who: string; since: number; canAnswer: boolean; canDecline: boolean }
  missed: string[]
  battery: { phone: number; glasses: number }
  today: { state: string; problem: string; open?: number; due: number; tasks: Task[] }
  calendar: { allowed: boolean; today?: string[]; tomorrow?: string[] }
  /** Quick contacts: the phone's Favorites. Only names and ids come here, never numbers. */
  people: { allowed: boolean; canText: boolean; canCall: boolean; list: Person[] }
  /** Notifications from other apps picked on the phone, oldest first. */
  alerts?: Alert[]
  nav?: Nav
  trip?: Trip
  /** False when the phone app is an older version that only knows about texts. */
  full: boolean
}

interface Reply extends Partial<Omit<Hub, 'full'>> {
  ok: boolean
  error?: string
  state?: string
  answer?: string
  detail?: string
  draft?: Draft
}

async function call(request: Record<string, unknown>, waitMs = 4000): Promise<Reply> {
  // With no key yet we still connect: it tells "phone app not running" apart from "not linked".
  const key = await getKey()
  const socket = new TcpSocket()
  const received: number[] = []
  const reply = await new Promise<Reply>((resolve, reject) => {
    let settled = false
    const cleanups: Array<() => void> = []
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      for (const off of cleanups) off()
      void socket.close().catch(() => undefined)
      finish()
    }
    const timer = setTimeout(() => settle(() => reject(new LinkError('unreachable', 'timeout'))), waitMs)
    cleanups.push(socket.onData(bytes => {
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 10) {
          settle(() => {
            try { resolve(JSON.parse(decode(received)) as Reply) }
            catch { reject(new LinkError('unreachable', 'bad answer')) }
          })
          return
        }
        received.push(bytes[i])
      }
    }))
    cleanups.push(socket.onError(error => settle(() => reject(new LinkError('unreachable', String(error.code))))))
    cleanups.push(socket.onClose(event => settle(() => reject(new LinkError('unreachable', `closed ${event.reason} ${event.errorCode ?? ''}`.trim())))))
    socket.connect({ host: HOST, port: PORT, connectTimeoutMs: 1500 })
      .then(() => socket.send(encode(JSON.stringify({ ...request, t: key }) + '\n')))
      .catch((error: unknown) => {
        const e = error as { code?: unknown; message?: unknown }
        settle(() => reject(new LinkError('unreachable', String(e?.code ?? e?.message ?? error))))
      })
  })
  if (!reply.ok && reply.error === 'Wrong link key') {
    throw key ? new LinkError('wrongkey', reply.error) : new LinkError('nokey', 'No link key yet')
  }
  return reply
}

/** Returns whether the phone app has notification access. */
export async function ping(): Promise<boolean> {
  const reply = await call({ op: 'ping' })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'refused')
  return reply.access === true
}

export async function list(): Promise<{ messages: Message[]; access: boolean }> {
  const reply = await call({ op: 'list' })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'refused')
  return { messages: reply.messages ?? [], access: reply.access === true }
}

const NOTHING = {
  call: { ringing: false, who: '', since: 0, canAnswer: false, canDecline: false },
  missed: [] as string[],
  battery: { phone: -1, glasses: -1 },
  today: { state: 'old', problem: '', due: 0, tasks: [] as Task[] },
  calendar: { allowed: false, today: [] as string[], tomorrow: [] as string[] },
  people: { allowed: false, canText: false, canCall: false, list: [] as Person[] },
}

/**
 * Waits until the phone app says something has changed (a new text, a call), or about 25 seconds.
 * Returns the phone's change counter; -2 when the phone app is an older one without this.
 */
export async function waitChange(seen: number): Promise<number> {
  const reply = await call({ op: 'wait', v: seen }, 40000) as Reply & { v?: number }
  if (!reply.ok) {
    if (reply.error === 'Unknown request') return -2
    throw new LinkError('refused', reply.error ?? 'refused')
  }
  return typeof reply.v === 'number' ? reply.v : seen
}

let had: { hub: Hub; v: number } | undefined

export async function hub(): Promise<Hub> {
  let reply: Reply & { v?: number; same?: boolean }
  try { reply = await call({ op: 'hub', ...(had ? { v: had.v } : {}) }) } catch (error) { had = undefined; throw error }
  if (reply.ok && reply.same && had) return had.hub          // nothing new on the phone
  if (!reply.ok && reply.error === 'Unknown request') {      // older phone app: texts only
    const basic = await list()
    return { ...NOTHING, ...basic, full: false }
  }
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'refused')
  const now: Hub = {
    access: reply.access === true,
    messages: reply.messages ?? [],
    call: reply.call ?? NOTHING.call,
    missed: reply.missed ?? [],
    battery: reply.battery ?? NOTHING.battery,
    today: reply.today ?? NOTHING.today,
    calendar: reply.calendar ?? NOTHING.calendar,
    people: reply.people ?? NOTHING.people,
    alerts: reply.alerts ?? [],
    nav: reply.nav,
    trip: reply.trip,
    full: true,
  }
  had = typeof reply.v === 'number' ? { hub: now, v: reply.v } : undefined
  return now
}

export async function taskDone(id: string): Promise<void> {
  const reply = await call({ op: 'taskDone', id }, 14000)
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not mark it done')
}

/** Adds a task to the list on the phone. */
export async function taskAdd(title: string, due = '', urgent = false): Promise<void> {
  const reply = await call({ op: 'taskAdd', title, due, urgent }, 14000)
  if (!reply.ok) throw new LinkError('refused', reply.error === 'Unknown request' ? 'Update the DailyHUD phone app first.' : reply.error ?? 'Could not add it')
}

/** Changes a task's day or urgency. */
export async function taskChange(id: string, due: string, urgent: boolean): Promise<void> {
  const reply = await call({ op: 'taskChange', id, due, urgent })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not change it')
}

/** Puts an event on the phone's calendar, and on the tasks too when both were asked for. */
export async function eventAdd(draft: Draft): Promise<void> {
  const reply = await call({
    op: 'eventAdd', title: draft.name, start: draft.start ?? '', minutes: draft.minutes ?? 60, both: draft.both === true, urgent: draft.urgent === true,
  }, 14000)
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not add it')
}

/** Places that match the words, nearest first. */
export async function navFind(q: string, at: { lat: number; lon: number }): Promise<{ found: Place[]; miles: boolean }> {
  const reply = await call({ op: 'navFind', q, lat: at.lat, lon: at.lon }, 35000) as Reply & { places?: Place[]; miles?: boolean }
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not look that up'))
  return { found: reply.places ?? [], miles: reply.miles !== false }
}

export async function navStart(place: Place): Promise<void> {
  const reply = await call({ op: 'navStart', name: place.name, lat: place.lat, lon: place.lon })
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not start'))
}

export async function navStop(): Promise<void> {
  const reply = await call({ op: 'navStop' })
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not end it on the phone'))
}

/** The way from here to the trip's end, as one packed line and its turns. */
export async function navRoute(id: number, at: { lat: number; lon: number }, heading: number): Promise<{ line: string; turns: Array<{ at: number; arrow: string; road: string }>; miles: boolean }> {
  const reply = await call({ op: 'navRoute', id, lat: at.lat, lon: at.lon, heading }, 20000) as Reply & { route?: { line: string; turns: Array<{ at: number; arrow: string; road: string }> }; miles?: boolean }
  if (!reply.ok || !reply.route) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not find the way'))
  return { ...reply.route, miles: reply.miles !== false }
}

export async function callAction(action: 'answer' | 'decline'): Promise<void> {
  const reply = await call({ op: 'call', action })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not do that')
}

/** Reads this aloud in Bluetooth headphones, when that is on. Answers once it is over: false when nothing was said. */
export async function sayAloud(text: string): Promise<boolean> {
  const reply = await call({ op: 'say', text }, 95000) as Reply & { spoken?: boolean }
  return reply.ok && reply.spoken === true
}

export async function hushAloud(): Promise<void> { await call({ op: 'hush' }) }

/** Hands a spoken question to the phone app, which asks Claude. The answer is fetched with askState. */
export async function askStart(question: string, fresh: boolean, place?: { lat: number; lon: number; at: number }): Promise<void> {
  // fresh: a new conversation, so the phone app forgets the earlier back-and-forth first
  const reply = await call({ op: 'ask', q: question, fresh, ...(place ? { lat: place.lat, lon: place.lon, placeAt: place.at } : {}) })
  if (!reply.ok) {
    throw new LinkError('refused', reply.error === 'Unknown request'
      ? 'Update the DailyHUD phone app to use Ask.' : reply.error ?? 'Could not ask')
  }
}

export async function askState(): Promise<{ state: string; answer: string; draft?: Draft }> {
  const reply = await call({ op: 'askState' })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not check')
  return { state: reply.state ?? 'idle', answer: reply.answer ?? '', draft: reply.draft }
}

/** Waits until there is more of the answer than `seen` letters, or it is done. */
export async function askWait(seen: number): Promise<{ state: string; answer: string; draft?: Draft }> {
  const reply = await call({ op: 'askWait', n: seen }, 20000)
  if (reply.ok) return { state: reply.state ?? 'idle', answer: reply.answer ?? '', draft: reply.draft }
  if (reply.error !== 'Unknown request') throw new LinkError('refused', reply.error ?? 'Could not check')
  await new Promise<void>(resolve => setTimeout(resolve, 250))       // an older phone app: ask now and then
  return askState()
}

/** A question is coming: the phone app gets its connection to Claude ready meanwhile. */
export function warm(): void { void call({ op: 'warm' }).catch(() => undefined) }

/** Dictated words made neat by Claude, or as they were. */
export async function tidy(text: string): Promise<string> {
  const reply = await call({ op: 'tidy', text }, 9000)
  return reply.ok && reply.answer ? reply.answer : text
}

/** One piece of a recording, for the phone app to transcribe. */
export async function sendAudio(id: string, seq: number, data: string): Promise<void> {
  const reply = await call({ op: 'audio', id, seq, d: data }, 6000)
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'The phone app refused the audio'))
}

export async function startTranscribe(id: string, parts: number, local = false, expect = ''): Promise<void> {
  const reply = await call({ op: 'transcribe', id, parts, local, expect }, 6000)
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not start transcribing'))
}

/** A piece of speech while it is still going on. Answers with the words so far. */
export async function livePiece(id: string, data: string, how: { end?: boolean; drop?: boolean; expect: string }): Promise<{ text: string; final: boolean; whole: boolean; others: string[] }> {
  const reply = await call({ op: 'live', id, d: data, ...how }, 6000) as Reply & { text?: string; final?: boolean; whole?: boolean; others?: string[] }
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not listen'))
  return { text: reply.text ?? '', final: reply.final === true, whole: reply.whole === true, others: reply.others ?? [] }
}

export async function heardState(id: string): Promise<{ state: string; text: string; detail: string }> {
  const reply = await call({ op: 'heard', id })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not check')
  return { state: reply.state ?? 'idle', text: reply.answer ?? '', detail: reply.detail ?? '' }
}

function needsNewPhoneApp(reply: Reply, what: string): string {
  return reply.error === 'Unknown request' ? 'Update the DailyHUD phone app first.' : reply.error ?? what
}

/** A new text to a quick contact, sent by the phone as an ordinary text message. */
export async function textPerson(id: string, text: string): Promise<void> {
  const reply = await call({ op: 'text', id, text }, 8000)
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Not sent'))
}

/** A phone call to a quick contact, placed by the phone. */
export async function dialPerson(id: string): Promise<void> {
  const reply = await call({ op: 'dial', id }, 8000)
  if (!reply.ok) throw new LinkError('refused', needsNewPhoneApp(reply, 'Could not call'))
}

/** Sends the reply. Throws LinkError with the phone app's reason when it is not sent. */
export async function sendReply(messageKey: string, text: string): Promise<void> {
  const reply = await call({ op: 'reply', key: messageKey, text })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Not sent')
}

/** Takes the message off the glasses list. It stays unread on the phone. */
/** A notification was shown to its end or closed: the phone app stops offering it. It stays on the phone. */
export async function alertDone(id: string): Promise<void> {
  await call({ op: 'alertDone', id })
}

export async function ignoreMessage(messageKey: string): Promise<void> {
  const reply = await call({ op: 'ignore', key: messageKey })
  if (!reply.ok) throw new LinkError('refused', reply.error ?? 'Could not ignore')
}

export function explain(error: unknown): string {
  if (error instanceof LinkError) {
    if (error.kind === 'nokey') return 'Phone app found, not linked yet. Paste the link key on the phone screen.'
    if (error.kind === 'wrongkey') return 'Link key is wrong. Copy and paste it again.'
    if (error.kind === 'refused') return error.message
    return `Phone app not reachable (${error.message}). Open DailyHUD on the phone.`
  }
  return String((error as Error)?.message ?? error)
}
