// Voice control: everything the crown can do, by voice. Off unless it is turned on.
//
// On the clock screen it waits for "Hey Claude". On any other screen the buttons can simply be said, because
// something is up that you are looking at. A sentence that is not one of the commands does nothing there.
//
// Whatever is heard is turned into words on the phone itself. Only what follows "Hey Claude" (or an answer
// to Claude's own question) goes on to Claude; everything else is dropped on the spot.
import { state, storage } from 'rapp'
import { flash, micBusy, run, screen, screenSince, setHands, spoken, type Route } from './model'
import { openEar, wordsIn, type Speech } from './recorder'

export const voiceLabel = state('Voice control: off')
export const voiceStatus = state('')
export const micDot = state(0)              // how bright the mic mark is: 0 off, dim listening, 1 hearing something
let on = false

// ---- What was said ------------------------------------------------------------------------

export function tidy(text: string): string {
  return text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9&\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

// The phone does not always spell the name right, so what it tends to write instead counts too.
const WAKE = /^(?:(?:um|uh|so|and|oh) )?(?:(?:hey|hay|hi|ok|okay|yo) ?(?:there )?(?:claude|claud|clod|cloud|clouds|clawed|claudes|clyde|klaus|claus|quad|called|clot|clog)|(?:a|he|hey) (?:claude|claud|cloud))\b ?/

/** What follows "Hey Claude", '' when nothing does, or undefined when it was not said. */
export function afterWake(text: string): string | undefined {
  const t = tidy(text)
  const m = WAKE.exec(t)
  if (!m) return undefined
  // Cut the same number of words off the original, to keep its spelling and capitals.
  const words = m[0].trim().split(' ').length
  const rest = text.trim().split(/[\s,]+/)
  const joined = /^(hey|hi|ok|okay)[a-z]/i.test(rest[0] ?? '') && !/^(hey|hi|ok|okay)$/i.test(rest[0]) ? 1 : words
  return rest.slice(joined).join(' ').replace(/^[\s,.!?]+/, '')
}

type Act = () => void
const YES = /^(yes|yeah|yep|yup|sure|confirm|correct|do it|go ahead|ok|okay|thats right|sounds good|lets go)$/
const SEND = /^((yes|yeah|ok|okay) )?send( it| that| the text| message)?$/
const NO = /^(no|nope|cancel|stop|dont|dont send( it)?|never ?mind|forget it)$/
const AGAIN = /^(retry|redo|again|try again|start over|redo it|say it again)$/
const BACK = /^(go )?back$/
const CLOSE = /^(close|close it|close that|exit|dismiss|go away|hide|clear|done|clock|home|go home)$/
const NEXT = /^(next|next one|skip|another|another one|more)$/

/** The buttons of each screen, as they would be said. Whole sentences only: a word in passing is not a command. */
const BUTTONS: Partial<Record<Route, Array<[RegExp, number | Act]>>> = {
  card: [[/^(reply|answer|respond|reply to (it|that|them|him|her))$/, 0], [/^(ignore|ignore it|ignore that|not now|later)$/, 1], [CLOSE, () => spoken.close()], [NO, () => spoken.close()]],
  alert: [[CLOSE, 0], [/^(ok|okay|got it|ignore|no|next)$/, 0]],
  inbox: [[/^(reply|answer|respond)$/, 0], [/^quick( reply)?$/, 1], [NEXT, 2], [/^(ignore|ignore it|ignore that)$/, 3], [BACK, 4]],
  tasks: [[NEXT, 0], [/^(new|new task|add|add a task|add task|add one)$/, 1], [/^(complete|complete it|completed|finished|finish it|mark it (done|complete|finished)|check it off|its done|that ones done)$/, 2], [BACK, 3]],
  calendar: [[BACK, 0]],
  call: [[/^(ignore|ignore it|not now)$/, 0], [/^(answer|answer it|pick up|accept)$/, 1], [/^(decline|decline it|reject|hang up)$/, 2]],
  reply: [[/^(use this|use it|use that|that one|this one)$/, 0], [SEND, 0], [YES, 0], [NEXT, 1], [BACK, 2]],
  dictate: [[SEND, 0], [YES, 0], [/^(add|add it|ask|ask it)$/, 0], [AGAIN, 1], [NO, 2], [BACK, 2]],
  confirm: [[YES, 0], [SEND, 0], [/^(complete|complete it|end|end it|end directions|call|call them|call (him|her))$/, 0], [NO, 1], [BACK, 1]],
  offer: [[YES, 0], [SEND, 0], [/^(call|call them|call (him|her)|add it|end|end it|go|take me there|start)$/, 0], [AGAIN, 1], [NEXT, 1], [NO, 2], [BACK, 2]],
  answer: [[/^(read on|keep going|continue|go on|more|next)$/, () => { if (spoken.moreToRead()) run('answer', 0) }], [/^(follow up|follow up question|ask again|another question)$/, 1], [BACK, 2]],
  people: [[NEXT, 0], [/^(text|text them|text (him|her)|message)$/, 1], [/^(call|call them|call (him|her))$/, 2], [BACK, 3]],
  dash: [[BACK, 6]],
}

/** Places to go, from anywhere. */
const PLACES: Array<[RegExp, Act]> = [
  [/^(dash|dashboard|menu|main menu)$/, () => spoken.dash()],
  [/^(texts?|messages?|text messages)$/, () => spoken.texts()],
  [/^(today|my day|calendar|my calendar|todays (calendar|schedule))$/, () => spoken.today()],
  [/^(tomorrow|tomorrows (calendar|schedule))$/, () => spoken.tomorrow()],
  [/^(tasks?|task list|to ?do list|to ?dos?|list)$/, () => spoken.tasks()],
  [/^(people|contacts|quick contacts)$/, () => spoken.people()],
  [/^(claude|talk|ask|ask a question|question)$/, () => spoken.listen()],
  [/^(end|stop|cancel) (directions|navigation|navigating|the trip|trip|the route)$/, () => spoken.endTrip()],
  [/^(voice control off|turn (off )?voice control( off)?|stop listening|turn off the mic)$/, () => { void setVoice(false); flash('Voice control is off') }],
]

/** What to do about these words on this screen, or undefined when they are not a command. */
export function command(text: string, here: Route): Act | undefined {
  const t = tidy(text).replace(/^(please|ok|okay|um|uh) (?=\S+ ?\S)/, '').replace(/ please$/, '')
  if (!t) return undefined
  for (const [words, what] of BUTTONS[here] ?? []) {
    if (words.test(t)) return typeof what === 'number' ? () => run(here, what) : what
  }
  if (NO.test(t) && here !== 'home') return () => spoken.close()
  if (CLOSE.test(t)) return here === 'home' ? undefined : () => spoken.close()
  const place = t.replace(/^(open|show|show me|go to|check|read|read me|whats|see|pull up)( up)?( my| the)? (?=\S)/, '')
  for (const [words, what] of PLACES) if (words.test(t) || words.test(place)) return what
  const to = /^(call|text|message) (.+)$/.exec(t)
  if (to) {
    const i = spoken.contact(to[2])
    if (i >= 0) return to[1] === 'call' ? () => spoken.call(i) : () => spoken.text(i)
  }
  // "Reply on my way": the words themselves, with a text on screen. It is shown before anything is sent.
  const said = /^\s*(?:reply|respond|answer|say|tell (?:him|her|them))[\s,:]+(?:saying |with |that )?(.+?)[\s.]*$/i.exec(text)
  if (said && (here === 'card' || here === 'inbox')) return () => { spoken.reply(said[1]) }
  return undefined
}

// ---- Listening --------------------------------------------------------------------------------

let close: (() => Promise<void>) | undefined
let opening = false
let waitUntil = 0
let fails = 0
let blocked = ''                            // why it cannot work on this phone, until it is switched on again
let awake: Speech | undefined               // it began with "Hey Claude": the rest of it is for us
let skip: Speech | undefined                // it did not: no need to look at the rest
let chain: Promise<void> = Promise.resolve()
let queued = 0
export const pace = { checkMs: 300, retryMs: 3000 }

function dim(): void { micDot.set(on && close ? 0.45 : 0) }

/** Works out the words, one stretch at a time. When it falls behind, the newest thing said wins. */
function hear(s: Speech, then: (text: string) => void): void {
  const mine = ++queued
  chain = chain.then(async () => {
    if (mine < queued - 1 || !on || micBusy()) return
    try {
      then(await wordsIn(s.sound()))
      fails = 0
    } catch (error) {
      blocked = String((error as Error)?.message ?? error)
      if (/not on this phone|not installed/.test(blocked)) blocked = 'This phone cannot turn speech into words by itself yet. In Android settings, search for "on-device recognition" and add English, then turn voice control off and on.'
      else if (/unreachable|timeout|closed|reachable/i.test(blocked)) { blocked = ''; return }
      voiceStatus.set(`Voice control: ${blocked}`)
      void shut()
    }
  })
}

function obey(act: Act): void {
  spoken.start()
  try { act() } catch (error) { voiceStatus.set(`Voice control: ${String((error as Error)?.message ?? error)}`) }
}

/** The words of a finished stretch of speech. */
export function heard(text: string, s: { at: number }, here: Route = screen()): void {
  const rest = afterWake(text)
  if (rest === undefined) {
    // Without "Hey Claude": only a button of a screen that was already up when the words began.
    if (here === 'home' || s.at < screenSince()) return
    const act = command(text, here)
    if (act) obey(act)
    return
  }
  voiceStatus.set(`Voice control: listening. Last heard "Hey Claude${rest ? ` ${rest}` : ''}".`)
  if (!rest) { obey(() => spoken.listen()); return }
  // A button only counts if it was already up when the words began: "send it" is never taken early.
  const act = command(rest, s.at < screenSince() ? 'home' : here)
  obey(act ?? (() => spoken.ask(rest)))
}

async function open(): Promise<void> {
  opening = true
  try {
    const shutter = await openEar({
      began: () => micDot.set(1),
      going: s => {
        // Only the clock screen needs to know early: a long talk that is not for us is not listened through.
        if (screen() !== 'home') return
        hear(s, text => {
          if (afterWake(text) !== undefined) { awake = s; if (screen() === 'home') flash('Listening…', 6000) } else skip = s
        })
      },
      ended: s => {
        dim()
        if (skip === s) return
        hear(s, text => {
          if (skip === s) return
          if (awake === s) flash('One moment…', 600)
          if (text) heard(text, s)
        })
      },
      taken: () => { close = undefined; dim() },
      lost: why => {
        close = undefined
        dim()
        waitUntil = Date.now() + pace.retryMs * Math.min(10, ++fails)
        voiceStatus.set(`Voice control: the mic stopped (${why}). Trying again.`)
      },
    })
    if (!on || micBusy()) { await shutter(); close = undefined; return }
    close = shutter
    voiceStatus.set('Voice control: listening. Say "Hey Claude".')
  } catch (error) {
    waitUntil = Date.now() + pace.retryMs * Math.min(10, ++fails)
    voiceStatus.set(`Voice control: ${String((error as Error)?.message ?? error)}`)
  } finally {
    opening = false
    dim()
  }
}

async function shut(): Promise<void> {
  const c = close
  close = undefined
  dim()
  if (c) await c()
}

/** Keeps the ear open whenever it should be, and out of the way while something is being dictated. */
function check(): void {
  if (opening) return
  const want = on && !blocked && !micBusy()
  if (!want) { if (close) void shut(); return }
  if (!close && Date.now() >= waitUntil) void open()
}

let checker: ReturnType<typeof setInterval> | undefined

export async function setVoice(next: boolean): Promise<void> {
  on = next
  setHands(next)
  blocked = ''
  fails = 0
  waitUntil = 0
  awake = skip = undefined
  voiceLabel.set(`Voice control: ${on ? 'on' : 'off'}`)
  voiceStatus.set(on ? 'Voice control: starting…' : '')
  if (checker) clearInterval(checker)
  checker = on ? setInterval(check, pace.checkMs) : undefined
  if (on) check()
  else await shut()
  await storage.set('voice', on)
}

export async function loadVoice(): Promise<void> {
  if ((await storage.get('voice')) === true) await setVoice(true)
}

export function toggleVoice(): void { void setVoice(!on) }
