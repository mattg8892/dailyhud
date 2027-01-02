// The little character beside the conversation: it listens, thinks and talks.
//
// Its animations are packaged files that the glasses play by themselves. Getting one across takes a moment,
// so the chosen character is loaded once, in the background, and stays loaded: changing its mood is then only
// a matter of which one is lit. Until an animation is there, or when the glasses will not play it, a still
// picture of the same mood stands in.
import { lottieController, state, storage, type LottieController, type State } from 'rapp'
import { mark } from './blackbox'

export const WHO = ['Robot', 'Ghost', 'Alien', 'Spirit', 'Orb'] as const
export const MOTIONS = ['Smooth', 'Light', 'Still'] as const
const ORB = 4
const STILL = 2
export type Mood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy'
const MOVING: Mood[] = ['listening', 'thinking', 'speaking']

export interface Motion {
  key: string
  file: string
  mood: Mood
  lit: State<number>
  control: LottieController
  state: 'loading' | 'ready' | 'failed'
}

/** The animations on the glasses right now. */
export const motions = state<Motion>([])
export const stillPic = state('@h-ghost-idle.png')
export const stillOn = state(0)
export const helperOn = state(0)          // the character, as a whole
export const orbShown = state(0)          // or the orb in its place
export const whoLabels = WHO.map(w => state(w as string))
export const motionLabel = state('')
export const helperStatus = state('')
export const pace = { startMs: 1500, nextMs: 300, longestMs: 45000 }

let who = 1
let how = 0
let mood: Mood | undefined
let list: Motion[] = []
let round = 0                             // changes when another character or motion is picked
let began = false
let patience: ReturnType<typeof setTimeout> | undefined

const put = <T extends string | number>(s: State<T>, v: T): void => { if (s.get() !== v) s.set(v) }
const name = (): string => WHO[who].toLowerCase()
export function isOrb(): boolean { return who === ORB }

function label(): void {
  WHO.forEach((w, i) => put(whoLabels[i], i === who ? `✓  ${w}` : w))
  put(motionLabel, `Movement: ${MOTIONS[how].toLowerCase()}${how === 1 ? ' (half the pictures)' : how === STILL ? ' (a picture, no movement)' : ''}`)
  const ready = list.filter(m => m.state === 'ready')
  const lost = list.filter(m => m.state === 'failed').map(m => m.mood).filter(m => !ready.some(r => r.mood === m))
  put(helperStatus, who === ORB ? 'The orb moves with your voice.'
    : how === STILL ? 'Pictures only: nothing to load.'
    : `On the glasses: ${ready.length} of ${MOVING.length} animations ready${ready.some(r => /-light\./.test(r.file)) && how === 0 ? ', some in light' : ''}${lost.length ? `. Will not play: ${lost.join(', ')}` : ''}.`)
}
label()

export async function loadHelper(): Promise<void> {
  const w = await storage.get('helperWho')
  const h = await storage.get('helperMotion')
  if (WHO.some(x => x === w)) who = WHO.findIndex(x => x === w)
  if (MOTIONS.some(x => x === h)) how = MOTIONS.findIndex(x => x === h)
  label()
}

/** Picks a character, or the orb. */
export function setWho(i: number): void {
  who = i
  void storage.set('helperWho', WHO[i]).catch(() => undefined)
  again()
}
/** The phone-page button: smooth, light, still. */
export function nextMotion(): void {
  how = (how + 1) % MOTIONS.length
  void storage.set('helperMotion', MOTIONS[how]).catch(() => undefined)
  again()
}

/** Starts loading. Called once the glasses screen is up. */
export function startHelper(): void {
  began = true
  setTimeout(() => again(), pace.startMs)
}

function again(): void {
  round++
  if (patience) clearTimeout(patience)
  list = []
  motions.set([])
  paint()
  label()
  if (began && who !== ORB && how !== STILL) next(round)
}

/** One at a time, so that words and sound still get through meanwhile. */
function next(my: number): void {
  if (my !== round) return
  const todo = MOVING.find(m => !list.some(x => x.mood === m))
  if (!todo) return
  load(my, todo, how === 0 ? 'smooth' : 'light')
}

function load(my: number, which: Mood, kind: 'smooth' | 'light'): void {
  const file = `@h-${name()}-${which}-${kind}.json`
  const motion: Motion = { key: `${my}-${file}`, file, mood: which, lit: state(0), control: lottieController(), state: 'loading' }
  list = [...list, motion]
  motions.set(list)
  if (patience) clearTimeout(patience)
  // No word at all about it: go on with the others. It is still used if it comes in later.
  patience = setTimeout(() => { mark(`helper ${which} is slow`); next(my) }, pace.longestMs)
}

export function motionReady(motion: Motion): void {
  const my = Number(motion.key.split('-')[0])
  if (my !== round || motion.state === 'ready') return
  motion.state = 'ready'
  if (motion.mood === mood) paint()
  else try { motion.control.pause() } catch { /* not up yet */ }
  label()
  if (patience) clearTimeout(patience)
  patience = setTimeout(() => { if (!list.some(m => m.state === 'loading')) next(my) }, pace.nextMs)
}

export function motionFails(motion: Motion, why: string): void {
  const my = Number(motion.key.split('-')[0])
  if (my !== round || motion.state === 'failed') return
  motion.state = 'failed'
  mark(`helper ${motion.mood} will not play: ${why}`)
  paint()
  if (patience) clearTimeout(patience)
  // Too much for these glasses: the lighter one may do. The one that failed is taken off.
  const light = /-smooth\./.test(motion.file)
  patience = setTimeout(() => {
    if (my !== round) return
    if (light) { list = list.filter(m => m !== motion); load(my, motion.mood, 'light') } else next(my)
  }, pace.nextMs)
  label()
}

/** Lights the right one. */
function paint(): void {
  put(helperOn, mood && who !== ORB ? 1 : 0)
  put(orbShown, mood && who === ORB ? 1 : 0)
  const up = mood && who !== ORB ? list.find(m => m.mood === mood && m.state === 'ready') : undefined
  if (mood && who !== ORB && !up) put(stillPic, `@h-${name()}-${mood}.png`)
  put(stillOn, up ? 0 : 1)
  for (const m of list) {
    if (m.state !== 'ready' || m.lit.get() === (m === up ? 1 : 0)) continue
    m.lit.set(m === up ? 1 : 0)
    try { if (m === up) m.control.play(); else m.control.pause() } catch { /* it plays when it can */ }
  }
}

/** What it is doing, or nothing when it is not on this screen. */
export function showMood(now: Mood | undefined): void {
  if (now === mood) return
  mood = now
  paint()
}
export function moodNow(): Mood | undefined { return mood }
