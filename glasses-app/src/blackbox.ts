// The crash log. The glasses leave nothing behind when an app stops, so this keeps its own short record of
// what was going on: which screen, whether the mic was open, errors, and freezes. It is written down as it
// goes, and the next time the app starts, what was written last says how the time before ended.
//
// It never holds what anyone said or wrote, names, places or keys: only the app's own steps.
import { appContext, state, storage } from 'rapp'

export const VERSION = '0.21.1'
const STEPS = 60
const REPORTS = 5
export const pace = { beatMs: 10000, saveMs: 1000 }

interface Box { version: string; began: number; alive: number; now: string; steps: string[]; errorAt: number; error: string; goneAt: number }
let box: Box | undefined
let reports: string[] = []
let saving: ReturnType<typeof setTimeout> | undefined
let writing: Promise<void> = Promise.resolve()
let status: () => string = () => ''

/** For the phone page: how it ended last time, in a line or two, and the whole record to copy. */
export const stopLine = state('No stops recorded yet.')
export const stopText = state('')

const two = (n: number): string => String(n).padStart(2, '0')
function clock(t: number, seconds = true): string {
  const d = new Date(t)
  return `${d.getHours() % 12 || 12}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}
function day(t: number): string { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}` }
function length(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 90 ? `${s} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`
}

/** An error as it may be kept: what kind and where, with anything quoted or number-like taken out. */
export function plainError(e: unknown): string {
  const x = e as { name?: unknown; code?: unknown; message?: unknown; stack?: unknown }
  const clean = (s: string): string => s.replace(/(["'`“‘]).*?(["'`”’]|$)/g, '"…"').replace(/\S*@\S*|https?:\S*/g, '…').replace(/-?\d+\.\d{3,}|\d{5,}/g, '#').replace(/\s+/g, ' ')
  const where = typeof x?.stack === 'string' ? x.stack.split('\n').map(l => /(?:at )?([\w.$<>]+) ?\(/.exec(l)?.[1]).filter(Boolean).slice(0, 4).join(' < ') : ''
  return `${clean([x?.name, x?.code].filter(v => typeof v === 'string').join(' ') || 'Error')}: ${clean(String(x?.message ?? e)).slice(0, 120)}${where ? ` [${where}]` : ''}`
}

function save(): void {
  if (saving || !box) return
  saving = setTimeout(() => { saving = undefined; write() }, pace.saveMs)
}
function write(): void {
  if (!box) return
  box.alive = Date.now()
  box.now = status()
  const line = JSON.stringify(box)
  writing = writing.then(() => storage.set('box', line)).catch(() => undefined)
}

let lastStep = ''
/** Something worth knowing afterwards. Only the app's own words, never the user's. */
export function mark(step: string): void {
  if (!box || (step === lastStep && step !== 'press')) return
  lastStep = step
  box.steps.push(`${clock(Date.now())}  ${step}`)
  if (box.steps.length > STEPS) box.steps.splice(0, box.steps.length - STEPS)
  save()
}

export function oops(where: string, e: unknown): void {
  const what = `${where}: ${plainError(e)}`
  if (box) { box.errorAt = Date.now(); box.error = what }
  mark(`ERROR ${what}`)
  write()                                           // at once: there may not be time for more
}

/** Runs it; an error is written down and goes no further, so one bad moment does not take the app along. */
export function guard<A extends unknown[]>(where: string, f: (...a: A) => void): (...a: A) => void {
  return (...a: A): void => { try { f(...a) } catch (e) { oops(where, e) } }
}

/** How the last run ended, as far as can be told from here. */
export function verdict(b: Box): string {
  if (b.errorAt && b.alive - b.errorAt < 15000) return `DailyHUD had an error just before (${b.error}).`
  if (b.goneAt && b.alive - b.goneAt < 60000) return 'The glasses screen went away first: it was closed, the glasses lost their connection, or the RayNeo app took it down.'
  return 'No error was seen. It was cut off in the middle of things, by the RayNeo app, the phone or the glasses.'
}

function report(b: Box, next: number): string {
  return [
    `Stopped ${day(b.alive)} between ${clock(b.alive)} and ${clock(Math.min(next, b.alive + pace.beatMs + 2000))}, after ${length(b.alive - b.began)}. Started again ${clock(next)}.`,
    verdict(b), `DailyHUD ${b.version}. At the end: ${b.now}`, ...b.steps,
  ].join('\n')
}

function show(): void {
  stopText.set(reports.join('\n\n'))
  const top = reports[0]?.split('\n')
  stopLine.set(top ? `${top[0]}\n${top[1]}` : 'No stops recorded yet.')
}

export function copyable(): string {
  // What is going on right now as well, so a problem can be reported while it lasts.
  const now = box ? `Running now, ${clock(Date.now())}, for ${length(Date.now() - box.began)}. DailyHUD ${VERSION}. ${status()}${box.error ? `\nLast error at ${clock(box.errorAt)}: ${box.error}` : ''}\n${box.steps.join('\n')}\n\n` : ''
  return `DailyHUD crash log\n\n${now}${reports.length ? reports.join('\n\n') : 'No stops recorded.'}`
}

export async function clearStops(): Promise<void> {
  reports = []
  show()
  await storage.set('boxes', '[]')
}

/** Starts the record, after putting away the one from last time. */
export async function startBox(now: () => string): Promise<void> {
  status = now
  try {
    const old: unknown = JSON.parse(String(await storage.get('boxes') || '[]'))
    if (Array.isArray(old)) reports = old.filter((r): r is string => typeof r === 'string')
    const last = JSON.parse(String(await storage.get('box') || 'null')) as Box | null
    if (last && Array.isArray(last.steps) && typeof last.alive === 'number') {
      reports = [report(last, Date.now()), ...reports].slice(0, REPORTS)
      await storage.set('boxes', JSON.stringify(reports))
    }
  } catch { /* a record that cannot be read is no reason not to start */ }
  show()
  box = { version: VERSION, began: Date.now(), alive: Date.now(), now: '', steps: [], errorAt: 0, error: '', goneAt: 0 }
  mark('started')
  try {
    appContext.onSceneVisibilityChanged(({ target, visible }) => {
      if (box && target === 'glasses') box.goneAt = visible ? 0 : Date.now()
      mark(`${target} screen ${visible ? 'up' : 'gone'}`)
      if (!visible) write()                         // there may not be time for more
    })
  } catch { /* not on this version */ }
  setInterval(write, pace.beatMs)
}

let beatAt = 0
/** Called every two seconds. A long gap means everything stood still: the phone slept, or it froze. */
export function beat(): void {
  const now = Date.now()
  if (beatAt && now - beatAt > 8000) mark(`stood still for ${length(now - beatAt)}`)
  beatAt = now
}

/** Every timer in the app: an error in one is written down instead of ending the app. */
export function guardTimers(): void {
  try {
    const g = globalThis as unknown as Record<'setTimeout' | 'setInterval', (f: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => unknown>
    for (const name of ['setTimeout', 'setInterval'] as const) {
      const plain = g[name]
      g[name] = (f, ms, ...a) => plain(typeof f === 'function' ? guard('timer', f) : f, ms, ...a)
    }
  } catch { /* they cannot be wrapped here: the rest still works */ }
}
