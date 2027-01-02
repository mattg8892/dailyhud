// Voice control: everything the crown can do, by voice. Off unless it is turned on.
//
// On the clock screen it waits for "Hey Claude", or whatever wake words the user picked. On any other screen the buttons can simply be said, because
// something is up that you are looking at. A sentence that is not one of the commands does nothing there.
//
// Whatever is heard is turned into words on the phone itself. Only what follows "Hey Claude" (or an answer
// to Claude's own question) goes on to Claude; everything else is dropped on the spot.
import { state, storage } from 'rapp'
import { aloudAt, collapse, confirmTitle, confirmYes, deaf, flash, hush, micBusy, onEarFinish, onEnds, run, screen, screenSince, setHands, spoken, type Route } from './model'
import { mark, plainError } from './blackbox'
import { keepMic, liveWords, openEar, QUIET_MS, wordsIn, type Speech, type Words } from './recorder'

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

export const DEFAULT_WAKE = 'Hey Claude'
/** The user's own wake words, or '' for the usual ones. */
let custom = ''
export const wakeText = state(DEFAULT_WAKE)            // the box on the phone page
export const voiceHelp = state('')
export function wakeName(): string { return custom || DEFAULT_WAKE }

/** How many letters have to change to turn one word into the other. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** Roughly how a word sounds: consonants only, those that are easily mixed up written alike. "Jarvis" is jrfs. */
function sound(word: string): string {
  const w = word.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/dg/g, 'j').replace(/[cs]h/g, 'x').replace(/c(?=[eiy])/g, 's').replace(/g(?=[eiy])/g, 'j')
    .replace(/[cq]/g, 'k').replace(/x(?=.)/g, 'x').replace(/z/g, 's').replace(/v/g, 'f')
  return (w[0] ?? '') + w.slice(1).replace(/[aeiouhwy]/g, '').replace(/(.)\1+/g, '$1')
}

const HEY = /^(hey|hay|hi|ok|yo|hate|heya)$/
const plainly = (w: string): string => tidy(w).replace(/\bokay\b/g, 'ok').replace(/ /g, '')

/** Other ways this phone writes the wake words when they are said, learned with "Teach it". */
let learned: string[] = []

/** The same for wake words of the user's own. A letter or two may differ: names are often spelled another way. */
function afterCustom(text: string): string | undefined {
  const words = text.trim().split(/[\s,]+/)
  const plain = words.map(plainly)
  const each = custom.split(/[\s,]+/).map(plainly).filter(w => w)
  const hey = each.length > 1 && HEY.test(each[0])
  const name = hey ? each.slice(1) : each
  const want = name.join('')
  const slack = want.length >= 9 ? 2 : want.length >= 5 ? 1 : 0
  const fits = (s: number, k: number, loose: boolean): boolean => {
    const off = apart(plain.slice(s, s + k).join(''), want)
    // Word for word, each has to be close by itself: "your glasses" is not "yo glasses".
    if (off <= slack && (k === name.length ? name.every((w, i) => apart(plain[s + i], w) <= (w.length < 3 ? 0 : w.length < 7 ? 1 : 2)) : off <= 1)) return true
    // Right after a "hey", something that sounds much like it is it: "hey Travis" for "hey Jarvis".
    const code = sound(want)
    return loose && code.length >= 3 && off <= Math.floor(want.length * 0.67) && apart(sound(plain.slice(s, s + k).join('')), code) <= 1
  }
  const tail = (at: number): string => words.slice(at).join(' ').replace(/^[\s,.!?]+/, '')
  const first = /^(um|uh|so|and|oh)$/.test(plain[0]) ? 1 : 0
  const sizes = [name.length, name.length - 1, name.length + 1].filter(k => k > 0)
  for (let s = first; s < words.length; s++) {
    const after = HEY.test(plain[s]) ? s + 1 : undefined
    for (const k of sizes) {
      // In the middle of other talk it takes a clear "hey" and the name.
      if (after !== undefined && after + k <= words.length && fits(after, k, s === first)) return tail(after + k)
      if (s === first && !hey && s + k <= words.length && fits(s, k, false)) return tail(s + k)
      // "Yoglasses": run together into one word.
      if (s === first && hey && k === name.length && apart(plain[s], each.join('')) <= 1 && plain[s].length >= 6) return tail(s + 1)
    }
  }
  return undefined
}

function afterLearned(text: string): string | undefined {
  const words = text.trim().split(/[\s,]+/)
  const plain = words.map(plainly)
  for (const from of /^(um|uh|so|and|oh)$/.test(plain[0]) ? [0, 1] : [0]) {
    for (const way of learned) {
      const n = way.split(' ').length
      if (plain.slice(from, from + n).join(' ') === way) return words.slice(from + n).join(' ').replace(/^[\s,.!?]+/, '')
    }
  }
  return undefined
}

/** What is wrong with these as wake words, or '' when they will do. */
export function wakeProblem(text: string): string {
  const t = tidy(text)
  if (t.replace(/ /g, '').length < 4) return 'Too short. Use at least four letters, or two words.'
  if (t.length > 40 || t.split(' ').length > 5) return 'Too long. Five words at most.'
  const taken = (['card', 'inbox', 'tasks', 'call', 'reply', 'dictate', 'confirm', 'offer', 'answer', 'people', 'dash'] as Route[]).some(r => command(t, r))
  if (taken || /^(hey|okay|yeah|this|that|what|when|with|have|just|like|know|well|they|then|there|here)$/.test(t)) return 'That is said too often, or is already a command. Pick something you would not say by accident.'
  return ''
}

function paintWake(): void {
  put(wakeText, wakeName())
  put(voiceHelp, `Say "${wakeName()}", then what you want: "texts", "tomorrow", "call Sam", "take me to…", or any question. After Claude answers, just keep talking; say "that is all", "thank you" or "I'm done" to end. When a screen is up, just say its button: "reply", "ignore", "next", "send it", "cancel", "back", "close". The crown keeps working.`)
}
function put(s: { get(): string; set(v: string): void }, v: string): void { if (s.get() !== v) s.set(v) }
paintWake()

/** Saves what is in the box. Empty, or the usual words, goes back to "Hey Claude". Returns what went wrong, or ''. */
export async function saveWake(text = wakeText.get()): Promise<string> {
  const words = text.replace(/\s+/g, ' ').trim()
  const usual = !words || tidy(words) === tidy(DEFAULT_WAKE)
  if (!usual) {
    const problem = wakeProblem(words)
    if (problem) return problem
  }
  if ((usual ? '' : words) !== custom && learned.length) { learned = []; await storage.set('wakeWays', '') }
  custom = usual ? '' : words
  paintWake()
  if (on && close) voiceStatus.set(`Voice control: listening. Say "${wakeName()}".`)
  await storage.set('wake', custom)
  return ''
}

/** What follows the wake words, '' when nothing does, or undefined when they were not said. */
export function afterWake(text: string): string | undefined {
  const way = afterLearned(text)
  if (way !== undefined) return way
  if (custom) return afterCustom(text)
  const t = tidy(text)
  const m = WAKE.exec(t)
  if (!m) {
    const late = /\b(?:hey|hay|okay|ok),? (?:claude|claud|cloud)\b[\s,.!?]*(.*)$/i.exec(text)      // in the middle of other talk
    if (late) return late[1]
  }
  if (!m) return undefined
  // Cut the same number of words off the original, to keep its spelling and capitals.
  const words = m[0].trim().split(' ').length
  const rest = text.trim().split(/[\s,]+/)
  const joined = /^(hey|hi|ok|okay)[a-z]/i.test(rest[0] ?? '') && !/^(hey|hi|ok|okay)$/i.test(rest[0]) ? 1 : words
  return rest.slice(joined).join(' ').replace(/^[\s,.!?]+/, '')
}

// ---- Teaching it ------------------------------------------------------------------------------

const LESSONS = 5
let lesson: { heard: string[]; right: number; stop: ReturnType<typeof setTimeout> } | undefined
export const teachLine = state('')

/** Listens to the wake words said five times and remembers how this phone writes them down. */
export function teach(): void {
  if (!on) { put(teachLine, 'Turn voice control on first.'); return }
  if (lesson) clearTimeout(lesson.stop)
  collapse()
  lesson = { heard: [], right: 0, stop: setTimeout(() => endLesson(), 60000) }
  prompt()
}

function prompt(): void {
  if (!lesson) return
  const line = `Say "${wakeName()}"  (${lesson.heard.length + 1} of ${LESSONS})`
  put(teachLine, `${line}. Pause after each one.`)
  flash(line, 15000)
}

function learn(text: string): void {
  if (!lesson) return
  const way = text.trim().split(/[\s,]+/).map(plainly).filter(w => w).join(' ')
  if (!way) return
  lesson.heard.push(way)
  if (afterWake(text) !== undefined) lesson.right++
  // Only something short that is not an everyday word or a command may stand in for the wake words.
  else if (way.split(' ').length <= 4 && !wakeProblem(way)) learned.push(way)
  if (lesson.heard.length >= LESSONS) endLesson()
  else prompt()
}

function endLesson(): void {
  if (!lesson) return
  const { heard: all, right } = lesson
  clearTimeout(lesson.stop)
  lesson = undefined
  const now = all.filter(w => afterWake(w) !== undefined).length
  put(teachLine, all.length === 0 ? 'I did not hear anything. Is voice control on and the glasses connected?'
    : `I understood ${right} of ${all.length} before, and ${now} of ${all.length} now. This is what your phone heard: ${all.map(w => `"${w}"`).join(', ')}.`)
  flash(`Learned. ${now} of ${all.length} now.`, 4000)
  void storage.set('wakeWays', JSON.stringify(learned)).catch(() => undefined)
}

type Act = () => void
// Saying yes, the ways people do. Sending a text or making a call takes a clear one; for things that stay on
// your own phone, "perfect" or "looks good" will do as well.
const SURE = '(?:yes|yeah|yep|yup|sure|absolutely|definitely|of course|correct|confirm|confirmed|confirm it|do it|do that|go ahead|go for it|please do|lets do it|lets go|(?:that is|thats|that looks|that sounds|it is|its) (?:correct|right|good|great|perfect|it))'
const DOING = '(?:(?:please |go ahead and )?(?:add|save|put|mark|change|create|schedule|book|make|send|text|call) (?:it|that|this|them|him|her)(?: (?:to|on|in) (?:my |the )?(?:calendar|list|tasks?|task list|schedule|there)| there| down| up)?)'
const YES = new RegExp(`^(?:(?:ok|okay|yes|yeah|yep|yup|sure|please|and) )*(?:${SURE}|${DOING})(?: (?:please|now|for me))*$`)
const FINE = /^(?:(?:ok|okay|yes|yeah|oh|that|it|thats|this) )*(?:ok|okay|perfect|great|good|looks (?:good|great|right|perfect)|sounds (?:good|great|right|perfect)|works|works for me|awesome|excellent|wonderful)$/

// The word on the button always works, also the way the phone tends to write it: a lone "end" comes out as "and".
const LABEL: Record<string, string> = {
  End: '(?:end|and|an|in|ending|ended|hand|exit|quit|stop)(?: (?:it|that|this|them|(?:the |my )?(?:navigation|navigating|directions?|trip|route|map)))?',
  Send: '(?:send|sent|sand|cent|scent|sending)(?: (?:it|that|this|the (?:text|message|reply)))?',
  Call: '(?:call|called|cal|calling|dial|phone)(?: (?:it|them|him|her|now))?',
  Complete: '(?:complete|completed|completes|finish|finished|done|mark it (?:done|complete|finished))(?: (?:it|that|this))?',
  Confirm: '(?:confirm|confirmed|confirms|conform|can firm)(?: (?:it|that|this))?',
}
const AGREE = '(?:(?:yes|yeah|yep|yup|sure|ok|okay|please) )*'
/** The button's own word, said once or a few times over. */
function onLabel(t: string): boolean {
  const word = LABEL[confirmYes.get()] ?? tidy(confirmYes.get())
  return word !== '' && new RegExp(`^${AGREE}${word}(?: ${word})*(?: (?:please|now))?$`).test(t)
}

/** Whether this is a yes to what is waiting on screen, and whether it also ends the conversation ("yes, thank you"). */
export function yesTo(text: string): { yes: boolean; last: boolean } {
  const clear = confirmYes.get() === 'Send' || /^Call /.test(confirmTitle.get())
  const agrees = (t: string): boolean => onLabel(t) || YES.test(t) || SEND.test(t) || (!clear && FINE.test(t))
  const t = tidy(text)
  if (agrees(t)) return { yes: true, last: false }
  const words = t.split(' ')
  for (let k = 1; k < words.length; k++) {
    if (agrees(words.slice(0, k).join(' ')) && isAll(words.slice(k).join(' '))) return { yes: true, last: true }
  }
  return { yes: false, last: false }
}
const SEND = /^((yes|yeah|ok|okay) )?send( it| that| the text| message)?$/
const NO = /^(no|nope|nah|no thank you|no thanks|cancel|cancel it|cancel that|canceled|cancelled|council|counsel|stop|dont|dont send( it)?|never ?mind|forget it)$/
const AGAIN = /^(retry|re try|retries|retried|redo|again|try again|start over|redo it|say it again)$/
const BACK = /^(go )?back$/
const CLOSE = /^(close|close it|close that|exit|dismiss|go away|hide|clear|done|clock|home|go home)$/
const NEXT = /^(next|next one|skip|another|another one|more)$/

/** The buttons of each screen, as they would be said. Whole sentences only: a word in passing is not a command. */
const BUTTONS: Partial<Record<Route, Array<[RegExp, number | Act]>>> = {
  card: [[/^(reply|replay|rely|answer|respond|reply to (it|that|them|him|her))$/, 0], [/^(ignore|ignore it|ignore that|not now|later)$/, 1], [CLOSE, () => spoken.close()], [NO, () => spoken.close()]],
  alert: [[CLOSE, 0], [/^(ok|okay|got it|ignore|no|next)$/, 0]],
  inbox: [[/^(reply|replay|rely|answer|respond)$/, 0], [/^quick( reply)?$/, 1], [NEXT, 2], [/^(ignore|ignore it|ignore that|done|mark it done|clear it)$/, 3], [BACK, 4], [/^(new|new (text|message)|write one|write a text)$/, 5]],
  tasks: [[NEXT, 0], [/^(new|new task|add|add a task|add task|add one)$/, 1], [/^(complete|complete it|completed|finished|finish it|mark it (done|complete|finished)|check it off|its done|that ones done|done)$/, 2], [BACK, 3]],
  calendar: [[NEXT, 0], [BACK, 1]],
  call: [[/^(ignore|ignore it|not now)$/, 0], [/^(answer|answer it|pick up|accept)$/, 1], [/^(decline|decline it|reject|hang up)$/, 2]],
  reply: [[/^(use this|use it|use that|that one|this one)$/, 0], [SEND, 0], [YES, 0], [NEXT, 1], [BACK, 2]],
  dictate: [[SEND, 0], [YES, 0], [/^(add|add it|ask|ask it)$/, 0], [AGAIN, 1], [NO, 2], [BACK, 2]],
  confirm: [[YES, 0], [SEND, 0], [/^(complete|complete it|end|end it|end directions|call|call them|call (him|her))$/, 0], [NO, 1], [BACK, 1]],
  offer: [[YES, 0], [SEND, 0], [/^(call|call them|call (him|her)|add it|end|end it|go|take me there|start)$/, 0], [AGAIN, 1], [NEXT, 1], [NO, 2], [BACK, 2]],
  answer: [[CLOSE, 0], [BACK, 0], [/^(ask more|ask|reply|follow up|follow up question|ask again|another question)$/, 1]],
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
  [/^(new (text|message)|people|contacts|quick contacts)$/, () => spoken.people()],
  [/^(claude|talk|ask|ask a question|question)$/, () => spoken.listen()],
  [/^(end|and|an|in|exit|quit|stop|cancel|close|turn off) (the |my )?(directions?|navigation|navigating|trip|route|map)$/, () => spoken.endTrip()],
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

let close: ((now?: boolean) => Promise<void>) | undefined
let opening = false
let waitUntil = 0
let fails = 0
let blocked = ''                            // why it cannot work on this phone, until it is switched on again
let chain: Promise<void> = Promise.resolve()
export const pace = { checkMs: 300, retryMs: 3000, giveUpMs: 5000, waitMs: 7000, noWordsMs: 8000 }

function dot(v: number): void { if (micDot.get() !== v) micDot.set(v) }
function dim(): void { dot(on && close ? 0.45 : 0) }

function obey(act: Act): void {
  spoken.start()
  try { act() } catch (error) { voiceStatus.set(`Voice control: ${String((error as Error)?.message ?? error)}`) }
}

// Ways to end a conversation. A plain "okay" or "cool" is not one: people say those while they listen.
const LEAD = '(?:(?:ok|okay|no|nope|yes|yeah|yep|alright|all right|great|perfect|cool|awesome|good|nice|got it|well|and|thanks|thank you) )*'
const TAIL = '(?: (?:for now|for today|thanks|thank you|then|buddy|claude|so much|very much|a lot|for your help|for the help|i needed|i need))*'
const ENDS = [
  '(?:that is|thats|that will be|thatll be|that was) (?:all|it|everything)', '(?:that will|thatll) do(?: it)?',
  '(?:im|i am|were|we are) (?:all )?(?:done|good|finished|all set|set)(?: here)?', 'all (?:done|set|good)',
  'thanks', 'thank you', 'many thanks', 'appreciate it', 'i appreciate it', 'nothing else', 'nothing more', 'no more questions',
  'goodbye', 'good bye', 'bye', 'bye bye', 'see you(?: later)?', 'see ya', 'talk to you later', 'good ?night', 'over and out', 'end (?:the )?(?:conversation|chat)',
]
const ALL = new RegExp(`^${LEAD}(?:${ENDS.join('|')})${TAIL}$`)
/** "That is all", "thank you", "goodbye": the conversation is over. */
export function isAll(text: string): boolean { return ALL.test(tidy(text)) }

const NODS = /^(?:(?:ok|okay|cool|nice|great|perfect|awesome|good|got it|alright|all right|wow|huh|hm+|uh|um|oh|ah|yeah|yes|yep|right|sure|i see|interesting) ?)+$/
const LEAVE = /^(close|close it|close that|exit|dismiss|cancel|stop|never ?mind|forget it)$/

/** In a conversation, what is said goes to Claude unless it is plainly for the screen. */
function reply(text: string, here: Route, asked: boolean): Act | undefined {
  const t = tidy(text)
  if (LEAVE.test(t) && here === 'answer') return () => spoken.done()
  if (here === 'answer' && /^((go )?back|ask more|reply|follow up|done)$/.test(t)) return command(text, here)
  // Claude asked something: "tomorrow", "no" and "yes" are the answer to it, not commands.
  if (asked) return t ? () => spoken.ask(text.trim()) : undefined
  const act = here === 'answer' && NO.test(t) ? () => spoken.done() : command(text, here)
  if (act) return act
  if (!t || NODS.test(t)) return undefined               // "okay, cool" needs no answer
  // With something waiting for a yes, only a real sentence changes it ("make it seven instead").
  if (here === 'offer' && t.split(' ').length < 3) return undefined
  return () => spoken.ask(text.trim())
}

function heardLast(rest: string): void { voiceStatus.set(`Voice control: listening. Last heard "${wakeName()} ${rest}".`) }

/** Something is waiting for a yes: takes one, and never lets "thank you" throw it away unanswered. */
function waiting(text: string, here: Route): boolean {
  if (here !== 'offer' && here !== 'confirm') return false
  const { yes, last } = yesTo(text)
  if (yes) { obey(() => { if (last) spoken.lastThing(); run(here, 0) }); return true }
  const t = tidy(text)
  // Anything else short that is not one of the buttons gets an answer too: silence looks like it is broken.
  const lost = !isAll(text) && t !== '' && t.split(' ').length < 3 && command(text, here) === undefined
  if (!isAll(text) && !lost) return false
  spoken.stay()
  flash(`Not done yet. Say "${confirmYes.get()}" or "Cancel".`, 5000)
  return true
}

/** The words of a finished stretch of speech. */
export function heard(text: string, s: { at: number }, here: Route = screen()): void {
  const rest = afterWake(text)
  if (rest === undefined) {
    // Without "Hey Claude": only a button of a screen that was already up when the words began.
    if (here === 'home' || s.at < screenSince()) return
    if (waiting(text, here)) return
    if (isAll(text)) { obey(() => spoken.done()); return }
    const talk = spoken.talk()
    const act = talk.on ? reply(text, here, talk.asked) : command(text, here)
    if (act) obey(act)
    return
  }
  if (rest) heardLast(rest)
  if (!rest) { obey(() => spoken.listen()); return }
  ours(rest, s, here)
}

/** Something meant for this app: said after the wake words, or on the listening screen they brought up. */
function ours(rest: string, s: { at: number }, here: Route): void {
  if (s.at >= screenSince() && waiting(rest, here)) return
  if (isAll(rest)) { obey(() => spoken.done()); return }
  const talk = spoken.talk()
  if (talk.on && talk.asked && s.at >= screenSince()) { obey(() => spoken.ask(rest)); return }
  // A button only counts if it was already up when the words began: "send it" is never taken early.
  const act = command(rest, s.at < screenSince() ? 'home' : here)
  obey(act ?? (() => spoken.ask(rest)))
}

// ---- While it is being said -------------------------------------------------------------------
//
// The words come in while someone is still speaking. The moment they begin with the wake words the listening
// screen comes up, and how long a pause means "finished" depends on what has been said so far.

interface Take {
  s: Speech
  words: Words
  from: Route             // the screen that was up when it began
  follow: boolean         // the listening screen was already up, so the wake words are not needed
  mine: boolean           // meant for this app
  rest: string            // what follows the wake words, so far
  over: boolean
  newest: number          // when the last new word came in
  cut?: boolean           // only the end of it is being listened to
}
let cur: Take | undefined
let patience: ReturnType<typeof setTimeout> | undefined
let giveUp: ReturnType<typeof setTimeout> | undefined

/** What was said, less the wake words. Undefined while it is not known to be for us and has to be. */
function said(t: Take, text = t.words.text()): string | undefined {
  if (t.follow) return text
  for (const guess of [text, ...t.words.others()]) { const rest = afterWake(guess); if (rest !== undefined) return rest }
  return undefined
}

/** These screens keep their place: what is on them is what is being talked about. */
function stays(here: Route): boolean { return here === 'card' || here === 'alert' || here === 'call' || here === 'offer' || here === 'confirm' || spoken.talk().on }

const ASKS = /^(?:(?:and|so|but|okay|ok|wait|no) )*(?:what|whats|how|hows|why|when|whens|where|wheres|who|whos|which|is|are|was|do|does|did|can|could|should|will|would|tell|add|text|call|remind|make|change|put|take)\b/

/** How much of this is word for word in that: the share of pairs of neighboring words found in it. */
function overlap(words: string[], own: string): number {
  let same = 0
  for (let i = 0; i + 1 < words.length; i++) if (own.includes(` ${words[i]} ${words[i + 1]} `)) same++
  return same / Math.max(1, words.length - 1)
}

/**
 * Whether these words are only what Claude already said: DailyHUD's own voice leaking from the headphones
 * into the glasses' mic, or the user reading the answer on screen out to someone. Neither is a question.
 */
export function isEcho(text: string, at: number): boolean {
  const words = tidy(text).split(' ').filter(w => w)
  const own = ` ${tidy(aloudAt(at))} `
  if (own.trim()) {
    // One word that answers the question being read out ("End directions?", "end") is an answer, not an echo.
    if (words.length < 2) return words.length === 0 || own.includes(` ${words[0]} `) && !((screen() === 'offer' || screen() === 'confirm') && yesTo(text).yes)
    if (overlap(words, own) >= 0.6) return true
  }
  const shown = ` ${tidy(spoken.shown())} `
  return words.length >= 3 && shown.trim() !== '' && !ASKS.test(words.join(' ')) && overlap(words, shown) >= 0.6
}

function changed(t: Take): void {
  if (t.over || !on || deaf()) return
  t.newest = Date.now()
  if (lesson) return
  if (isEcho(t.words.text(), t.s.at)) { if (spoken.talk().on) spoken.talkWords(''); return }
  if (t.mine || spoken.talk().on || afterWake(t.words.text()) !== undefined) hush()        // talking over it stops it
  const rest = said(t)
  if (t.from !== 'home' && !t.mine && spoken.talk().on) spoken.talkWords(rest ?? t.words.text())
  if (rest === undefined) return
  if (!t.mine) {
    t.mine = true
    if (giveUp) clearTimeout(giveUp)
    if (stays(screen())) flash('Listening…', 4000)
    else obey(() => spoken.earOpen())
  }
  t.rest = rest
  spoken.earWords(rest)
}

const KEEP_BYTES = 16000 * 2 * 1.6          // the last 1.6 seconds: enough for wake words that were being said just then
const OPEN_END = /(?:^| )(?:and|or|but|so|to|the|a|an|my|for|with|at|on|in|of|from|that|is|are|if|because|about|um|uh|like|then|her|his|our|your)$/
const MORE_LIKELY = /^(call|text|message|reply|respond|answer|tell|today|tomorrow|tasks?|texts?|yes|no|add|what|open|show)$/

const DICTATES = /\b(?:text|tell|message|reply|say|send|remind|remove|delete|also|list|tasks?|calendar)\b/

/** A whole command already: nothing to gain by waiting for more. */
function ready(t: Take): boolean {
  const text = t.words.text()
  if (lesson || isEcho(text, t.s.at)) return false
  const rest = t.mine ? said(t) : t.from === 'home' ? undefined : text
  if (!rest) return false
  if ((t.from === 'offer' || t.from === 'confirm') && yesTo(rest).yes) return true
  if (isAll(rest)) return true
  return !spoken.talk().on && command(rest, t.from) !== undefined
}

function pauseFor(t: Take | undefined): number {
  if (!t) return QUIET_MS
  const words = tidy(said(t) ?? t.words.text())
  if (t.mine && !words) return 600                        // just the wake words: the screen is up and waiting
  if (ready(t)) return MORE_LIKELY.test(words) ? 800 : 450
  if (OPEN_END.test(words)) return 2000                   // "remind me to…": they are not done
  // A long request or a text is made up while it is being said: the longer it gets, the more time there is to think.
  const n = words.split(' ').length
  if ((t.mine || spoken.talk().on) && (n >= 12 || (n >= 6 && DICTATES.test(words)))) return n >= 30 ? 3200 : 2400
  return spoken.talk().on ? 1200 : t.mine ? 1000 : t.from === 'home' ? 600 : QUIET_MS
}

/** The listening screen is up and nobody says anything: it goes away by itself. */
function wait(): void {
  if (patience) clearTimeout(patience)
  patience = setTimeout(() => { patience = undefined; if (!cur && spoken.listening()) spoken.earClose() }, pace.waitMs)
}

function begin(s: Speech): void {
  if (patience) clearTimeout(patience)
  const follow = spoken.listening()
  const t: Take = { s, words: liveWords(wakeName(), () => changed(t)), from: screen(), follow, mine: follow, rest: '', over: false, newest: Date.now() }
  cur = t
  t.words.push(s.sound())
  s.more = t.words.push
  if (giveUp) clearTimeout(giveUp)
  if (t.from === 'home') giveUp = setTimeout(() => anew(t), pace.giveUpMs)
}

/**
 * Other talk goes on and on, or there is steady noise: what was heard so far is dropped and listening starts
 * afresh from the last moment, so that the wake words are still caught whenever they come.
 */
function anew(t: Take): void {
  if (t.mine || t.over) return
  t.words.drop()
  t.words = liveWords(wakeName(), () => changed(t))
  t.words.push(t.s.sound().slice(-KEEP_BYTES))
  t.s.more = t.words.push
  t.cut = true
  giveUp = setTimeout(() => anew(t), pace.giveUpMs)
}

function letGo(t: Take): void {
  t.over = true
  t.s.more = undefined
  t.words.drop()
  if (cur === t) cur = undefined
}

function finish(t: Take): void {
  if (t.over) return
  t.over = true
  t.s.more = undefined
  if (cur === t) cur = undefined
  if (giveUp) clearTimeout(giveUp)
  const soon = ready(t) ? t.words.text() : undefined
  if (soon !== undefined) t.words.drop()
  chain = chain.then(async () => {
    let text = soon
    try {
      if (text === undefined) text = await t.words.end().catch(async (error: unknown) => {
        // The phone would not do it live: hand it the whole recording instead, the slower way.
        if (/not on this phone|not installed|Allow microphone|Android 13/.test(String((error as Error)?.message ?? error))) throw error
        return t.cut ? '' : wordsIn(t.s.sound(), wakeName())
      })
      fails = 0
    } catch (error) {
      if (t.mine) spoken.earClose()
      const why = String((error as Error)?.message ?? error)
      if (/unreachable|timeout|closed|reachable|bad answer/i.test(why)) return
      blocked = /not on this phone|not installed/.test(why)
        ? 'This phone cannot turn speech into words by itself yet. In Android settings, search for "on-device recognition" and add English, then turn voice control off and on.' : why
      voiceStatus.set(`Voice control: ${blocked}`)
      void shut()
      return
    }
    if (!on || micBusy()) { spoken.earClose(); return }
    settle(t, text)
  })
}

function settle(t: Take, text: string): void {
  if (lesson) { learn(text); return }
  if (deaf()) return                          // said while Claude was busy answering
  if (text && isEcho(text, t.s.at)) { if (spoken.talk().on) spoken.talkWords(''); if (spoken.listening() && !cur) wait(); return }
  const rest = said(t, text) ?? (t.mine ? t.rest : undefined)
  if (rest === undefined) {
    if (text) heard(text, t.s)
    if (spoken.talk().on && screen() === 'answer') spoken.talkWords('')
    return
  }
  if (!rest) {
    // The wake words alone: the listening screen stays up for what comes next.
    if (!stays(screen())) obey(() => spoken.earOpen())
    else if (!spoken.talk().on) { obey(() => spoken.listen()); return }
    if (!cur) wait()
    return
  }
  heardLast(rest)
  spoken.earClose()
  ours(rest, t.s, screen())
}

onEnds(isAll)
onEarFinish(() => { if (cur) finish(cur); else spoken.earClose() })

async function open(): Promise<void> {
  opening = true
  try {
    const shutter = await openEar({
      began: s => { dot(1); spoken.stay(); begin(s) },
      pauseMs: () => pauseFor(cur),
      // Other people's talk is dropped and begun afresh now and then. What is meant for us may take its time.
      // When there is sound but no new words come, it is only noise.
      longestMs: () => cur && (cur.mine || spoken.talk().on) ? (Date.now() - cur.newest > pace.noWordsMs ? 0 : 300000) : 20000,
      going: () => undefined,
      ended: () => { dim(); if (cur) finish(cur) },
      taken: () => { close = undefined; if (cur) letGo(cur); dim() },
      lost: why => {
        close = undefined
        if (cur) letGo(cur)
        spoken.earClose()
        dim()
        waitUntil = Date.now() + pace.retryMs * Math.min(10, ++fails)
        mark(`mic lost: ${plainError(why)}`)
        voiceStatus.set(`Voice control: the mic stopped (${why}). Trying again.`)
      },
    })
    if (!on || micBusy() || deaf()) { await shutter(); close = undefined; return }
    close = shutter
    mark('mic on: voice control')
    spoken.ear(true)
    if (!voiceStatus.get().startsWith('Voice control: listening.')) voiceStatus.set(`Voice control: listening. Say "${wakeName()}".`)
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
  if (c) { mark('mic off: voice control'); await c() }
}

/** For the crash log. */
export function micState(): string { return `voice control ${on ? 'on' : 'off'}, its mic ${close ? 'open' : 'closed'}` }

/** Keeps the ear open whenever it should be, and out of the way while something is being dictated. */
function check(): void {
  if (opening) return
  const want = on && !blocked && !micBusy() && !deaf()
  spoken.ear(want && close !== undefined)
  if (!want) {
    if (cur && deaf()) letGo(cur)
    if (close) void shut()
    return
  }
  if (!close && Date.now() >= waitUntil) void open()
}

let checker: ReturnType<typeof setInterval> | undefined

export async function setVoice(next: boolean): Promise<void> {
  on = next
  keepMic.on = next
  setHands(next)
  blocked = ''
  fails = 0
  waitUntil = 0
  if (cur) letGo(cur)
  spoken.earClose()
  voiceLabel.set(`Voice control: ${on ? 'on' : 'off'}`)
  voiceStatus.set(on ? 'Voice control: starting…' : '')
  if (checker) clearInterval(checker)
  checker = on ? setInterval(check, pace.checkMs) : undefined
  if (on) check()
  else await shut()
  await storage.set('voice', on)
}

export async function loadVoice(): Promise<void> {
  const saved = await storage.get('wake')
  if (typeof saved === 'string' && saved && !wakeProblem(saved)) { custom = saved; paintWake() }
  try {
    const ways: unknown = JSON.parse(String(await storage.get('wakeWays') || '[]'))
    if (Array.isArray(ways)) learned = ways.filter((w): w is string => typeof w === 'string').slice(0, 30)
  } catch { /* none yet */ }
  if ((await storage.get('voice')) === true) await setVoice(true)
}

export function toggleVoice(): void { void setVoice(!on) }
