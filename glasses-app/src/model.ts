// Shared state and actions. The glasses and phone screens both read from here.
import { navigationController, scrollController, speechRecognition, state, storage, Toast, type ScrollController, type State } from 'rapp'
import { roughPlace } from './weather'
import { hushAloud, sayAloud } from './link'
import { earLevel, startRecording, type Recording } from './recorder'
import { alertDone, askStart, askWait, callAction, dialPerson, eventAdd, explain, hub, ignoreMessage, sendReply, taskAdd, taskChange, taskDone, textPerson, navStart, tidy, warm, type Place, type Draft, type Hub, type Message, type Task } from './link'
import { mark, oops } from './blackbox'
import { holdOff, isOrb, showMood, type Mood } from './helper'
import { distanceText, endTrip, guide, onGuide, places, setTrip, tripName } from './trip'

export const CANNED = [
  'Yes',
  'No',
  'OK',
  'On my way',
  'Call you in a few',
  "Can't talk right now, I'll text you later",
  'Thanks',
]

export type Route = 'home' | 'dash' | 'inbox' | 'reply' | 'dictate' | 'confirm' | 'tasks' | 'calendar' | 'call' | 'answer' | 'people' | 'offer' | 'card' | 'alert'
// The app opens small: 'home' is the clock in the corner. A press opens 'dash', the dashboard,
// and its buttons lead to the cards: texts, today's tasks, the calendar.
export const nav = navigationController({ initialRoute: 'home' })

function route(): Route {
  return nav.current().name as Route
}

// ---- What each screen shows -------------------------------------------------

// ---- Short messages ------------------------------------------------------------------
//
// The glasses only allow their own pop-up messages from a crown press. A press therefore gets a few ready
// ahead of time, for use now or once something has finished. Anything done by voice uses this app's own
// line at the bottom of the lens instead.

export const hint = state('')
export const hintOn = state(0)
let hintTimer: ReturnType<typeof setTimeout> | undefined
export function flash(message: string, ms = 2500): void {
  put(hint, message)
  put(hintOn, 1)
  if (hintTimer) clearTimeout(hintTimer)
  hintTimer = setTimeout(() => { put(hintOn, 0) }, ms)
}

let ready: Array<(message: string) => void> = []
async function popUp(message: Promise<string>): Promise<void> { Toast.show(await message) }

/** Call at every crown press or tap, first thing. */
export function pressed(): void {
  hush()
  ready = []
  for (let i = 0; i < 3; i++) {
    const message = new Promise<string>(resolve => { ready.push(resolve) })
    popUp(message).catch(() => undefined)
  }
}

// ---- Talking back ---------------------------------------------------------------------
//
// The phone reads answers aloud when that is on there and headphones are connected; otherwise it says nothing
// and answers at once. What is being said is kept here so the mic does not take it for the user speaking.

let aloud = ''
let aloudRun = 0
let aloudEnd = 0
function say(text: string): void {
  const mine = ++aloudRun
  aloud = text
  aloudEnd = 0
  sayAloud(text).then(spoken => {
    if (mine !== aloudRun) return
    aloudEnd = spoken ? Date.now() : 0
    if (!spoken) aloud = ''
    else if (answerPen.busy() && !arriving && route() === 'answer') { answerPen.settle(); wrote() }     // heard to the end: no need to wait for the words
    if (spoken && (route() === 'answer' || route() === 'offer')) awake()       // the time to answer starts now
  }).catch(() => { if (mine === aloudRun) { aloud = ''; aloudEnd = 0 } })
}

/** Stops it at once: someone is talking, or the screen is gone. */
export function hush(): void {
  if (!aloud || aloudEnd) return
  aloudEnd = Date.now()
  aloudRun++
  hushAloud().catch(() => undefined)
}

/** What was being read aloud at this moment, or ''. */
export function aloudAt(at: number): string { return aloud && (!aloudEnd || at < aloudEnd + 400) ? aloud : '' }

// With voice control on, the mic is off while Claude is answering: until the last word is written and has been
// read aloud, and a moment after that, because anything said meanwhile is not for Claude.
export const reading = { gapMs: 1000, hurry: 1 }        // the pause before the mic opens; and how much faster to write, for tests
let readDue = 0
let earLive = false
export function deaf(): boolean {
  if (!hands) return false
  if (aloudAt(Date.now())) return true
  return route() === 'answer' && (thinking || answerPen.busy() || Date.now() < readDue)
}

let told = ''                     // the last short message, for a conversation to pick up on
function tell(message: string): void {
  told = message
  const show = ready.shift()
  if (show) show(message)
  else flash(message)
}

/** Sets a value only when it changed, so an unchanged screen sends nothing to the glasses. */
function put<T extends string | number | boolean>(s: State<T>, value: T): void {
  if (s.get() !== value) s.set(value)
}

// The collapsed corner: clock, a bell with a count, and a new text shown for a few seconds.
export const clock = state('')
export const bellOn = state(0)            // 1 shows the bell, 0 hides it
export const bellCount = state('')
export const cornerBattery = state('')    // "Glasses 76%" or "Phone 82%"
export const cornerLine = state('')       // the one centered line: time, date, temperature, battery
export const homeLine = state('')         // the same on the collapsed screen; only the clock while directions run
export const peek = state('')
export const navDistance = state('')
export const navRoad = state('')
export const navArrow = state('@nav-straight.svg')
export const navArrowOn = state(0)
const ARROWS = ['straight', 'left', 'right', 'slight-left', 'slight-right', 'sharp-left', 'sharp-right', 'uturn-left', 'uturn-right', 'round', 'end']

// The dashboard and its cards
export const dashTitle = state('')
export const dashText = state('')
// The dashboard tiles: a live number on each.
export const tileTexts = state('0')
export const tileToday = state('–')
export const tileTomorrow = state('–')
export const tilePeople = state('–')
export const tileTasks = state('–')
// The other dashboard styles: a count for each item, by its number in ACTIONS.dash, and a preview of the
// highlighted one. `tones` lights the highlighted name and dims the rest.
export const counts = ['0', '–', '–', '', '–', '–', ''].map(c => state(c))
export const strips = ['Texts', 'Today', 'Tmrw', 'Claude', 'People', 'Tasks', '×'].map(c => state(c))
export const tones = [0, 1, 2, 3, 4, 5, 6].map(() => state(0x2ea646))
export const dashTime = state('')           // "7:46", for the big clock
export const dashDate = state('')           // the rest of the top line
/** The roomy preview. Two texts use the four parts; anything else is a heading and up to five lines. */
export const pvHead = state('')
export const pvBody = state('')
export const pvWho = [state(''), state('')]
export const pvText = [state(''), state('')]
/** The small preview: one bright line and one dim one. */
export const pvLine1 = state('')
export const pvLine2 = state('')
// The orb beside the words while the mic is open or Claude is thinking.
export const orbScale = state(1)
export const ring1 = state(1)
export const ring2 = state(1)
export const ring3 = state(1)
export const taskTitle = state('Tasks')
export const taskText = state('')
export const calTitle = state('Today')
export const calText = state('')
export const callWho = state('')
export const confirmYes = state('Send')
export const offerAgain = state('Retry')    // Next while choosing between places
export const useLabel = state('Done')       // the first button while dictating: Done, then Send or Ask
export const ansTitle = state('Claude')
export const ansText = state('…')
// The conversation box: what was said and answered before, dim, then the latest question and its answer.
// Their heights are worked out here, so that it is known where each one starts.
export const chatWas = state('')
export const chatSaid = state('')
export const chatAsked = state('')
export const chatWasH = state(0)
export const chatSaidH = state(0)
export const chatAskedH = state(0)
export const peopleTitle = state('People')
export const peopleText = state('')

export const linkStatus = state('Connecting to the phone app…')
export const inboxTitle = state('DailyHUD')
export const inboxText = state('Connecting…')
export const nextLabel = state('Next')   // More, Next or Top
export const replyTitle = state('Quick reply')
export const replyText = state(CANNED[0])
export const dictStatus = state('')
export const dictText = state('')
export const confirmTitle = state('')
export const confirmText = state('')

// ---- Which button is highlighted ---------------------------------------------
//
// The glasses give no way to start a screen with a button already highlighted. So by default
// this app draws its own highlight and moves it with the crown ("highlight mode"). If the crown
// does not move it on some firmware, the phone screen can switch to the glasses' built-in focus.

export const GREEN = 0x44ff66
export const BLACK = 0x000000
/** The line under a button that is not the highlighted one. */
export const LINE = 0x1f6a33

function ringSet(n: number): State<number>[] {
  const out: State<number>[] = []
  for (let i = 0; i < n; i++) out.push(state(LINE))
  return out
}

/** Outline color of each button, by screen. Green on the highlighted one. */
export const rings: Record<Route, State<number>[]> = {
  people: ringSet(4), offer: ringSet(3),
  card: ringSet(2), alert: ringSet(1), home: ringSet(1), dash: ringSet(7), inbox: ringSet(6), reply: ringSet(3), dictate: ringSet(3),
  confirm: ringSet(2), tasks: ringSet(4), calendar: ringSet(2), call: ringSet(3), answer: ringSet(2),
}
// ---- Only the buttons that make sense -----------------------------------------------------
//
// Some screens leave out buttons that would do nothing: Next with a single text, Done with nothing there.
// One that is left out takes no room, and the crown passes it by.
export const WIDTHS: Partial<Record<Route, number>> = { inbox: 62, tasks: 92, calendar: 108, people: 92 }
const perButton = (value: (screen: Route) => number): Partial<Record<Route, State<number>[]>> => {
  const out: Partial<Record<Route, State<number>[]>> = {}
  for (const screen of Object.keys(WIDTHS) as Route[]) out[screen] = rings[screen].map(() => state(value(screen)))
  return out
}
/** How much room each button has right now, 0 when it is left out, and whether it is lit. */
export const room = perButton(screen => WIDTHS[screen] ?? 0)
export const shows = perButton(() => 1)
const offered: Partial<Record<Route, number[]>> = {}

/** The buttons of a screen in the order the crown goes through them. */
function orderOf(screen: Route): number[] {
  if (screen === 'dash') return DASH_STYLES[dashStyle].order
  return offered[screen] ?? rings[screen].map((_, i) => i)
}

/** Says which buttons a screen has now. If the highlighted one went away, the first one takes over. */
function buttons(screen: Route, which: number[]): void {
  offered[screen] = which
  room[screen]?.forEach((w, i) => put(w, which.includes(i) ? WIDTHS[screen] ?? 0 : 0))
  shows[screen]?.forEach((w, i) => put(w, which.includes(i) ? 1 : 0))
  if (route() === screen && !which.includes(selected)) { selected = which[0]; paint() }
}

let selected = 0

// Everything that changes on the lens goes over Bluetooth, so a turn of the crown sends as little as it can: one
// underline goes out and another lights up. What belongs to the new spot (the preview on the dashboard) follows
// once the crown rests, so nothing piles up in front of the next turn.
export const turning = { drawMs: 80, previewMs: 250 }
let ringUp: State<number> | undefined
let drawnAt = 0
let drawNext: ReturnType<typeof setTimeout> | undefined
let previewNext: ReturnType<typeof setTimeout> | undefined
/** The box beside the character is the same on most screens, so it stays on the lens instead of being sent each time. */
export const frameOn = state(0)
/** So is voice control's mark, at the right-hand end of the top row. */
export const markOn = state(0)
/** For the crash log: whether turns of the crown come in at all. */
export const crown = { turns: 0, presses: 0, at: 0 }
/** The older dashboards show nothing under what is not highlighted. */
function unlit(): number { return route() === 'dash' && dashStyle !== CHAT_HOME ? BLACK : LINE }

function paintRing(): void {
  if (drawNext) clearTimeout(drawNext)
  drawNext = undefined
  drawnAt = Date.now()
  const ring = rings[route()][selected]
  // Set without looking whether it was so already: should one drawing get lost, the next turn puts it right.
  if (ringUp && ringUp !== ring) ringUp.set(unlit())
  ring.set(GREEN)
  ringUp = ring
}

function paintSpot(): void {
  if (previewNext) clearTimeout(previewNext)
  previewNext = undefined
  if (route() !== 'dash') return
  if (dashStyle !== CHAT_HOME) tones.forEach((tone, i) => put(tone, i === selected ? GREEN : 0x2ea646))
  showPreview()
}

function paint(): void {
  paintRing()
  paintSpot()
}

/** The crown moved: the highlight at once, or with the next drawing when it spins; the rest when it rests. */
function paintTurn(): void {
  const wait = drawnAt + turning.drawMs - Date.now()
  if (wait <= 0) paintRing()
  else if (!drawNext) drawNext = setTimeout(paintRing, wait)
  if (route() !== 'dash') return
  if (turning.previewMs <= 0) { paintSpot(); return }
  if (previewNext) clearTimeout(previewNext)
  previewNext = setTimeout(paintSpot, turning.previewMs)
}

/** Call after any change of screen: the highlight starts on the first (main) button. */
export function enter(first?: number): void {
  const all = orderOf(route())
  const start = first !== undefined && all.includes(first) ? first : all[0]
  mark(`screen: ${route()}`)
  screenAt = Date.now()
  const here = route()
  put(frameOn, here === 'home' || here === 'card' || here === 'alert' || (here === 'dash' && dashStyle !== CHAT_HOME) ? 0 : 1)
  put(markOn, here === 'home' || (here === 'dash' && dashStyle !== CHAT_HOME) ? 0 : 1)
  selected = start
  if (ringUp && !rings[here].includes(ringUp)) put(ringUp, LINE)
  const off = unlit()
  rings[here].forEach((ring, i) => { if (i !== start) put(ring, off) })
  paint()
  awake()
}

export function moveHighlight(step: 1 | -1): void {
  holdOff()
  crown.turns++
  crown.at = Date.now()
  // On the way somewhere, a turn of the crown on the clock screen offers to end the directions.
  if (route() === 'home' && tripName()) { askEndTrip(); return }
  if (onCard()) holdCard()
  awake()
  const all = orderOf(route())                     // the crown follows the order on screen
  selected = all[(Math.max(0, all.indexOf(selected)) + step + all.length) % all.length]
  paintTurn()
}

const ACTIONS: Record<Route, Array<() => void>> = {
  home: [() => openDash()],
  alert: [() => closeAlert()],
  card: [() => answerCard(), () => { void ignoreCard() }],
  dash: [() => openTexts(), () => openCalendar('today'), () => openCalendar('tomorrow'), () => openAsk(), () => openPeople(), () => openTasks(), () => collapse()],
  // Next is the main button, so a stray press never texts or calls anyone.
  people: [() => nextPerson(), () => textTo(), () => askCall(), () => back()],
  // A press that lands as the answer comes up was meant for the screen before it.
  answer: [() => { if (Date.now() - askedAt > 700) collapse() }, () => openAsk()],
  inbox: [() => openDictation(), () => openQuick(), () => nextMessage(), () => { void ignoreCurrent() }, () => back(), () => openPeople()],
  tasks: [() => nextTask(), () => newTask(), () => askComplete(), () => back()],
  calendar: [() => moreEvents(), () => back()],
  call: [() => leaveCall(), () => { void actOnCall('answer') }, () => { void actOnCall('decline') }],
  reply: [() => useCanned(), () => nextCanned(), () => back()],
  // Retry puts the highlight back on the first button, so the next press is Done, not Retry again.
  // Every step of a conversation with Claude has the same three buttons: Confirm, Retry, Cancel.
  dictate: [() => { void useDictation() }, () => { enter(); void startDictation() }, () => cancelStep()],
  offer: [() => { void confirmGo() }, () => offerRetry?.(), () => cancelConvo()],
  confirm: [() => { void confirmGo() }, () => back()],
}

/** Runs a button. */
export function run(screen: Route, i: number): void {
  stopFollow()                                    // a press takes over from any spoken answer being waited for
  if (screen === 'dash' && route() === 'dash') dashAt = i
  ACTIONS[screen][i]?.()
}

/** A crown press: the highlighted button, or the main button under built-in focus. */
/** A second press right after closing the dashboard was meant for the X, not for opening it again. */
export const again = { ms: 2500 }
let closedAt = 0
/** The X on the dashboard is highlighted. */
export function onClose(): boolean { return route() === 'dash' && selected === 6 }
export function press(): void {
  const was = route()
  if (was === 'home' && Date.now() - closedAt < again.ms) return
  holdOff()
  crown.presses++
  pressed()
  awake()
  run(was, selected)
  if (was === 'dash' && route() === 'home') closedAt = Date.now()
}

// ---- Collapsed and expanded ---------------------------------------------------

const IDLE_MS = 20000           // an open screen left alone shrinks back to the corner
const IDLE_DICTATED_MS = 45000  // longer when there are dictated words waiting
const IDLE_TRIP_MS = 10000      // with directions running, the turns come back soon
const IDLE_ANSWER_MS = 90000    // an answer stays up long enough to read slowly
let idle: ReturnType<typeof setTimeout> | undefined

/** Something happened: restart the count toward shrinking back to the corner. */
function awake(): void {
  if (idle) clearTimeout(idle)
  idle = undefined
  if (route() === 'home' || onCard()) return     // the card takes itself down
  idle = setTimeout(() => {
    // Never shrink mid-sentence, mid-send, or while the phone is ringing.
    if (listening || earUp || sending || thinking || transcribing || route() === 'call' || deaf()) awake()
    else {
      const waiting = route() === 'offer'
      collapse()
      if (waiting) flash('No answer, so nothing was done.', 5000)
    }
  }, route() === 'answer' ? (tripName() ? IDLE_TRIP_MS : IDLE_ANSWER_MS) : route() === 'dictate' || route() === 'offer' ? IDLE_DICTATED_MS : route() === 'confirm' && tripName() ? 8000 : IDLE_MS)
}

/** A press on the corner: the dashboard, with Claude highlighted, so a second press starts talking. */
function openDash(): void {
  clearCard()
  showHome()
  showDash()
  nav.push('dash')
  dashAt = 3
  enter(3)
}

// ---- Dashboard styles ------------------------------------------------------------

const LIST_ORDER = [3, 0, 1, 2, 4, 5, 6]          // Claude, Texts, Today, Tomorrow, People, Tasks, Close
export const DASH_STYLES = [
  { name: 'Side list', order: LIST_ORDER },
  { name: 'Big clock', order: LIST_ORDER },
  { name: 'HUD frame', order: LIST_ORDER },
  { name: 'Claude first', order: LIST_ORDER },
  { name: 'Classic', order: [0, 1, 2, 3, 4, 5, 6] },
  { name: 'Chat', order: [3, 0, 1, 5, 6] },       // Talk, Texts, Events, Tasks, Close
]
export const CHAT_HOME = 5
let dashAt = 3                    // the item last opened, so that Back returns to it
let dashStyle = CHAT_HOME
export const dashStyleLabels = DASH_STYLES.map(s => state(s.name))
export function dashStyleNow(): number { return dashStyle }

function paintStyles(): void {
  DASH_STYLES.forEach((s, i) => put(dashStyleLabels[i], i === dashStyle ? `✓  ${s.name}` : s.name))
}
paintStyles()

export async function loadDashStyle(): Promise<void> {
  const saved = await storage.get('dashStyle')
  const at = DASH_STYLES.findIndex(s => s.name === saved)
  // The chat home came later: everyone starts on it once, and any other can be picked after that.
  const met = await storage.get('chatHome') === true
  if (met && at >= 0) dashStyle = at
  if (!met) {
    await storage.set('chatHome', true)
    await storage.set('dashStyle', DASH_STYLES[dashStyle].name)
  }
  paintStyles()
}

/** Picks a style, and puts it up on the glasses to look at when nothing else is going on there. */
export function setDashStyle(i: number): void {
  dashStyle = i
  paintStyles()
  void storage.set('dashStyle', DASH_STYLES[i].name).catch(() => undefined)
  if (route() === 'dash') collapse()
  if (route() === 'home' && !tripName()) openDash()
}

/** A heading and up to four lines for the box on the chat home: what matters now, or a look at the highlighted icon. */
export const chatHead = state('')
export const chatBody = state('')
/** Letters on a line of the box when this app cuts the lines, and how many lines fit under the heading on the chat home. */
function homeWrap(): number { return Math.floor(630 / cardFont.get()) }
function homeRows(): number { return Math.max(1, Math.min(4, Math.floor(109 / FIT.px))) }

/** At most this many lines, with an ellipsis when there was more. */
function cut(text: string, lines: number): string {
  const all = paginate(text, homeWrap())
  if (all.length <= lines) return all.join('\n')
  return [...all.slice(0, lines - 1), `${`${all[lines - 1]} ${all[lines]}`.slice(0, homeWrap() - 1).trimEnd()}…`].join('\n')
}

function showChatHome(): void {
  const rows = homeRows()
  const list = (head: string, lines: string[]): void => {
    put(chatHead, head)
    put(chatBody, (lines.length > rows && rows > 1 ? [...lines.slice(0, rows - 1), `and ${lines.length - rows + 1} more`] : lines.slice(0, rows)).map(l => cut(l, 1)).join('\n'))
  }
  const events = eventsOn('today')
  const t = info.today
  const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`
  if (selected === 0) {
    const two = messages.slice(0, Math.min(2, rows))
    if (two.length === 0) { list('Texts', ['No texts waiting.', 'Press to write one.']); return }
    put(chatHead, `${many(messages.length, 'text')}  ·  press to open`)
    put(chatBody, two.map(m => cut(`${m.who}: ${m.text}`, Math.max(1, Math.floor(rows / two.length)))).join('\n'))
  } else if (selected === 1) {
    list(events?.length ? `${many(events.length, 'event')} today  ·  press to open` : 'Today', !events ? ['Allow the calendar', 'in the phone app.'] : events.length ? events : ['Nothing left today.'])
  } else if (selected === 5) {
    list(t.tasks.length ? `${many(t.open ?? t.tasks.length, 'task')}  ·  press to open` : 'Tasks', t.tasks.length ? t.tasks.map(x => `${x.urgent ? '! ' : ''}${x.title}`) : ['Nothing open.', 'Press to add one.'])
  } else if (selected === 6) list('Close', ['Back to the clock.'])
  else {
    const h = new Date().getHours()
    const lines: string[] = []
    if (!info.full || t.state !== 'ok') lines.push(cut(dashText.get().split('\n')[0], 2))
    if (info.missed.length) lines.push(cut(`Missed call: ${info.missed[info.missed.length - 1]}`, 1))
    const first = t.tasks.find(x => x.urgent) ?? t.tasks[0]
    const later = [events?.length ? cut(`Next: ${events[0]}`, 1) : '', first ? cut(`${first.urgent ? 'Urgent' : 'To do'}: ${first.title}`, 1) : ''].filter(x => x)
    // A text gets the room that is left.
    if (messages.length) lines.push(cut(`${messages[0].who}: ${messages[0].text}`, Math.max(1, rows - lines.length - later.length)))
    lines.push(...later)
    put(chatHead, h < 4 ? 'Hello, night owl' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')
    put(chatBody, lines.length ? lines.join('\n').split('\n').slice(0, rows).join('\n') : 'Nothing waiting for you.\nPress and talk to me.')
  }
}

let lastAnswer = ''               // what Claude last said, shown on the dashboard for ten minutes
let lastAnswerAt = 0
const ANSWER_KEPT_MS = 10 * 60000

function clockOf(ms: number): string {
  const d = new Date(ms)
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

/** Fills the previews for the highlighted item. Turning the crown only looks: nothing opens. */
function showPreview(): void {
  if (dashStyle === CHAT_HOME) { showChatHome(); return }
  let head = ''
  let lines: string[] = []           // for the list face, already cut to fit one line each
  let body: string | undefined       // running text instead of lines
  let small: [string, string] | undefined
  let two: Message[] = []
  const flat = (t: string): string => t.replace(/\s+/g, ' ').trim()
  const events = (day: 'today' | 'tomorrow', none: string): void => {
    const all = eventsOn(day)
    head = `${day === 'today' ? 'Today' : 'Tomorrow'}${all?.length ? `  ·  ${all.length}` : ''}`
    if (!all) lines = ['Allow the calendar', 'in the phone app']
    else if (all.length === 0) lines = [none]
    else lines = all
  }
  switch (selected) {
    case 0:
      if (messages.length === 0) { head = 'Texts'; lines = ['No texts waiting'] }
      else if (messages.length === 1) { head = `${clip(messages[0].who, 18)}  ·  ${clockOf(messages[0].when)}`; body = flat(messages[0].text) }
      else two = messages.slice(0, 2)
      if (messages.length > 0) small = [`${clip(messages[0].who, 14)}: ${flat(messages[0].text)}`, messages[1] ? `${clip(messages[1].who, 14)}: ${flat(messages[1].text)}` : clockOf(messages[0].when)]
      break
    case 1: events('today', 'Nothing left today'); break
    case 2: events('tomorrow', 'Nothing tomorrow'); break
    case 3: {
      // What needs attention stays in sight here, since this is where the dashboard opens.
      const [first, second] = dashText.get().split('\n')
      const fresh = lastAnswer && Date.now() - lastAnswerAt < ANSWER_KEPT_MS
      head = fresh ? 'Claude said' : 'Claude'
      body = fresh ? `${clip(lastAnswer, 72)}\n${clip(first, 27)}` : `Press and talk\n\n${clip(first, 27)}${second ? `\n${clip(second, 27)}` : ''}`
      small = [fresh ? lastAnswer : 'Press and talk', first]
      break
    }
    case 4:
      head = 'People'
      lines = info.people.list.length ? info.people.list.map(p => p.name) : ['Star people in Contacts']
      break
    case 5: {
      head = 'Tasks'
      const tasks = info.today.tasks
      lines = tasks.length ? tasks.map(t => t.urgent ? `! ${t.title}` : t.title) : ['Nothing open']
      if (tasks.length) small = [tasks[0].title, tasks[0].label || (tasks[1] ? `then ${tasks[1].title}` : '')]
      break
    }
    default: head = 'Close'; lines = ['Back to the clock']
  }
  const left = lines.length - 5
  const shown = left > 0 ? [...lines.slice(0, 4), `and ${lines.length - 4} more`] : lines
  put(pvHead, two.length ? '' : head)
  put(pvBody, two.length ? '' : body ?? shown.map(l => clip(flat(l), 27)).join('\n'))
  for (const i of [0, 1]) {
    put(pvWho[i], two[i] ? `${clip(two[i].who, 18)}  ·  ${clockOf(two[i].when)}` : '')
    put(pvText[i], two[i] ? flat(two[i].text) : '')
  }
  const more = lines.length - 2
  put(pvLine1, small ? small[0] : flat(lines[0] ?? ''))
  put(pvLine2, small ? small[1] : lines[1] ? `${clip(flat(lines[1]), 30)}${more > 0 ? `  (+${more} more)` : ''}` : '')
}

function openTexts(): void {
  index = 0
  page = 0
  showInbox()
  nav.push('inbox')
  enter()
  autoScroll(true)
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function batteryText(): string {
  const b = info.battery
  if (b.glasses >= 0) return `Glasses ${b.glasses}%`
  return b.phone >= 0 ? `Phone ${b.phone}%` : ''
}

let temperature = ''      // "31°F", or '' when it is not known

export function setTemperature(text: string): void {
  temperature = text
  paintCorner()
  if (route() === 'dash') showDash()
}

// Each part of the top line can be turned off on the phone screen. The parts that are left
// are joined and centered, so turning one off just closes the gap.
export type TopItem = 'time' | 'date' | 'temp' | 'battery'
const TOP_NAMES: Record<TopItem, string> = { time: 'Time', date: 'Date', temp: 'Temperature', battery: 'Battery' }
const topOn: Record<TopItem, boolean> = { time: true, date: true, temp: true, battery: true }
export const topLabels: Record<TopItem, State<string>> = {
  time: state('Time: on'), date: state('Date: on'), temp: state('Temperature: on'), battery: state('Battery: on'),
}
export const weatherStatus = state('Weather: not checked yet.')

function paintTop(): void {
  for (const item of Object.keys(topOn) as TopItem[]) put(topLabels[item], `${TOP_NAMES[item]}: ${topOn[item] ? 'on' : 'off'}`)
  paintCorner()
  if (route() === 'dash') showDash()
}

export async function loadTop(): Promise<void> {
  const saved = await storage.get('topLine')
  if (typeof saved === 'string') {
    try {
      const off = JSON.parse(saved) as Partial<Record<TopItem, boolean>>
      for (const item of Object.keys(topOn) as TopItem[]) if (off[item] === false) topOn[item] = false
    } catch { /* keep everything on */ }
  }
  const gap = await storage.get('topGap')
  if (typeof gap === 'number') setGap(gap, false)
  paintTop()
}

export async function toggleTop(item: TopItem): Promise<void> {
  topOn[item] = !topOn[item]
  paintTop()
  await storage.set('topLine', JSON.stringify(topOn))
}

function topParts(): string[] {
  const [time, date] = clock.get().split('  ·  ')
  return [
    topOn.time ? time : '', topOn.date ? date ?? '' : '',
    topOn.temp ? temperature : '', topOn.battery ? batteryText() : '',
  ].filter(part => part)
}

// How far apart the parts of the top line sit: the number of spaces on each side of the dot.
export const GAP_MAX = 8
export const topGap = state(1)
export const gapLabel = state('Spacing: 1')

function paintGap(): void {
  put(gapLabel, `Spacing: ${topGap.get()}`)
  paintCorner()
}

/** Sets the spacing. `save` is false while a slider is still being dragged. */
export function setGap(value: number, save = true): void {
  const n = Math.max(0, Math.min(GAP_MAX, Math.round(Number(value) || 0)))
  put(topGap, n)
  paintGap()
  if (save) void storage.set('topGap', n).catch(() => undefined)
}

export function nudgeGap(step: 1 | -1): void {
  setGap(topGap.get() + step)
}

/** The top line of the corner, as one centered line. */
function paintCorner(): void {
  const pad = ' '.repeat(topGap.get())
  put(cornerLine, topParts().join(`${pad}·${pad}`))
  // Directions have the corners to themselves: only the clock stays, between them.
  put(homeLine, going() ? clock.get().split('  ·  ')[0] : cornerLine.get())
}

/** What a day's tile says: the time of its first event, or how many when none has a time. */
function dayTile(events: string[] | undefined): string {
  if (!events || events.length === 0) return '–'
  for (const e of events) {
    const time = /^\s*(\d{1,2}(:\d{2})?)/.exec(e)?.[1]      // without AM or PM, so it fits
    if (time) return time
  }
  return String(events.length)
}

function showDash(): void {
  const t = info.today
  const today = eventsOn('today')
  const tomorrow = eventsOn('tomorrow')
  put(tileTexts, String(messages.length))
  put(tileToday, dayTile(today))
  put(tileTomorrow, dayTile(tomorrow))
  put(tilePeople, info.people?.list ? String(info.people.list.length) : '–')
  put(tileTasks, info.full && t.state === 'ok' ? String(t.open ?? t.tasks.length) : '–')
  // Two lines under the tiles: what most needs attention, then what is coming up.
  let first: string
  if (info.missed.length > 0) first = `Missed call: ${clip(info.missed[info.missed.length - 1], 26)}`
  else if (messages.length > 0) first = `Text from ${clip(messages[0].who, 28)}`
  else if (!info.full) first = 'Update the phone app'
  else if (t.state === 'error') first = clip(t.problem, 40)
  else if (t.state !== 'ok') first = 'Connecting to the phone app…'
  else if (t.tasks.length > 0) first = `${t.tasks[0].urgent ? 'Urgent' : t.due > 0 ? 'Due' : 'Open'}: ${clip(t.tasks[0].title, 34)}`
  else first = 'Nothing waiting'
  // An urgent task keeps its place here even when a text or a missed call has taken the first line.
  const urgent = t.tasks.find(x => x.urgent)
  const second = urgent && !first.startsWith('Urgent') ? `Urgent: ${clip(urgent.title, 34)}`
    : today && today.length > 0 ? `Today: ${clip(today[0], 34)}`
    : tomorrow && tomorrow.length > 0 ? `Tomorrow: ${clip(tomorrow[0], 32)}`
    : info.full && !info.calendar.allowed ? 'Calendar: allow it in the phone app' : ''
  put(dashText, second ? `${first}\n${second}` : first)
  put(dashTitle, topParts().join('  ·  ') || 'Dashboard')
  put(dashTime, clock.get().split(' ')[0])
  put(dashDate, (topOn.time ? topParts().slice(1) : topParts()).join(' · '))
  const n = [String(messages.length), today ? String(today.length) : '–', tomorrow ? String(tomorrow.length) : '–', '', tilePeople.get(), tileTasks.get(), '']
  n.forEach((c, i) => put(counts[i], c))
  ;['Texts', 'Today', 'Tmrw', 'Claude', 'People', 'Tasks', '×'].forEach((name, i) => put(strips[i], n[i] && n[i] !== '–' ? `${name} ${n[i]}` : name))
  if (route() === 'dash') showPreview()
}

// ---- Tasks: one at a time, Next / New / Complete / Back ----------------------------

let taskIndex = 0

function showTasks(): void {
  const tasks = info.today.tasks
  if (tasks.length === 0) {
    buttons('tasks', [1, 3])
    put(taskTitle, 'Tasks')
    put(taskText, info.today.state === 'ok' ? 'Nothing open. Press New and say one, or type one in the phone app.' : (info.today.problem || 'Connecting to the phone app…'))
    return
  }
  if (taskIndex >= tasks.length) taskIndex = 0
  const task = tasks[taskIndex]
  buttons('tasks', tasks.length > 1 ? [0, 2, 1, 3] : [2, 1, 3])
  put(taskTitle, `Tasks  (${taskIndex + 1} of ${tasks.length})${task.label ? `  ·  ${task.label}` : ''}`)
  put(taskText, task.title)
}

function openTasks(): void {
  taskIndex = 0
  showTasks()
  nav.push('tasks')
  enter()
}

function nextTask(): void {
  const n = info.today.tasks.length
  if (n < 2) {
    tell(n === 0 ? 'Nothing open' : 'That is the only one')
    return
  }
  taskIndex = (taskIndex + 1) % n
  showTasks()
}

/** A finished task comes off the lens at once, without waiting for the next check. */
function dropTask(id: string): void {
  const t = info.today
  const gone = t.tasks.find(x => x.id === id)
  if (!gone) return
  t.tasks = t.tasks.filter(x => x.id !== id)
  if (gone.today && t.due > 0) t.due--
  if (t.open) t.open--
}

function askComplete(): void {
  const task: Task | undefined = info.today.tasks[taskIndex]
  if (!task) {
    tell('Nothing to complete')
    return
  }
  askConfirm('Mark this complete?', task.title, 'Complete', async () => {
    await taskDone(task.id)
    tell('Marked complete')
    dropTask(task.id)
    nav.pop()                                      // back to the Tasks card
    enter()
    showTasks()
  })
}

// ---- People: quick contacts, one at a time, Next / Text / Call / Back -----------

let personIndex = 0

function person(): { id: string; name: string } | undefined {
  const list = info.people.list
  if (personIndex >= list.length) personIndex = 0
  return list[personIndex]
}

function showPeople(): void {
  const who = person()
  buttons('people', !who ? [3] : info.people.list.length > 1 ? [1, 0, 2, 3] : [1, 2, 3])
  if (!who) {
    put(peopleTitle, 'New text')
    put(peopleText, !info.full ? 'Update the DailyHUD phone app to use quick contacts.'
      : !info.people.allowed ? 'Open DailyHUD on the phone and tap "Allow contacts".'
      : 'Star people as Favorites in your Contacts app and they show up here.')
    return
  }
  put(peopleTitle, `New text to  (${personIndex + 1} of ${info.people.list.length})`)
  put(peopleText, who.name)
}

function openPeople(): void {
  personIndex = 0
  showPeople()
  nav.push('people')
  enter()
}

function nextPerson(): void {
  const n = info.people.list.length
  if (n < 2) {
    tell(n === 0 ? 'No quick contacts yet' : 'That is the only one')
    return
  }
  personIndex = (personIndex + 1) % n
  showPeople()
}

/** A new text to the person on screen: straight to the mic, then read it and press Send. */
function textTo(): void {
  const who = person()
  if (!who) {
    tell('No quick contacts yet')
    return
  }
  if (!info.people.canText) {
    tell('On the phone: open DailyHUD, tap "Allow sending texts"')
    return
  }
  target = { key: '', who: who.name, personId: who.id }
  tasking = false
  asking = false
  listenContext = ''
  followUp = false
  convo = undefined
  nav.push('dictate')
  enter()
  void startDictation()
}

function askCall(): void {
  const who = person()
  if (!who) {
    tell('No quick contacts yet')
    return
  }
  if (!info.people.canCall) {
    tell('On the phone: open DailyHUD, tap "Allow phone calls"')
    return
  }
  askConfirm(`Call ${who.name}?`, 'Your phone places the call.', 'Call', async () => {
    await dialPerson(who.id)
    tell(`Calling ${who.name}`)
    collapse()
  })
}

// ---- Talking it through ------------------------------------------------------------
//
// When Claude asks something back ("What do you want to say?") the mic opens by itself. When a text,
// a call or a task change is ready it is shown with Confirm (or Send), Retry and Cancel, and nothing
// happens without a press.

let listenContext = ''           // shown on the listening screen: the question being answered
let followUp = false             // the mic opened by itself; if nothing is said, it closes again
let convo: Draft | undefined     // a message being redone by voice, to be offered again when dictated
let followTimer: ReturnType<typeof setTimeout> | undefined
/** A press takes over: a mic that was about to open by itself does not. */
function stopFollow(): void {
  if (followTimer) clearTimeout(followTimer)
  followTimer = undefined
}

/** "Redo": dictate the message again for the same person, then offer it again. */
function redoDraft(draft: Draft): void {
  stopFollow()
  nav.pop()                                      // leave the confirm screen
  convo = draft
  asking = false
  followUp = false
  target = draft.kind === 'reply' ? { key: draft.id, who: draft.name } : { key: '', who: draft.name, personId: draft.id }
  listenContext = `New message to ${draft.name}. Say it now.`
  nav.push('dictate')
  enter()
  void startDictation()
}

/** Claude asked something back: open the mic by itself, with the question kept on screen. */
function openFollowUp(question: string): void {
  answerUnder = true
  askRun++
  thinking = false
  asking = true
  target = undefined
  convo = undefined
  listenContext = question
  followUp = true
  nav.push('dictate')
  enter()
  void startDictation()
}

// ---- The orb ------------------------------------------------------------------------
//
// While the mic is open the orb swells with your voice and its rings light from the middle outward.
// While the phone works out the words, or Claude is thinking, it breathes slowly. It is only shown
// then; the rest of the time the full text has the screen.

let orbAnim = true
export const orbLabel = state('')
function paintOrbLabel(): void { put(orbLabel, orbAnim ? 'Orb: moves with your voice' : 'Orb: still') }
paintOrbLabel()
export async function loadOrb(): Promise<void> {
  orbAnim = (await storage.get('orbAnim')) !== false
  paintOrbLabel()
}
export async function toggleOrb(): Promise<void> {
  orbAnim = !orbAnim
  paintOrbLabel()
  await storage.set('orbAnim', orbAnim)
}

const ORB_MS = 160
let orbTimer: ReturnType<typeof setInterval> | undefined
let orbLevel = 0
let orbPhase = 0
let lag1 = 0
let lag2 = 0
const two = (n: number): number => Math.round(n * 100) / 100

let orbUp = false
let happyUntil = 0
/** Something was done for you: it is glad for a moment. */
function happy(): void { happyUntil = Date.now() + 3000 }

// A look at the character from the phone page: it goes through its moods once.
let demoAt = 0
const DEMO: Mood[] = ['happy', 'listening', 'thinking', 'speaking']
const DEMO_MS = 2500
export function demoHelper(): void {
  if (route() !== 'home' || tripName() || thinking) return
  talking = false
  turn = { q: 'Is this the one?', a: '' }
  past = undefined
  nav.push('answer')
  enter()
  showAnswer('Your helper', 'This is how I look while I listen, think and talk.')
  demoAt = Date.now()
  setTimeout(() => { if (demoAt && route() === 'answer' && ansHead === 'Your helper') collapse(); demoAt = 0 }, DEMO_MS * DEMO.length + 500)
}

/** What the character is up to on this screen. */
function moodFor(here: Route, hearing: boolean, working: boolean): Mood | undefined {
  if (here === 'dictate') return hearing ? 'listening' : working ? 'thinking' : 'idle'
  if (here === 'dash') return dashStyle !== CHAT_HOME ? undefined : 'idle'      // one picture: a second one would hold up the crown
  if (here === 'home') return undefined
  // It is the one telling you: it talks at first, and for as long as a long text keeps moving.
  if (here === 'card' || here === 'alert') return flasher !== undefined || cardPen.busy() ? 'speaking' : 'idle'
  if (here === 'call') return 'speaking'
  if (here !== 'answer') return 'idle'
  if (ansHead === 'Your helper') return demoAt ? DEMO[Math.min(DEMO.length - 1, Math.floor((Date.now() - demoAt) / DEMO_MS))] : 'idle'
  if (working) return 'thinking'
  if (Date.now() < happyUntil) return 'happy'
  if (answerPen.busy() || aloudAt(Date.now())) return 'speaking'
  return hands && earLive ? 'listening' : 'idle'
}

export function orbTick(): void {
  const here = route()
  const hearing = (listening || earUp) && here === 'dictate'
  const working = (transcribing && here === 'dictate') || (thinking && !arriving && here === 'answer')
  showMood(moodFor(here, hearing, working))
  const live = isOrb() && (hearing || working)
  if (!live) { orbUp = false; return }
  if (!orbUp) { orbUp = true; orbLevel = 0; lag1 = 0; lag2 = 0; orbPhase = 0 }
  if (!orbAnim) {
    put(orbScale, 1); put(ring1, 1); put(ring2, 1); put(ring3, 1)
    return
  }
  if (hearing && (rec || earUp)) {
    // Jumps up with your voice, then eases back down; each ring follows the one inside it.
    orbLevel = Math.max(rec ? rec.level() : earLevel(), orbLevel * 0.6)
    put(orbScale, two(0.86 + 0.2 * orbLevel))
    put(ring3, two(0.35 + 0.65 * lag2))
    put(ring2, two(0.35 + 0.65 * lag1))
    put(ring1, two(0.45 + 0.55 * orbLevel))
    lag2 = lag1
    lag1 = orbLevel
    return
  }
  // Breathing: a slow wave that moves outward through the rings.
  orbPhase += ORB_MS / 1400
  const wave = (shift: number): number => 0.5 + 0.5 * Math.sin((orbPhase - shift) * 2 * Math.PI)
  put(orbScale, two(0.94 + 0.06 * wave(0)))
  put(ring1, two(0.35 + 0.65 * wave(0)))
  put(ring2, two(0.35 + 0.65 * wave(0.2)))
  put(ring3, two(0.35 + 0.65 * wave(0.4)))
}

/** Starts the orb. Called once when the glasses screen is set up. */
export function startOrb(): void {
  if (!orbTimer) orbTimer = setInterval(orbTick, ORB_MS)
}

let offerRetry: (() => void) | undefined

/** Cancel, anywhere in a conversation with Claude: drop it and go back to the dashboard. */
function cancelConvo(): void {
  if (route() === 'offer' && line.next.length) { const left = line; nav.pop(); enter(); void nextInLine(left, 'Skipped'); return }
  if (hands && talking && route() === 'offer') { nav.pop(); talkOn('Cancelled. Anything else?'); return }
  collapse()
  openDash()
}

/** Cancel on the listening screen: a conversation ends; a plain reply goes back to the text it answers. */
function cancelStep(): void {
  if (tasking) {
    tasking = false
    listenContext = ''
    void cancelDictation()
    back()
    return
  }
  if (asking || convo) {
    cancelConvo()
    return
  }
  void cancelDictation()
  back()
}

/** The last step: what is about to happen, with Confirm (or Send), Retry and Cancel. */
function askOffer(title: string, text: string, yes: string, action: () => Promise<void>, retry: () => void, middle = 'Retry'): void {
  put(offerAgain, middle)
  if (line.of > 1) title += `  (${line.at} of ${line.of})`
  onYes = action
  offerRetry = retry
  confirmShownAt = Date.now()
  put(confirmTitle, title)
  put(confirmText, text)
  put(confirmYes, yes)
  nav.push('offer')
  enter()
  reviewScroll(text, offerScroller, () => route() === 'offer' && confirmText.get() === text)
}

// ---- Several things in one breath --------------------------------------------------
//
// "The haircut is done, and so is the meat, and text Sam I am on my way." What changes the lists or the calendar
// is shown together and takes one yes. Texts, directions and calls each get their own, one after the other.

interface Line { next: Draft[]; at: number; of: number; note: string }
const noLine = (): Line => ({ next: [], at: 0, of: 0, note: '' })
let line = noLine()
const TOGETHER = ['done', 'add', 'change', 'event']
const LAST = ['text', 'reply', 'stop', 'go', 'call']

function lineUp(first: Draft): Draft {
  const all = [first, ...(first.more ?? [])]
  const lists = all.filter(d => TOGETHER.includes(d.kind ?? 'text'))
  const others = all.filter(d => !lists.includes(d)).sort((a, b) => LAST.indexOf(a.kind ?? 'text') - LAST.indexOf(b.kind ?? 'text'))
  const offers = lists.length > 1 ? [{ kind: 'batch' as const, id: '', name: '', text: '', more: lists }, ...others] : [...lists, ...others]
  line = { next: offers.slice(1), at: 1, of: offers.length, note: first.note ?? '' }
  return offers[0]
}

/** The next one of several, over the conversation. */
async function nextInLine(left: Line, said: string): Promise<void> {
  if (route() !== 'answer') { if (route() !== 'home') collapse(); nav.push('answer'); enter() }
  talking = true
  line = { ...left, next: left.next.slice(1), at: left.at + 1 }
  const d = left.next[0]
  if (d.kind === 'go') {
    try {
      const got = await places(d.name)
      choices = got.found
      choice = 0
      inMiles = got.miles
    } catch { choices = [] }
    if (choices.length === 0) { const note = `${line.note} I could not find ${d.name}.`.trim(); line = noLine(); talkOn(`${said}. ${note} Anything else?`); return }
  }
  offerDraft(d)
  if (route() === 'offer') say(`${said}. ${confirmTitle.get()} ${confirmText.get().replace(/\n/g, ', ')}`)
}

const flatText = (d: Draft): string => (d.kind === 'done' ? d.name : d.text).replace(/\n/g, ', ')

async function doOne(d: Draft): Promise<void> {
  if (d.kind === 'done') { await taskDone(d.id); dropTask(d.id) }
  else if (d.kind === 'add') await taskAdd(d.name, d.due ?? '', d.urgent === true)
  else if (d.kind === 'change') await taskChange(d.id, d.due ?? '', d.urgent === true)
  else await eventAdd(d)
}

function offerBatch(all: Draft[], again: () => void): void {
  const kind = all.every(d => d.kind === all[0].kind) ? all[0].kind : undefined
  const n = all.length
  const where = all.find(d => d.calendar)?.calendar
  const title = kind === 'done' ? `Mark these ${n} complete?` : kind === 'add' ? `Add these ${n} tasks?` : kind === 'change' ? `Change these ${n} tasks?`
    : kind === 'event' ? `Add these ${n} to ${where ? clip(where, 16) : 'your calendar'}?` : `Do all ${n} of these?`
  const names: Partial<Record<string, string>> = { done: 'Done', add: 'Add', change: 'Change', event: 'Calendar' }
  askOffer(title, all.map(d => `${kind ? '' : `${names[d.kind ?? '']}: `}${flatText(d)}`).join('\n'), 'Confirm', async () => {
    const failed: string[] = []
    for (const d of all) try { await doOne(d) } catch { failed.push(clip(d.name, 30)) }
    if (failed.length === n) throw new Error('None of them worked. Try again.')
    tell(failed.length ? `${n - failed.length} of ${n} done. Not done: ${failed.join(', ')}` : `All ${n} ${kind === 'done' ? 'marked complete' : kind === 'add' || kind === 'event' ? 'added' : kind === 'change' ? 'changed' : 'done'}`)
    collapse()
    void refresh()
  }, again)
}

/** What Claude proposed from a spoken request: shown for a press, never done on its own. */
function offerDraft(draft: Draft): void {
  const kind = draft.kind ?? 'text'
  offerGoesOn = kind !== 'call'
  // Retry on a message dictates it again for the same person. Retry on anything else starts the request over.
  const again = (): void => {
    nav.pop()
    openAsk()
  }
  if (kind === 'batch') {
    offerBatch(draft.more ?? [], again)
  } else if (kind === 'go') {
    offerPlace(again)
  } else if (kind === 'stop') {
    askOffer('End directions?', tripName() || draft.name, 'End', async () => {
      await endTrip()
      tell('Directions ended')
      collapse()
    }, again)
  } else if (kind === 'call') {
    askOffer(`Call ${draft.name}?`, 'Your phone places the call.', 'Confirm', async () => {
      await dialPerson(draft.id)
      tell(`Calling ${draft.name}`)
      collapse()
    }, again)
  } else if (kind === 'done') {
    askOffer('Mark this complete?', draft.name, 'Confirm', async () => {
      await taskDone(draft.id)
      tell('Marked complete')
      dropTask(draft.id)
      collapse()
      void refresh()
    }, again)
  } else if (kind === 'add') {
    askOffer('Add this to your tasks?', draft.text, 'Confirm', async () => {
      await taskAdd(draft.name, draft.due ?? '', draft.urgent === true)
      tell('Added')
      collapse()
      void refresh()
    }, again)
  } else if (kind === 'change') {
    askOffer('Change this task?', draft.text, 'Confirm', async () => {
      await taskChange(draft.id, draft.due ?? '', draft.urgent === true)
      tell('Changed')
      collapse()
      void refresh()
    }, again)
  } else if (kind === 'event') {
    // The calendar is named, so an event never lands on the wrong one unseen.
    const where = draft.calendar ? ` (${clip(draft.calendar, 20)})` : ''
    askOffer(draft.both ? `Add to calendar${where} and tasks?` : `Add to calendar${where}?`, draft.text, 'Confirm', async () => {
      await eventAdd(draft)
      const on = draft.calendar ? `your ${clip(draft.calendar, 20)} calendar` : 'your calendar'
      tell(draft.both ? `On ${on} and tasks` : `On ${on}`)
      collapse()
      void refresh()
    }, again)
  } else if (kind === 'reply') {
    askOffer(`Reply to ${draft.name}?`, draft.text, 'Send', async () => {
      await sendReply(draft.id, draft.text)
      tell(`Sent to ${draft.name}`)
      markAnswered(draft.id)
      collapse()
      void refresh()
    }, () => redoDraft(draft))
  } else {
    askOffer(`Text ${draft.name}?`, draft.text, 'Send', async () => {
      await textPerson(draft.id, draft.text)
      tell(`Sent to ${draft.name}`)
      collapse()
    }, () => redoDraft(draft))
  }
}

// ---- Directions ----------------------------------------------------------------------

let choices: Place[] = []         // places that match what was asked for, nearest first
let choice = 0
let inMiles = true

/** The place to go, with Confirm, Next (or Retry when there is only one) and Cancel. */
function offerPlace(again: () => void): void {
  const place = choices[choice]
  if (!place) return
  const many = choices.length > 1
  const where = place.address && place.address !== place.name ? `${clip(place.address, 60)}\n` : ''
  askOffer(`Go to ${clip(place.name, 30)}?`, `${where}${distanceText(place.meters, inMiles)} away${many ? `  (${choice + 1} of ${choices.length})` : ''}`, 'Confirm', async () => {
    await navStart(place)
    tell(`Routing you to ${clip(place.name, 40)} now`)
    collapse()
    void refreshAfterChange()
  }, many ? () => {
    choice = (choice + 1) % choices.length
    nav.pop()
    offerPlace(again)
  } : again, many ? 'Next' : 'Retry')
}

function askEndTrip(): void {
  askConfirm('End directions?', tripName(), 'End', async () => {
    await endTrip()
    tell('Directions ended')
    collapse()
  })
}

/** True while turns are on the clock screen, whoever they come from. */
function going(): boolean {
  return guide !== undefined || (!notice && info.nav !== undefined)
}

/** The left side of the clock screen: arrow, distance and road. */
function paintNav(): void {
  // DailyHUD's own directions go on even when the phone app is slow to answer. Those from Google Maps
  // do not: they come through the phone app, and an old turn is worse than none.
  const go = guide ?? (notice ? undefined : info.nav)
  put(navDistance, go ? go.distance || (guide ? '' : 'Next') : '')
  put(navRoad, go ? clip(go.road || info.nav?.turn || '', 44) : '')
  const arrow = ARROWS.includes(go?.arrow ?? '') ? go!.arrow! : ''
  if (arrow) put(navArrow, `@nav-${arrow}.svg`)
  put(navArrowOn, arrow ? 1 : 0)
}
onGuide(() => { if (route() === 'home') showHome() })

// ---- A new task by voice --------------------------------------------------------

let tasking = false          // the dictation on screen is a new task

/** New: straight to the mic; then the words are shown with Add, Retry and Cancel. */
function newTask(): void {
  tasking = true
  asking = false
  convo = undefined
  followUp = false
  target = undefined
  listenContext = 'New task. Say it now.'
  nav.push('dictate')
  enter()
  void startDictation()
}

/** Adds the dictated task. If the phone app cannot take it, the words stay up to try again. */
async function addDictatedTask(text: string): Promise<void> {
  if (sending) return
  sending = true
  put(dictStatus, 'Adding…')
  try {
    await taskAdd(text)
    if (!tasking || route() !== 'dictate') return   // left the screen meanwhile
    tasking = false
    listenContext = ''
    void cancelDictation()
    nav.pop()                                       // back to the Tasks card, on the new task
    enter()
    await refreshAfterChange()
    const said = text.replace(/\s+/g, ' ').trim()
    const at = info.today.tasks.findIndex(t => t.title === said)
    if (at >= 0) taskIndex = at
    showTasks()
    tell('Task added')
  } catch (error) {
    put(dictStatus, 'Not added. Add again?')
    tell(explain(error))
  } finally {
    sending = false
  }
}

// ---- Calendar -----------------------------------------------------------------

let calDay: 'today' | 'tomorrow' = 'today'
let calPage = 0

/** One day's events, or undefined when the calendar is not shared (or the phone app is an old one). */
function eventsOn(day: 'today' | 'tomorrow'): string[] | undefined {
  return info.full && info.calendar.allowed ? info.calendar[day] : undefined
}

function showCalendar(): void {
  const name = calDay === 'today' ? 'Today' : 'Tomorrow'
  const events = eventsOn(calDay)
  const pagesOf = Math.max(1, Math.ceil((events?.length ?? 0) / FIT.lines))
  if (calPage >= pagesOf) calPage = 0
  buttons('calendar', pagesOf > 1 ? [0, 1] : [1])
  put(calTitle, events && events.length > 0 ? `${name}  (${events.length})` : name)
  if (!info.calendar.allowed) put(calText, 'Open DailyHUD on the phone, go to Setup, and tap "Allow calendar".')
  else if (!events) put(calText, 'Update the DailyHUD phone app to see your calendar.')
  else if (events.length === 0) put(calText, calDay === 'today' ? 'Nothing left on your calendar today.' : 'Nothing on your calendar tomorrow.')
  else {
    put(calText, events.slice(calPage * FIT.lines, (calPage + 1) * FIT.lines).map(e => clip(e, homeWrap())).join('\n'))
  }
}

function moreEvents(): void {
  calPage++                                        // past the last page it starts over
  showCalendar()
}

function openCalendar(day: 'today' | 'tomorrow'): void {
  calDay = day
  calPage = 0
  showCalendar()
  nav.push('calendar')
  enter()
}

// ---- Phone calls ----------------------------------------------------------------

let skippedCall = ''      // a call already dismissed or handled, so its screen does not come back
let toldCall = ''

function callId(): string {
  return `${info.call.who}|${info.call.since}`
}

/** Shows a ringing call over whatever is up, and clears it when the ringing stops. */
function watchCall(): void {
  const here = route()
  if (!info.call.ringing) {
    if (here === 'call') {
      nav.pop()
      enter()
    }
    return
  }
  const id = callId()
  if (here === 'call') {
    put(callWho, info.call.who)
    return
  }
  if (id === skippedCall) return
  if (here === 'dictate' || here === 'confirm' || here === 'offer') {   // do not take over a reply in progress
    // No pop-up message here. This runs from the background check, where the glasses refuse
    // pop-ups, and that refusal used to stop the rest of the check from reaching the lens.
    toldCall = id
    return
  }
  if (onCard()) dropCard()                        // a text is still there under the bell; a notification comes back after the call
  put(callWho, info.call.who)
  nav.push('call')
  enter()
}

function leaveCall(): void {
  skippedCall = callId()
  if (route() === 'call') {
    nav.pop()
    enter()
  }
}

async function actOnCall(action: 'answer' | 'decline'): Promise<void> {
  try {
    await callAction(action)
    tell(action === 'answer' ? 'Answered on your phone' : 'Declined')
  } catch (error) {
    tell(explain(error))
  }
  leaveCall()
}

/** Back to the clock in the corner. Texts that are still waiting keep the bell lit. */
export function collapse(): void {
  hush()
  line = noLine()
  talking = false
  earUp = false
  clearCard()
  void cancelDictation()
  askRun++
  thinking = false
  asking = false
  tasking = false
  stopFollow()
  listenContext = ''
  followUp = false
  convo = undefined
  pending = ''
  target = undefined
  try {
    nav.reset('home')
  } catch {
    for (let i = 0; i < 8 && route() !== 'home'; i++) { try { nav.pop() } catch { break } }
  }
  enter()
  showHome()
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function tick(): void {
  const d = new Date()
  const h = d.getHours()
  const m = d.getMinutes()
  put(clock, `${h % 12 === 0 ? 12 : h % 12}:${m < 10 ? '0' : ''}${m} ${h < 12 ? 'AM' : 'PM'}  ·  ${DAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}`)
  paintCorner()
}

// The bell sits at the end of the top line, on the collapsed screen and the dashboard alike. It
// can be switched off on the phone screen like the other top-line items.
let bellShown = true
export const bellLabel = state('Bell: on')
function paintBell(): void {
  const show = bellShown && messages.length > 0
  put(bellOn, show ? 1 : 0)
  put(bellCount, show ? String(messages.length) : '')
  put(bellLabel, `Bell: ${bellShown ? 'on' : 'off'}`)
}
export async function loadBell(): Promise<void> {
  bellShown = (await storage.get('bellShown')) !== false
  paintBell()
}
export async function toggleBell(): Promise<void> {
  bellShown = !bellShown
  paintBell()
  await storage.set('bellShown', bellShown)
}

// A text that has just been answered from the glasses comes off the list at once, without waiting
// for the phone to catch up. A newer text from the same person still shows.
const answered = new Map<string, string>()
const stampOf = (m: Message): string => `${m.when}\n${m.text}`
function markAnswered(key: string): void {
  const m = messages.find(x => x.key === key)
  if (m) answered.set(key, stampOf(m))
  if (answered.size > 30) answered.delete(answered.keys().next().value as string)
  messages = messages.filter(x => x.key !== key)
}

let notice = ''                 // a setup or connection problem to show in the corner
let known: Set<string> | undefined   // texts already seen, so only new ones pop up

function showHome(): void {
  paintBell()
  put(cornerBattery, batteryText())
  paintCorner()
  // Under the clock: missed calls, else a problem to fix.
  const n = info.missed.length
  const missedLine = n > 0 ? `Missed call: ${clip(info.missed[n - 1], 30)}${n > 1 ? ` (+${n - 1})` : ''}` : ''
  // While there are directions, the next turn stays up here instead.
  paintNav()
  put(peek, going() ? '' : missedLine || notice)
}

// ---- The new-text card ---------------------------------------------------------------
//
// A new text takes the whole lens, under the time line: the sender's name, the words in an outlined
// bubble, and how to answer. The empty bubble flashes three times, then the words are written out at the reading
// speed set on the phone, like an answer. A press opens the mic to reply.
//
// A notification from another app looks the same, with Close as its only choice.
//
// It is a screen of its own, not part of the collapsed screen: that one is rebuilt every time the
// app shrinks back to it, and a moving text area there froze the app.

const CARD_VIEW = 126            // how tall the words' part of the bubble is
const CARD_MIN_MS = 12000        // a card stays at least this long
const CARD_AFTER_MS = 5000       // and this long after a long one has reached its end
const FLASH_MS = 300             // the outline changes this often...
const FLASHES = 6                // ...this many times: three flashes, ending lit
const CARD_HOLD_MS = 10000       // and this long after the crown was last turned
/** What is on the card: a text, or (with an alert id) a notification from another app. */
interface Shown { key: string; who: string; text: string; alert?: string }
let card: Shown | undefined      // what is on the card right now
let leaving = false              // it is only waiting to go away
let cardTimer: ReturnType<typeof setTimeout> | undefined
let flasher: ReturnType<typeof setInterval> | undefined
export const cardWho = state('')
/** The words, as far as they have been written. */
export const cardText = state('')
export const cardFrame = state(1)
export const cardScroller: ScrollController = scrollController()
export const alertScroller: ScrollController = scrollController()

/** True while a text or a notification has the lens. */
function onCard(): boolean {
  return route() === 'card' || route() === 'alert'
}

/** Stops everything the card has running. The screen itself is left as it is. */
function clearCard(): void {
  card = undefined
  leaving = false
  if (cardTimer) clearTimeout(cardTimer)
  cardTimer = undefined
  if (flasher) clearInterval(flasher)
  flasher = undefined
  cardPen.stop()
}

/** The card has been read: it goes away by itself in a while. */
function leaveIn(ms: number): void {
  if (cardTimer) clearTimeout(cardTimer)
  const m = card
  leaving = true
  cardTimer = setTimeout(() => { if (card === m && onCard()) { if (m?.alert) finishAlert(m.alert); dropCard() } }, ms)
}

/** The crown was turned: someone is choosing, so the card does not leave under their finger. */
function holdCard(): void {
  if (leaving) leaveIn(CARD_HOLD_MS)
}

/** Takes the card down: back to the collapsed screen. */
function dropCard(): void {
  clearCard()
  if (!onCard()) return
  nav.pop()
  enter()
  showHome()
}

/** The glasses' own Back gesture already left the card. */
export function cardLeft(): void {
  if (card?.alert) finishAlert(card.alert)
  clearCard()
  showHome()
}

/** For the phone screen: empty when all is well, else what went wrong putting news on the lens. */
export const drawStatus = state('')

/** For the phone screen: when the card last went up, so a card that never shows can be traced. */
export const cardStatus = state('New-text card: none shown yet.')

function showCard(m: Shown): void {
  clearCard()
  card = m
  const t = new Date()
  put(cardStatus, `New-text card: last put up at ${t.getHours() % 12 || 12}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')} for ${clip(m.who, 24)}.`)
  const text = m.text.replace(/\s+/g, ' ').trim()
  // A card already up is taken down first: text areas get their room when the screen is built, and
  // one that was empty then would never show the words put in it now.
  if (onCard()) nav.pop()
  put(cardWho, clip(m.who, 26))
  put(cardText, '…')                               // never empty: see above
  put(cardFrame, 1)
  nav.push(m.alert ? 'alert' : 'card')
  enter()
  const box = m.alert ? alertScroller : cardScroller
  nudge(() => box.scrollTo(0))

  const up = (): boolean => card === m && onCard()
  const began = Date.now()
  let flashes = 0
  flasher = setInterval(() => {
    flashes++
    if (up() && flashes < FLASHES) { put(cardFrame, flashes % 2 ? 0 : 1); return }
    if (flasher) clearInterval(flasher)
    flasher = undefined
    put(cardFrame, 1)
    if (!up()) return
    cardRead = () => { if (up()) leaveIn(Math.max(CARD_AFTER_MS, CARD_MIN_MS - (Date.now() - began))) }
    cardPen.write(text)
    orbTick()
  }, FLASH_MS)
  orbTick()
}

/** A press on the card: answer that text. */
function answerCard(): void {
  const m = card
  dropCard()
  const at = m ? messages.findIndex(x => x.key === m.key) : -1
  if (at < 0) { openDash(); return }
  index = at
  openDictation()
}

/** Ignore: off the glasses, still unread on the phone. */
async function ignoreCard(): Promise<void> {
  const m = card
  if (m) messages = messages.filter(x => x.key !== m.key)
  dropCard()
  if (!m) return
  try {
    await ignoreMessage(m.key)
    tell('Ignored. Still on your phone.')
  } catch (error) {
    tell(explain(error))
  }
  await refreshAfterChange()
}

/** A text that was not there a moment ago: put it on the card. */
function announce(): void {
  const stamp = (m: Message): string => `${m.key}\n${m.when}\n${m.text}`
  const now = new Set(messages.map(stamp))
  const fresh = known ? messages.filter(m => !known!.has(stamp(m))) : []
  known = now
  // The text on the card was dealt with on the phone: take the card down.
  if (card && !card.alert && !messages.some(m => m.key === card!.key)) dropCard()
  if (fresh.length === 0 || (route() !== 'home' && !onCard())) return
  showCard(fresh[0])
}

// ---- Notifications from other apps ------------------------------------------------------
//
// The phone app hands over what the picked apps just posted. They wait their turn: one at a time, only
// from the collapsed screen, and a text or a call always goes first (the notification comes back after).

const finished = new Set<string>()     // shown to the end or closed, in case the phone still lists one

function finishAlert(id: string): void {
  finished.add(id)
  void alertDone(id).catch(() => undefined)      // if this is missed, the phone drops it by itself in a while
}

/** Close: off the glasses, still on the phone. */
function closeAlert(): void {
  if (card?.alert) finishAlert(card.alert)
  dropCard()
}

function watchAlerts(): void {
  const alerts = info.alerts ?? []
  for (const id of finished) if (!alerts.some(a => a.id === id)) finished.delete(id)
  // Opened or swiped away on the phone: take it down here too.
  if (card?.alert && !alerts.some(a => a.id === card!.alert)) dropCard()
  if (route() !== 'home') return
  const next = alerts.find(a => !finished.has(a.id))
  if (next) showCard({ key: next.id, who: next.app, text: next.text, alert: next.id })
}

function back(): void {
  stopFollow()
  nav.pop()
  enter(route() === 'dash' ? dashAt : undefined)
  autoScroll(true)
}

// ---- Messages ---------------------------------------------------------------

let messages: Message[] = []
let info: Hub = {
  access: false, messages: [], full: true,
  call: { ringing: false, who: '', since: 0, canAnswer: false, canDecline: false },
  missed: [], battery: { phone: -1, glasses: -1 },
  today: { state: 'starting', problem: '', due: 0, tasks: [] },
  calendar: { allowed: false, today: [], tomorrow: [] },
  people: { allowed: false, canText: false, canCall: false, list: [] },
}
let index = 0
/** Who the words go to: someone who texted (key), or a quick contact for a new text (personId). */
interface Target { key: string; who: string; personId?: string }
let target: Target | undefined    // fixed when a reply or a new text is started
let pending = ''                  // the reply text waiting for "Send?"
let sending = false
let confirmShownAt = 0

// A long message is shown a page at a time. Three lines fit on the lens, and 90 characters
// is a size that fits three lines even with wide letters, so no words get cut off.
const PAGE_CHARS = 78
let pages: string[] = ['']
let page = 0
let pagedFor = ''

// ---- Auto-scroll ---------------------------------------------------------------
//
// A long text or answer moves by itself, like a teleprompter. The pace (seconds per line) and the
// style are set on the phone screen:
//   smooth: the whole text glides upward continuously, a couple of pixels at a time
//   glide:  it slides up one line, rests, slides up the next
//   lines:  it jumps up one line at a time
// With the pace set to off, long text is shown a page at a time and the More button turns the page.

const LINE_PX = 37                     // height of one line of body text
const TICK_MS = 125                    // smooth style: eight small moves a second
export const SCROLL_MAX = 18           // slider steps of 20 words a minute: 0 is off, 1 is 60, 18 is 400

// ---- Text size of messages ---
//
// One slider on the phone page sets it for everything that is read: pop-ups, texts, answers, tasks, events and the
// home screen. Titles and buttons keep theirs. The areas keep their size, so bigger letters mean fewer lines at once.

/** What fits: letters on a line (as the lens wraps it, and to be safe), a line's height, and how many lines show. */
interface Fit { wrap: number; safe: number; px: number; lines: number }
export const TEXT_MAX = 10             // slider steps of 2: 0 is 24, 10 is 44
export const TEXT_MIN = -3             // and -3 is 18, the smallest that can still be read on the lens
const TEXT_START = 0                   // 24
export const textSteps = state(TEXT_START)
export const textLabel = state('')
export const cardFont = state(24)

// Answers, in the box beside the character. What was said before them is a size smaller, and dim.
export const chatSmall = state(20)       // what was said before, in a conversation
export const CHAT = { view: 134, small: 27 }
const SMALL_WRAP = 28
/** What fits in the box beside the character. Everything in it has the same size. */
function boxFit(): Fit {
  const f = cardFont.get()
  const px = Math.round(1.32 * f)
  return { wrap: Math.floor(588 / f), safe: Math.floor(520 / f), px, lines: Math.max(1, Math.floor(CHAT.view / px)) }
}
let FIT = boxFit()
export const boxLines = state(FIT.lines)
export const homeLines = state(3)
/** Room under the last line of an answer, so that a new one is in sight at once. */
export const chatTail = state(FIT.px + 3)

function cardFit(): Fit {
  const f = cardFont.get()
  const px = Math.round(42 * f / 32)
  return { wrap: Math.floor(18 * 32 / f), safe: Math.floor(16 * 32 / f), px, lines: Math.max(1, Math.floor(126 / px)) }
}

// The lens font comes in one thickness only. "Soft" is the same letters with less light: they glow less, so they look finer.
const TONES = { bold: 0x44ff66, soft: 0x36c850 }
export const readTone = state(TONES.bold)
export const toneLabel = state('Text style: bold')

function setTone(soft: boolean): void {
  put(readTone, soft ? TONES.soft : TONES.bold)
  put(toneLabel, `Text style: ${soft ? 'soft' : 'bold'}`)
}

export function toggleTone(): void {
  const soft = readTone.get() === TONES.bold
  setTone(soft)
  void storage.set('textSoft', soft).catch(() => undefined)
}

/** The slider's own positions, which start at 0. */
export const textSlide = state(TEXT_START - TEXT_MIN)
export const TEXT_SLIDES = TEXT_MAX - TEXT_MIN
const SETTLE_MS = 400             // a slider that is still being dragged changes nothing on the lens
let sizing: ReturnType<typeof setTimeout> | undefined

/** Sets the size. `save` is false while the slider is still being dragged: then only the number moves along. */
export function setTextSize(value: number, save = true): void {
  const n = Number(value)
  put(textSteps, Math.max(TEXT_MIN, Math.min(TEXT_MAX, Math.round(Number.isFinite(n) ? n : TEXT_START))))
  put(textSlide, textSteps.get() - TEXT_MIN)
  put(textLabel, `Text size: ${24 + 2 * textSteps.get()}${textSteps.get() === TEXT_START ? ' (standard)' : ''}`)
  if (sizing) clearTimeout(sizing)
  sizing = undefined
  if (save) applyTextSize()
  else sizing = setTimeout(applyTextSize, SETTLE_MS)
}

function applyTextSize(): void {
  sizing = undefined
  const was = cardFont.get()
  put(cardFont, 24 + 2 * textSteps.get())
  put(chatSmall, Math.min(20, cardFont.get()))
  FIT = boxFit()
  put(boxLines, FIT.lines)
  put(homeLines, homeRows())
  put(chatTail, FIT.px + 3)
  if (was !== cardFont.get() && (route() === 'inbox' || route() === 'answer')) relayout()
  else pagedFor = ''
  if (route() === 'dash') showPreview()
  if (route() === 'calendar') showCalendar()
  void storage.set('textSteps', textSteps.get()).catch(() => undefined)
}

export function nudgeTextSize(step: 1 | -1): void {
  setTextSize(textSteps.get() + step)
}

export async function loadTextSize(): Promise<void> {
  setTone(await storage.get('textSoft') === true)
  const saved = await storage.get('textSteps')
  setTextSize(typeof saved === 'number' ? saved : TEXT_START)
}

export const scrollSteps = state(6)    // 160 words a minute to start with
export const scrollLabel = state('')
export type ScrollStyle = 'smooth' | 'glide' | 'lines'
let scrollStyle: ScrollStyle = 'smooth'
export const styleLabel = state('')
/** The moving text areas on the glasses: one for texts, one for answers. */
export const inboxScroller: ScrollController = scrollController()
export const answerScroller: ScrollController = scrollController()
/** And one for your own words, when you check a long message before sending it. */
export const dictScroller: ScrollController = scrollController()
let scrollTimer: ReturnType<typeof setTimeout> | undefined
let mover: ReturnType<typeof setInterval> | undefined
let scrolled = 0                       // how far the text on screen has moved up, in pixels
let scrollEnd = 0                      // and how far it has to go

function wordsAMinute(): number { return scrollSteps.get() > 0 ? 40 + 20 * scrollSteps.get() : 0 }
/** The pace for what always moves, even with auto-scroll off. */
function readingPace(): number { return wordsAMinute() || 160 }
/** One letter at that pace: a word counts as five letters and a space, so the size of the letters makes no difference. */
function letterMs(): number { return 60000 / (readingPace() * 6) / reading.hurry }
/** How long a line takes to read. Fewer words fit when the letters are bigger, so then it takes less. 0 is off. */
function scrollSec(fit: Fit = FIT): number {
  return wordsAMinute() > 0 ? lineSec(fit) : 0
}

/** True when the lens holds the whole text and it is moved, not swapped a screenful at a time. */
function flowing(): boolean {
  return scrollSec() > 0 && scrollStyle !== 'lines'
}

/** The same, but never off. */
function lineSec(fit: Fit = FIT): number { return (fit.wrap - 2) * 60 / (readingPace() * 6) }

function paintScroll(): void {
  put(scrollLabel, wordsAMinute() > 0 ? `Reading speed: ${wordsAMinute()} words a minute` : 'Auto-scroll: off (More turns the page)')
  put(styleLabel, scrollStyle === 'smooth' ? 'Scroll style: smooth (keeps moving)'
    : scrollStyle === 'glide' ? 'Scroll style: glide (slides a line, rests)'
    : 'Scroll style: lines (jumps a line at a time)')
}
paintScroll()

/** Sets the pace. `save` is false while the slider is still being dragged. */
export function setScroll(value: number, save = true): void {
  put(scrollSteps, Math.max(0, Math.min(SCROLL_MAX, Math.round(Number(value) || 0))))
  paintScroll()
  relayout()
  if (save) void storage.set('paceSteps', scrollSteps.get()).catch(() => undefined)
}

let sliding: ReturnType<typeof setTimeout> | undefined
/** While a slider is dragged, only its own number moves. The lens follows once it rests. */
export function whenRested(change: () => void): void {
  if (sliding) clearTimeout(sliding)
  sliding = setTimeout(() => { sliding = undefined; change() }, SETTLE_MS)
}

export function nudgeScroll(step: 1 | -1): void {
  setScroll(scrollSteps.get() + step)
}

export function setScrollStyle(style: ScrollStyle): void {
  scrollStyle = style
  paintScroll()
  relayout()
}

/** The phone-page button: steps through the three styles. */
export async function toggleScrollStyle(): Promise<void> {
  setScrollStyle(scrollStyle === 'smooth' ? 'glide' : scrollStyle === 'glide' ? 'lines' : 'smooth')
  await storage.set('scrollStyle', scrollStyle)
}

export async function loadScroll(): Promise<void> {
  const saved = await storage.get('paceSteps')
  // It used to be set in half seconds for a line of about four words: the same speed, in words.
  const old = await storage.get('scrollSteps')
  if (typeof saved === 'number') setScroll(saved, false)
  else if (typeof old === 'number') setScroll(old > 0 ? Math.max(1, (500 / old - 40) / 20) : 0)
  const style = await storage.get('scrollStyle')
  if (style === 'smooth' || style === 'glide' || style === 'lines') setScrollStyle(style)
}

/** A setting changed: lay out whatever long text is on screen again, from its start. */
function relayout(): void {
  pagedFor = ''
  const here = route()
  if (here === 'inbox') {
    showInbox()
    autoScroll(true)
  } else if (here === 'answer' && !thinking && ansFull) showAnswer(ansHead, ansFull)
}

// ---- The conversation box ----

interface Turn { q: string; a: string }
let turn: Turn = { q: '', a: '' }            // the question on screen and its answer
let past: Turn | undefined                   // the one before it, in the same conversation

/** Fills in everything above the answer, and how much room each part takes. */
function layChat(): void {
  const short = (text: string, lines: number): { text: string; h: number } => {
    const all = paginate(text, SMALL_WRAP)
    if (!text) return { text: '', h: 0 }
    const kept = all.length > lines ? `${all.slice(0, lines).join(' ').slice(0, -2)}…` : text
    return { text: kept, h: Math.min(lines, all.length) * CHAT.small }
  }
  const was = short(past?.q ?? '', 2)
  const said = short((past?.a ?? '').replace(ELSE, '').trim(), 3)
  const asked = short(turn.q, 2)
  put(chatWas, was.text); put(chatWasH, was.h)
  put(chatSaid, said.text); put(chatSaidH, said.h)
  put(chatAsked, asked.text); put(chatAskedH, asked.h)
}

/** What to show: the whole text (it is moved), three-line windows (they are swapped), or pages. */
function screens(text: string, fit: Fit): string[] {
  if (scrollSec() <= 0) return paginate(text, fit.safe * fit.lines)
  if (flowing()) return [text.replace(/\s+/g, ' ').trim()]
  const lines = paginate(text, fit.safe)
  const out: string[] = []
  for (let i = 0; i === 0 || i + fit.lines <= lines.length; i++) out.push(lines.slice(i, i + fit.lines).join('\n'))
  return out
}

function stopScroll(): void {
  if (scrollTimer) clearTimeout(scrollTimer)
  scrollTimer = undefined
  if (mover) clearInterval(mover)
  mover = undefined
}

/** A scroll command that is refused (the screen is not up yet, say) is simply skipped. */
function nudge(move: () => void): void {
  try { move() } catch { /* not attached right now */ }
}

/** Starts or continues the scrolling of whatever long text is on screen. */
function autoScroll(fresh = false): void {
  stopScroll()
  const sec = scrollSec()
  const here = route()
  if (here === 'answer' && !thinking && answerPen.busy()) answerPen.settle()     // back on an answer that was being written: all of it
  if (here !== 'inbox') return
  const fit = FIT
  const box = inboxScroller
  if (fresh || !flowing()) {
    scrolled = 0
    nudge(() => box.scrollTo(0))
  }
  if (sec <= 0) return

  if (flowing()) {
    scrollEnd = Math.max(0, paginate(pages[0] ?? '', fit.wrap).length - fit.lines) * fit.px
    if (scrolled >= scrollEnd) return
    const still = (): boolean => route() === here
    const finish = (): void => {
      stopScroll()
      nudge(() => box.scrollToEnd({ animated: true }))     // the line estimate may be a little short
    }
    // A fresh screen is full of unread lines, so it rests that long before moving.
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined
      if (!still()) return
      let ticks = 0
      if (scrollStyle === 'smooth') {
        const step = fit.px * TICK_MS / (sec * 1000)
        mover = setInterval(() => {
          if (!still()) { stopScroll(); return }
          scrolled += step
          nudge(() => box.scrollBy(step))
          if (++ticks % 8 === 0) awake()                  // reading is not idling
          if (scrolled >= scrollEnd) finish()
        }, TICK_MS)
      } else {
        mover = setInterval(() => {
          if (!still()) { stopScroll(); return }
          scrolled += fit.px
          nudge(() => box.scrollBy(fit.px, { animated: true }))
          awake()
          if (scrolled >= scrollEnd) finish()
        }, sec * 1000)
      }
    }, (fresh ? fit.lines : 0.5) * sec * 1000)
    return
  }

  if (page >= pages.length - 1) return
  scrollTimer = setTimeout(() => {
    scrollTimer = undefined
    if (route() !== 'inbox' || page >= pages.length - 1) return
    page++
    showInbox()
    awake()                            // reading is not idling: do not shrink to the corner mid-message
    autoScroll()
  }, (fresh ? fit.lines : 1) * sec * 1000)
}

/** The More button while text is flowing: jump two lines ahead. False when already at the end. */
function skipAhead(): boolean {
  if (!flowing() || scrolled >= scrollEnd) return false
  const box = inboxScroller
  // Two lines, or one when the letters are so big that two would skip past unread words.
  const fit = FIT
  const by = Math.min(2, fit.lines) * fit.px
  scrolled += by
  nudge(() => box.scrollBy(by, { animated: true }))
  return true
}

function paginate(text: string, size = PAGE_CHARS): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const out: string[] = []
  let line = ''
  for (let word of words) {
    while (word.length > size) {            // a long link: break it across pages
      const room = size - (line ? line.length + 1 : 0)
      if (room < 10) { out.push(line); line = ''; continue }
      line = line ? `${line} ${word.slice(0, room)}` : word.slice(0, room)
      word = word.slice(room)
      out.push(line)
      line = ''
    }
    if (!line) line = word
    else if (line.length + 1 + word.length <= size) line += ` ${word}`
    else { out.push(line); line = word }
  }
  if (line || out.length === 0) out.push(line)
  return out
}

function clearPaging(): void {
  pagedFor = ''
  pages = ['']
  page = 0
  put(nextLabel, 'Next')
}

function showInbox(): void {
  if (messages.length === 0) {
    clearPaging()
    buttons('inbox', [5, 4])
    put(inboxTitle, 'Texts')
    put(inboxText, 'No texts waiting.')
    return
  }
  if (index >= messages.length) index = 0
  const m = messages[index]
  const id = `${m.key}\n${m.text}`
  if (id !== pagedFor) {                          // a different or changed message: back to page 1
    pagedFor = id
    pages = screens(m.text, FIT)
    page = 0
    if (route() === 'inbox') autoScroll(true)
  }
  let title = m.who
  if (messages.length > 1) title += `  (${index + 1} of ${messages.length})`
  if (pages.length > 1 && scrollSec() <= 0) title += `  ·  page ${page + 1}/${pages.length}`
  put(inboxTitle, title)
  put(inboxText, pages[page])
  if (page < pages.length - 1) put(nextLabel, 'More')
  else if (messages.length > 1) put(nextLabel, 'Next')
  else put(nextLabel, pages.length > 1 ? 'Top' : 'Next')
  // Several, or a long one: then there is a next. One that glides by itself can still be moved along.
  const long = pages.length > 1 || (flowing() && paginate(m.text, FIT.wrap).length > FIT.lines)
  buttons('inbox', messages.length > 1 || long ? [0, 1, 2, 3, 5, 4] : [0, 1, 3, 5, 4])
}

let refreshing = false
let misses = 0              // checks in a row that failed

let checking: Promise<void> | undefined
export async function refresh(): Promise<void> {
  if (refreshing) return    // the last check is still out: do not stack another on top of it
  refreshing = true
  checking = refreshOnce()
  try { await checking } finally { refreshing = false; checking = undefined }
}

/** A check that is sure to be newer than now: it lets any check already out finish, then asks again. */
export async function refreshAfterChange(): Promise<void> {
  if (checking) { try { await checking } catch { /* that one failed; ask again anyway */ } }
  await refresh()
}

async function refreshOnce(): Promise<void> {
  const selectedKey = messages[index]?.key
  const wasNewest = index === 0
  try {
    const result = await hub()
    info = result
    if (misses >= 3) mark('phone app answers again')
    misses = 0
    setTrip(result.trip)
    messages = result.messages.filter(m => answered.get(m.key) !== stampOf(m))
    if (wasNewest) index = 0
    else {
      const again = messages.findIndex(m => m.key === selectedKey)
      index = again >= 0 ? again : 0
    }
    put(linkStatus, result.access ? 'Linked to the phone app.' : 'Linked, but the phone app needs notification access.')
    if (!result.access && messages.length === 0) {
      clearPaging()
      put(inboxTitle, 'Almost there')
      put(inboxText, 'Open DailyHUD on the phone and turn on notification access.')
      notice = 'Phone app needs notification access.'
    } else {
      showInbox()
      notice = ''
    }
    // Putting the news on the lens is kept apart from talking to the phone: a hiccup in one step
    // here must not be reported as a lost link, and must not stop the steps after it.
    const steps: Array<() => void> = [
      announce,
      watchCall,
      watchAlerts,
      () => {
        const here = route()
        if (here === 'dash') showDash()
        else if (here === 'tasks') showTasks()
        else if (here === 'calendar') showCalendar()
        else if (here === 'people') showPeople()
      },
    ]
    let trouble = ''
    for (const step of steps) {
      try { step() } catch (error) { oops('screen update', error); trouble = String((error as Error)?.message ?? error) }
    }
    put(drawStatus, trouble ? `Screen update problem: ${clip(trouble, 80)}` : '')
  } catch (error) {
    const why = explain(error)
    put(linkStatus, why)
    // One slow or dropped check is normal. Only call it a problem after three in a row.
    if (++misses < 3) return
    if (misses === 3) mark('phone app does not answer')
    messages = []
    info.nav = undefined
    clearPaging()
    put(inboxTitle, 'Not connected')
    put(inboxText, why)
    notice = clip(why, 80)
    if (route() === 'dash') put(dashText, notice)
  }
  showHome()
}

/** The third button: the next page of a long message, then the next message. */
function nextMessage(): void {
  if (messages.length === 0) return
  if (skipAhead()) return
  if (page < pages.length - 1) page++
  else if (messages.length > 1) index = (index + 1) % messages.length
  else if (pages.length > 1) page = 0
  else {
    tell('No other messages')
    return
  }
  showInbox()
  autoScroll(page === 0)
}

/** Ignore: off the glasses list, still unread on the phone. */
async function ignoreCurrent(): Promise<void> {
  const m = messages[index]
  if (!m) {
    tell('No message to ignore')
    return
  }
  try {
    await ignoreMessage(m.key)
    tell('Done. Still on your phone.')
    index = 0
    await refresh()
    if (route() === 'inbox') enter()
  } catch (error) {
    tell(explain(error))
  }
}

/** Fixes who the reply goes to. Returns false when there is no message on screen. */
function aim(): boolean {
  const m = messages[index]
  if (!m) {
    tell('No message to reply to')
    return false
  }
  target = m
  return true
}

function who(): string {
  return target?.who ?? '?'
}

/** The start of the dictation status line: who the words are for. */
function toWhom(): string {
  return asking ? 'Ask Claude' : `To ${who()}`
}

// ---- Quick replies: one at a time, Use / Next / Back --------------------------

let canned = 0

function showCanned(): void {
  replyTitle.set(`Quick reply to ${who()}  (${canned + 1} of ${CANNED.length})`)
  replyText.set(CANNED[canned])
}

function openQuick(): void {
  if (!aim()) return
  canned = 0
  showCanned()
  nav.push('reply')
  enter()
}

function nextCanned(): void {
  canned = (canned + 1) % CANNED.length
  showCanned()
}

function useCanned(): void {
  askToSend(CANNED[canned])
}

// ---- Send? ------------------------------------------------------------------

let onYes: (() => Promise<void>) | undefined

/** The "are you sure" screen. The first button does it; turn the crown to reach Cancel. */
function askConfirm(title: string, text: string, yes: string, action: () => Promise<void>): void {
  onYes = action
  confirmShownAt = Date.now()
  put(confirmTitle, title)
  put(confirmText, text)
  put(confirmYes, yes)
  nav.push('confirm')
  enter()
  reviewScroll(text, confirmScroller, () => route() === 'confirm' && confirmText.get() === text)
}

function askToSend(text: string): void {
  const to = target
  if (!to) return
  pending = text
  askConfirm(`Send to ${to.who}?`, text, 'Send', async () => {
    await sendReply(to.key, text)
    tell(`Sent to ${to.who}`)
    markAnswered(to.key)
    pending = ''
    target = undefined
    collapse()
    void refresh()
  })
}

async function confirmGo(): Promise<void> {
  if (sending || !onYes) return
  // The first button acts on one press, so ignore a press that lands as the screen appears.
  if (Date.now() - confirmShownAt < 700) return
  stopFollow()
  sending = true
  const title = confirmTitle.get()
  // Doing what was asked does not end a conversation. Making a call does.
  const goesOn = talking && route() === 'offer' && offerGoesOn
  told = ''
  const left = route() === 'offer' ? line : noLine()
  put(confirmTitle, 'Working…')
  try {
    await onYes()
    if (left.next.length) { happy(); await nextInLine(left, told || 'Done') }
    else if (goesOn && left.note) { happy(); talkOn(`${told || 'Done'}. ${left.note} Anything else?`) }
    else if (goesOn) { happy(); talkOn(`${told || 'Done'}. Anything else?`) }
    else if (told && !told.startsWith('Calling')) say(told)
  } catch (error) {
    put(confirmTitle, title)
    tell(explain(error))
    say(explain(error))
  } finally {
    sending = false
  }
}

// ---- Dictation --------------------------------------------------------------
//
// The glasses' speech service ends a session as soon as you pause, and has no setting for that.
// So this keeps listening across pauses: when a session ends, its words are kept and a new
// session starts right away. Listening stops after PAUSE_MS of real silence, or on a press. While it listens the lens
// shows only a slow moving bar and a word count, never the words: you read them once you are done.

// ---- Voice control ----------------------------------------------------------------
//
// voice.ts listens and decides what was meant. What it can do here is the same as the crown can.
let hands = false                 // voice control is on
export function setHands(on: boolean): void { hands = on; if (!on) talking = false }

// A conversation: with voice control on, Claude's answer stays up and the mic keeps listening, so the next
// thing said simply goes on from there. It ends with "that is all", or when nothing is said for a while.
let talking = false
// The listening screen while voice control's own ear does the listening: it comes up the moment the wake words
// are heard, the mic never closes in between, and the words appear as they are said.
let earUp = false
let earFinish: () => void = () => undefined
let earSince = 0
/** What to do when the first button is pressed on that screen. */
export function onEarFinish(then: () => void): void { earFinish = then }
let offerGoesOn = false
const TALK_TITLE = 'Claude  ·  say "that is all" to end'
const DEAF_TITLE = 'Claude  ·  mic off while answering'
/** What to call it: the mic is only said to be on when it is. */
function headline(): string { return ansHead !== TALK_TITLE ? ansHead : !hands ? 'Claude' : earLive && !deaf() ? TALK_TITLE : DEAF_TITLE }

/** Back to the conversation, with something short from this app instead of from Claude. */
function talkOn(text: string): void {
  if (route() !== 'answer') { if (route() !== 'home') collapse(); nav.push('answer') }
  talking = true
  enter()
  askedAt = Date.now()
  showAnswer(TALK_TITLE, text)
  say(text)
}
/** True while the mic is needed for dictating, or a dictation is being worked out. */
export function micBusy(): boolean { return listening || transcribing || rec !== undefined }
let screenAt = 0
/** When the screen that is up came up: words begun before that were not meant for it. */
export function screenSince(): number { return screenAt }
export function screen(): Route { return route() }

function fromDash(open: () => void): void { collapse(); openDash(); open() }

/** The end of what has been said so far, as much as fits beside the orb. */
/** About how many letters the box holds. */
function heldBy(): number { return Math.max(24, (FIT.wrap - 2) * FIT.lines) }
function lastWords(words: string): string { return words.length > heldBy() ? `…${words.slice(1 - heldBy())}` : words }

// Words on the lens while the mic is open share the Bluetooth link with the sound itself, and too much drawing
// used to cut the sound up. So they are drawn a couple of times a second at most, always the newest.
const LIVE_MS = 400
let liveAt = 0
let liveNext: (() => void) | undefined
let liveTimer: ReturnType<typeof setTimeout> | undefined
function liveLine(draw: () => void): void {
  liveNext = draw
  if (liveTimer) return
  liveTimer = setTimeout(() => {
    liveTimer = undefined
    liveAt = Date.now()
    liveNext?.()
    liveNext = undefined
  }, Math.max(0, LIVE_MS - (Date.now() - liveAt)))
}

/** Everything a spoken command can set off, besides the buttons on screen. */
export const spoken = {
  start(): void { ready = []; awake() },
  /** Voice control says whether its mic is open. The title and the first button go by that. */
  ear(open: boolean): void {
    const was = earLive
    earLive = open
    if (route() !== 'answer' || thinking || ansHead !== TALK_TITLE) return
    if (open !== was) { put(ansTitle, headline()); if (open) awake() }
  },
  listening(): boolean { return earUp && route() === 'dictate' },
  /** Brings up the listening screen, over whatever is there. */
  earOpen(): void {
    if (earUp || route() === 'dictate') return
    if (onCard()) dropCard()
    stopFollow()
    earSince = screenAt
    earUp = true
    asking = true
    tasking = false
    convo = undefined
    target = undefined
    put(useLabel, 'Done')
    put(dictStatus, 'Listening…')
    put(dictText, 'Go ahead.')
    nav.push('dictate')
    enter()
    orbTick()
    warm()
  },
  earWords(words: string): void { if (earUp) liveLine(() => { if (earUp) { put(dictText, lastWords(words) || 'Go ahead.'); awake() } }) },
  /** In a conversation the answer stays up: what is being said shows in the line above it. */
  talkWords(words: string): void {
    if (route() === 'answer') liveLine(() => { if (route() === 'answer' && !thinking) put(ansTitle, words ? `“${words.length > 40 ? `…${words.slice(-39)}` : words}”` : headline()) })
    else if (words && route() === 'offer') flash(clip(words, 46), 2500)
  },
  /** Takes it down again: back to what was under it, as if nothing had happened. */
  earClose(): void {
    if (!earUp) return
    earUp = false
    if (route() === 'dictate') { nav.pop(); enter(); screenAt = earSince; if (route() === 'home') showHome() }
    orbTick()
  },
  dash(): void { collapse(); openDash() },
  texts(): void { fromDash(openTexts) },
  today(): void { fromDash(() => openCalendar('today')) },
  tomorrow(): void { fromDash(() => openCalendar('tomorrow')) },
  tasks(): void { fromDash(openTasks) },
  people(): void { fromDash(openPeople) },
  close(): void {
    if (onCard()) { if (card?.alert) closeAlert(); else dropCard() } else if (route() === 'call') leaveCall(); else collapse()
  },
  endTrip(): void { if (tripName()) { collapse(); askEndTrip() } else tell('No directions are running') },
  /** In a conversation: whether what is said next is meant for Claude, and whether Claude just asked something. */
  talk(): { on: boolean; asked: boolean } {
    const here = route()
    return { on: talking && !thinking && !sending && (here === 'answer' || here === 'offer'), asked: here === 'answer' && asksBack(ansFull) }
  },
  /** The words on screen in a conversation, which are often read out to someone. */
  shown(): string { return route() === 'answer' ? ansFull : route() === 'offer' ? `${confirmTitle.get()} ${confirmText.get()}` : '' },
  /** Someone is speaking: do not shrink the screen under them. */
  stay(): void { if (route() !== 'home' && !onCard()) awake() },
  /** This yes is the last word: do it, then end the conversation. */
  lastThing(): void { offerGoesOn = false },
  /** "That is all." */
  done(): void { stopFollow(); collapse() },
  /** "Hey Claude" and nothing more: the listening screen. */
  listen(): void { if (route() !== 'answer') { collapse(); openDash() } openAsk() },
  /** "Hey Claude" and a question. */
  ask(question: string): void {
    if (talking && route() === 'offer') nav.pop()        // "make it seven instead": the offer goes, the conversation stays
    if (route() !== 'answer') collapse()
    stopFollow()
    convo = undefined
    tasking = false
    target = undefined
    askFresh = route() !== 'answer'
    answerUnder = route() === 'answer'
    asking = true
    nav.push('dictate')                            // submitAsk takes the listening screen down again
    void submitAsk(question)
  },
  /** The contact with this name (first name or whole), by its place in the list; -1 when none or several fit. */
  contact(name: string): number {
    const want = name.toLowerCase().trim()
    const list = info.people.list
    const whole = list.findIndex(p => p.name.toLowerCase() === want)
    if (whole >= 0) return whole
    const first = list.filter(p => p.name.toLowerCase().split(' ')[0] === want)
    return first.length === 1 ? list.indexOf(first[0]) : -1
  },
  call(i: number): void { fromDash(openPeople); personIndex = i; showPeople(); askCall() },
  text(i: number): void { fromDash(openPeople); personIndex = i; showPeople(); textTo() },
  /** "Reply on my way", with a text on screen: offered for a "send it". */
  reply(words: string): boolean {
    const m = onCard() ? messages.find(x => x.key === card?.key) : route() === 'inbox' ? messages[index] : undefined
    if (!m) return false
    if (onCard()) dropCard()
    offerDraft({ kind: 'reply', id: m.key, name: m.who, text: words.charAt(0).toUpperCase() + words.slice(1) })
    return true
  },
}

const HANDS_PAUSE_MS = 1700   // with voice control on, a shorter silence ends listening
/** How long a silence means "done". A text, or anything long, is made up while it is being said. */
function talkPause(spokeMs: number): number {
  if (!hands && !followUp) return PAUSE_MS
  return Math.max(!asking ? 3000 : HANDS_PAUSE_MS, spokeMs > 20000 ? 3500 : spokeMs > 7000 ? 2600 : 0)
}
const PAUSE_MS = 5000         // five quiet seconds after you have said something ends listening
const FIRST_WAIT_MS = 10000   // time allowed to start talking
const MAX_LISTEN_MS = 300000  // and it never listens longer than five minutes
const MAX_FAILS = 12          // tries in a row, about five seconds, before giving up on the mic

const segments = new Map<string, { revision: number; text: string }>()
let kept = ''                 // words from sessions that already ended
let sessionId: string | undefined
let starting = false
let listening = false
let rolling = false
let fails = 0
let run_ = 0                  // changes whenever listening is started or stopped
let silence: ReturnType<typeof setTimeout> | undefined

function heardNow(): string {
  return [...segments.values()].map(s => s.text).join(' ').trim()
}

function allText(): string {
  return `${kept} ${heardNow()}`.trim()
}

// While you talk, the lens is redrawn only once a second. Every redraw goes over the same
// Bluetooth link as the mic's audio, and a busy link is when audio gets dropped.
let redraw: ReturnType<typeof setTimeout> | undefined
let reviewAt = 0

/** Listening: the moving bar and a word count. Done listening: the words, to check before sending. */
let revTimer: ReturnType<typeof setTimeout> | undefined
let revMover: ReturnType<typeof setInterval> | undefined

function stopReviewScroll(): void {
  if (revTimer) clearTimeout(revTimer)
  revTimer = undefined
  if (revMover) clearInterval(revMover)
  revMover = undefined
}

const CHECK_REST_MS = 4000     // rest at the end before it is shown from the top again
const CHECK_TIMES = 3
export const confirmScroller: ScrollController = scrollController()
export const offerScroller: ScrollController = scrollController()

/**
 * Your own words, before they are sent: always whole, from the top. When they do not fit they glide up at the
 * reading speed, rest at the end, and start over, whatever the scroll setting for incoming texts is.
 */
function reviewScroll(text: string, box: ScrollController, up: () => boolean): void {
  stopReviewScroll()
  nudge(() => box.scrollTo(0))
  const lines = text.split('\n').reduce((n, part) => n + paginate(part, FIT.wrap).length, 0)
  const end = Math.max(0, lines - FIT.lines) * FIT.px
  if (end <= 0) return
  const sec = lineSec()                 // also with auto-scroll off: a message being checked always moves
  const step = FIT.px * TICK_MS / (sec * 1000)
  let times = 0
  const pass = (): void => {
    revTimer = undefined
    if (!up()) return
    let moved = 0
    let ticks = 0
    revMover = setInterval(() => {
      if (!up()) { stopReviewScroll(); return }
      moved += step
      nudge(() => box.scrollBy(step))
      if (++ticks % 8 === 0) awake()                    // reading is not idling
      if (moved < end) return
      stopReviewScroll()
      nudge(() => box.scrollToEnd({ animated: true }))  // the line estimate may be a little short
      if (++times >= CHECK_TIMES) return
      revTimer = setTimeout(() => {
        if (!up()) return
        nudge(() => box.scrollTo(0))
        rest()
      }, CHECK_REST_MS)
    }, TICK_MS)
  }
  // The first lines are up already, so it rests that long before moving.
  const rest = (): void => { revTimer = setTimeout(pass, FIT.lines * sec * 1000) }
  rest()
}

function showDictation(): void {
  if (redraw) clearTimeout(redraw)
  redraw = undefined
  stopReviewScroll()
  const text = allText()
  if (listening) {
    nudge(() => dictScroller.scrollTo(0))
    // Nothing moves while the mic is open: the lens is drawn once and then left alone, so the
    // Bluetooth link carries only your voice.
    if (listenContext) {
      // Answering Claude, or redoing a message: what you are answering stays up while you talk.
      put(dictStatus, cued ? `Speak now. ${hands || followUp ? 'A pause ends it.' : '5 quiet seconds ends it.'}` : 'Get ready…')
      put(dictText, listenContext.length > heldBy() ? lastWords(listenContext) : listenContext)
    } else put(dictText, cued ? (hands ? 'Speak now.\nStops when you pause.' : 'Speak now.\nStops after 5 quiet seconds, or press.') : 'Get ready…')
    return
  }
  const whole = text.replace(/\s+/g, ' ').trim() || '…'
  dictText.set(whole)
  reviewScroll(whole, dictScroller, () => route() === 'dictate' && !listening && !transcribing && dictText.get() === whole)
}

/** Listening is over: show the words with Send (or Ask) as the first button. */
function review(problem = ''): void {
  reviewAt = Date.now()
  put(useLabel, tasking ? 'Add' : asking ? 'Confirm' : 'Send')
  showDictation()
  if (!allText()) {
    dictStatus.set(problem || 'Nothing heard. Try Retry.')
    return
  }
  dictStatus.set(tasking ? 'Add this to your tasks?' : asking ? 'You said this. Is it right?' : `To ${who()}: send this?`)
}

/** The fuller of the service's final text and the words seen live: a blank or cut-short final loses nothing. */
function best(final: string | undefined): string {
  const live = heardNow()
  const done = (final ?? '').trim()
  return done.length >= live.length ? done : live
}

function keep(text: string): void {
  const t = text.trim()
  if (t) kept = `${kept} ${t}`.trim()
  segments.clear()
}

let listenStart = 0

/** Restarts the quiet-time count. Called when listening starts and every time words arrive. */
function armSilence(): void {
  if (silence) clearTimeout(silence)
  const left = MAX_LISTEN_MS - (Date.now() - listenStart)
  silence = setTimeout(() => { void quietEnd() }, Math.max(0, Math.min(allText() ? PAUSE_MS : FIRST_WAIT_MS, left)))
}

/** It went quiet: show the words. A question goes straight to Claude; a text still waits for Send. */
async function quietEnd(): Promise<void> {
  if (!listening) return
  // It went quiet: show the words with Confirm, Retry and Cancel. Nothing goes anywhere until Confirm.
  await endListening()
}

const over = new Set<string>()   // sessions already finished; late events from them are ignored

function retire(id: string | undefined): void {
  if (id) over.add(id)
}

function mine(id: string): boolean {
  if (over.has(id)) return false
  if (!sessionId && starting) sessionId = id     // events can arrive before start() returns
  return id === sessionId
}

// ---- Mic log -------------------------------------------------------------------
//
// A plain record of what the speech service sent during the last dictation, shown on the phone
// screen. It is how a dropped word gets traced: either the service never sent it, or this app lost it.

export const micLog = state('No dictation yet.')
let logLines: string[] = []
let logStart = 0

function note(line: string): void {
  if (!logStart) return
  logLines.push(`+${((Date.now() - logStart) / 1000).toFixed(1)}s ${line}`)
  if (logLines.length > 60) logLines = logLines.slice(-60)
}

function showLog(final: string): void {
  micLog.set([...logLines, `RESULT: "${final}"`].join('\n'))
}

let wired = false
function wire(): void {
  if (wired) return
  wired = true
  speechRecognition.onResult(result => {
    if (!listening || !mine(result.sessionId)) {
      note(`ignored ${result.sessionId.slice(-4)}/${result.segmentId} "${result.text}"`)
      return
    }
    note(`${result.sessionId.slice(-4)}/${result.segmentId} r${result.revision}${result.isFinal ? ' final' : ''} "${result.text}"`)
    const prev = segments.get(result.segmentId)
    if (prev && prev.revision > result.revision) return
    segments.set(result.segmentId, { revision: result.revision, text: result.text })
    fails = 0                                    // words are arriving: the mic is healthy
    armSilence()
  })
  speechRecognition.onState(session => {
    if (!listening || !mine(session.sessionId)) return
    note(`session ${session.sessionId.slice(-4)} ${session.state}`)
    if (session.state === 'completed') void rollOver()
  })
  speechRecognition.onError(error => {
    if (!listening || !mine(error.sessionId)) return
    note(`error ${String((error as { code?: unknown }).code ?? '')} ${String((error as { message?: unknown }).message ?? '')}`)
    void recover()
  })
}

async function beginSession(my: number): Promise<void> {
  starting = true
  const asked = Date.now()
  try {
    const session = await speechRecognition.start({ source: micMode === 'phone' ? 'phone' : 'glasses', language: 'en-US' })
    if (my !== run_) {                           // stopped while the mic was starting
      void speechRecognition.cancel(session.sessionId).catch(() => undefined)
      return
    }
    sessionId = session.sessionId
    put(dictStatus, `${toWhom()}: listening…`)
    note(`${micMode === 'phone' ? 'phone' : 'glasses'} mic open (${Date.now() - asked} ms to start)`)
    if (!cued) {
      cued = true
      showDictation()
    }
  } catch {
    if (my !== run_) return
    fails++
    note(`mic refused to start (try ${fails})`)
    if (fails < MAX_FAILS) {
      setTimeout(() => { if (my === run_) void beginSession(my) }, 400)
    } else {
      listening = false
      if (silence) clearTimeout(silence)
      keep(heardNow())
      review('Mic would not start. Try Retry.')
    }
  } finally {
    starting = false
  }
}

/** The speech service ended a session (a pause, or its time limit). Keep the words, keep listening. */
async function rollOver(): Promise<void> {
  const id = sessionId
  if (!id || rolling) return
  rolling = true
  const my = run_
  try {
    // Close out the old session, then open the next one. (Opening the next one while the old one
    // was still closing made the mic refuse to start, and listening stopped on its own.)
    const live = heardNow()
    const before = kept
    kept = `${before} ${live}`.trim()             // safe at once, in case listening is stopped meanwhile
    segments.clear()
    retire(id)
    sessionId = undefined
    let done = ''
    try {
      // A close that hangs must not leave the mic shut: stop waiting for it after a second.
      const final = await Promise.race([speechRecognition.finish(id), pause(1000).then(() => undefined)])
      done = (final?.text ?? '').trim()
    } catch { /* the live words stand */ }
    note(`closed: final "${done}" / live "${live}"`)
    if (my !== run_) return
    if (done.length > live.length) kept = `${before} ${done}`.trim()
    await beginSession(my)
  } finally {
    rolling = false
  }
}

/** The mic dropped out mid-session ("audio discontinuity"). Keep the words and reconnect. */
async function recover(): Promise<void> {
  const id = sessionId
  const my = run_
  keep(heardNow())
  sessionId = undefined
  retire(id)
  // Let the broken session finish closing (briefly) so the new one is not refused.
  if (id) await Promise.race([speechRecognition.cancel(id).catch(() => undefined), pause(400)])
  if (my !== run_) return
  fails++
  if (fails >= MAX_FAILS) {
    listening = false
    if (silence) clearTimeout(silence)
    review('Mic cut out. Try Retry.')
    return
  }
  put(dictStatus, `${toWhom()}: listening…`)
  await beginSession(my)
}

// The lens says "Get ready…" until the mic is really open, then "Speak now." After that nothing on
// the lens changes until listening is over. (Holding the mic back until the screen had settled was
// tried and did not stop the mic dropping out, so it opens at once again.)
export const timing = { settleMs: 0, flushMs: 0 }
let cued = false

// How your words are picked up.
//   record:  the glasses' raw mic stream is recorded, its tiny breaks are filled in, and the phone
//            transcribes the recording when you finish. This is the default.
//   glasses: the glasses' own speech service, live. It cancels at every tiny break in the audio.
//   phone:   the same speech service, listening through the phone's own microphone.
export type MicMode = 'record' | 'glasses' | 'phone'
let micMode: MicMode = 'record'
export const micLabel = state('')

function paintMic(): void {
  put(micLabel, micMode === 'record' ? 'Microphone: glasses, recorded then transcribed (new)'
    : micMode === 'glasses' ? 'Microphone: glasses, RayNeo live speech (old)'
    : 'Microphone: phone (keep the phone close)')
}
paintMic()

export function setMicMode(mode: MicMode): void {
  micMode = mode
  paintMic()
}

export async function loadMic(): Promise<void> {
  const saved = await storage.get('micMode')
  setMicMode(saved === 'glasses' || saved === 'phone' ? saved : 'record')
}

/** The phone-page button: steps through the three ways of listening. */
export async function toggleMic(): Promise<void> {
  setMicMode(micMode === 'record' ? 'glasses' : micMode === 'glasses' ? 'phone' : 'record')
  await storage.set('micMode', micMode)
}

// ---- Recorded listening ----------------------------------------------------------

const NO_VOICE_MS = 15000        // if no speech is ever picked out, stop anyway after this long
const FOLLOW_WAIT_MS = 8000      // a mic that opened by itself closes if nothing is said in this long
let rec: Recording | undefined
let recMode = false              // the dictation on screen is a recording, not live speech
let transcribing = false         // the recording is with the phone, being turned into words
let quietTimer: ReturnType<typeof setInterval> | undefined

function stopQuietWatch(): void {
  if (quietTimer) clearInterval(quietTimer)
  quietTimer = undefined
}

async function beginRecording(my: number): Promise<void> {
  try {
    const r = await startRecording(() => {
      if (my !== run_ || cued) return
      cued = true
      listenStart = Date.now()
      note('first sound arrived')
      showDictation()
    }, note, words => { if (my === run_ && listening && cued) liveLine(() => { if (my === run_ && listening) put(dictText, lastWords(words)) }) })
    if (my !== run_) {                           // stopped while the mic was starting
      void r.cancel()
      return
    }
    rec = r
    stopQuietWatch()
    // Checked four times a second, with nothing drawn: five quiet seconds after speech ends it.
    quietTimer = setInterval(() => {
      if (my !== run_ || !listening || !rec) { stopQuietWatch(); return }
      const now = Date.now()
      if (followUp && cued && !rec.voiced() && now - listenStart > FOLLOW_WAIT_MS) {
        // The mic opened by itself and nothing was said: close it and go back to the answer.
        void cancelDictation()
        followUp = false
        listenContext = ''
        if (tripName()) collapse(); else back()
        return
      }
      const done = now - listenStart > MAX_LISTEN_MS ||
        (rec.voiced() ? now - rec.lastVoiceAt() > talkPause(rec.lastVoiceAt() - listenStart) : now - listenStart > NO_VOICE_MS)
      if (done) void quietEnd()
    }, 250)
  } catch (error) {
    if (my !== run_) return
    listening = false
    recMode = false
    const why = String((error as Error)?.message ?? error)
    note(`could not record: ${why}`)
    showLog('')
    review('Mic would not start. Try Retry.')
    put(dictText, clip(why, PAGE_CHARS))
  }
}

/** Stops a recording and gets its words from the phone. */
async function endRecording(): Promise<void> {
  const r = rec
  rec = undefined
  recMode = false
  stopQuietWatch()
  const my = run_
  if (!r) {
    note('stopped before the mic opened')
    showLog('')
    review()
    return
  }
  transcribing = true
  put(useLabel, 'Wait')
  put(dictStatus, `${toWhom()}: working out your words…`)
  put(dictText, 'One moment…')
  let problem = ''
  let rough = false
  try {
    const got = await r.finish()
    kept = got.text.trim()
    rough = got.rough
  } catch (error) {
    problem = String((error as Error)?.message ?? error)
    kept = ''
  }
  transcribing = false
  if (my !== run_) return                        // closed or restarted meanwhile
  showLog(kept)
  listenContext = ''
  const flowingOn = followUp
  followUp = false
  if (convo && kept && !problem) {
    // A message redone by voice: show it and listen for "send" again.
    if (rough) kept = await neat(kept, 2000)
    if (my !== run_ || !convo) return
    const again: Draft = { ...convo, text: kept }
    convo = undefined
    kept = ''
    nav.pop()                                    // leave the listening screen
    offerDraft(again)
    return
  }
  convo = undefined
  review(problem ? 'Could not get your words. Try Retry.' : '')
  if (problem) put(dictText, clip(problem, PAGE_CHARS))
  // Hands free, a question goes straight to Claude: anything it leads to is still asked about first.
  else if ((hands || flowingOn) && asking && !tasking && kept && route() === 'dictate') {
    if (flowingOn && (ends(kept) || (!asksBack(ansFull) && /^(?:no|nope|nah|no thanks|no thank you|im good|i'm good)[.! ]*$/i.test(kept)))) collapse()
    else void submitAsk(kept)
  }
  else if (rough && !asking && kept) {
    // The words are up and can be sent as they are. Meanwhile Claude tidies them, and the neat ones take
    // their place when they come in time. A question to Claude does not need that.
    const raw = kept
    void neat(raw, 8000).then(better => {
      if (my !== run_ || kept !== raw || better === raw || sending || route() !== 'dictate') return
      kept = better
      showDictation()
    })
  }
}

/** Dictated words with capitals, digits and punctuation, or as they were when that takes too long. A few words stay as they are. */
async function neat(text: string, waitMs: number): Promise<string> {
  if (text.split(/\s+/).length < 4) return text
  try { return (await Promise.race([tidy(text), pause(waitMs).then(() => text)])).trim() || text } catch { return text }
}

async function startDictation(): Promise<void> {
  mark('dictation starts')
  earUp = false
  hush()
  wire()
  const old = sessionId
  run_++
  retire(old)
  if (old) void speechRecognition.cancel(old).catch(() => undefined)
  sessionId = undefined
  segments.clear()
  kept = ''
  fails = 0
  listening = true
  logLines = []
  logStart = Date.now()
  cued = false
  put(useLabel, 'Done')
  put(dictStatus, `${toWhom()}: listening…`)
  showDictation()
  listenStart = Date.now()
  if (rec) void rec.cancel()
  rec = undefined
  transcribing = false
  stopQuietWatch()
  recMode = micMode === 'record'
  if (recMode) {
    note('recording the glasses mic')
    return beginRecording(run_)
  }
  armSilence()
  const my = run_
  if (timing.settleMs > 0) await pause(timing.settleMs)
  if (my !== run_) return
  if (timing.flushMs > 0) await pause(timing.flushMs)
  if (my !== run_) return
  listenStart = Date.now()                       // the quiet count starts when the mic really opens
  armSilence()
  return beginSession(my)
}

/** Stops listening and keeps everything heard so far. */
async function endListening(): Promise<void> {
  if (!listening) return
  listening = false
  run_++
  if (silence) clearTimeout(silence)
  if (recMode) {
    await endRecording()
    return
  }
  const id = sessionId
  sessionId = undefined
  retire(id)
  if (id) {
    const live = heardNow()
    try {
      // Closing a session that heard nothing can hang for many seconds. Do not wait on it:
      // the words already received stand, and the session is dropped.
      const final = await Promise.race([speechRecognition.finish(id), pause(live ? 1500 : 400).then(() => undefined)])
      if (!final) void speechRecognition.cancel(id).catch(() => undefined)
      note(final ? `stopped: final "${final.text ?? ''}" / live "${live}"` : `stopped: close timed out / live "${live}"`)
      keep(best(final?.text))
    } catch {
      note(`stopped: no final / live "${live}"`)
      keep(heardNow())
    }
  } else {
    note('stopped while the mic was between sessions')
    keep(heardNow())
  }
  showLog(kept)
  review()
}

/** Stops listening and throws away what was heard. */
export async function cancelDictation(): Promise<void> {
  listening = false
  run_++
  if (silence) clearTimeout(silence)
  stopQuietWatch()
  if (rec) void rec.cancel()
  rec = undefined
  recMode = false
  transcribing = false
  const id = sessionId
  sessionId = undefined
  retire(id)
  segments.clear()
  kept = ''
  if (redraw) clearTimeout(redraw)
  redraw = undefined
  if (id) {
    try { await speechRecognition.cancel(id) } catch { /* already over */ }
  }
}

/** The main action: straight to dictation for the message on screen. */
function openDictation(): void {
  if (!aim()) return
  tasking = false
  asking = false
  listenContext = ''
  followUp = false
  convo = undefined
  nav.push('dictate')
  enter()
  void startDictation()
}

/** The first button while dictating. Listening: Done, which shows the words. After that: Send (or Ask). */
async function useDictation(): Promise<void> {
  if (earUp) { earFinish(); return }
  if (listening) {
    await endListening()
    return
  }
  if (transcribing) {
    tell('Still working out your words…')
    return
  }
  if (!kept) {
    tell('Nothing heard. Try Retry.')
    return
  }
  // The same button was just pressed to stop listening: ignore a press that lands as the words appear.
  if (Date.now() - reviewAt < 700) return
  if (tasking) void addDictatedTask(kept)
  else if (asking) void submitAsk(kept)
  else void sendDictated(kept)
}

/** Sends the dictated reply. Reading it on the screen before pressing Send is the "are you sure". */
async function sendDictated(text: string): Promise<void> {
  const to = target
  if (!to || sending) return
  sending = true
  dictStatus.set(`Sending to ${to.who}…`)
  try {
    if (to.personId) await textPerson(to.personId, text)
    else await sendReply(to.key, text)
    tell(`Sent to ${to.who}`)
    if (!to.personId) markAnswered(to.key)
    pending = ''
    target = undefined
    collapse()
    void refresh()
  } catch (error) {
    dictStatus.set(`To ${to.who}: not sent. Send again?`)
    tell(explain(error))
  } finally {
    sending = false
  }
}

// ---- Ask: a spoken question for Claude ------------------------------------------
//
// Ask opens the mic right away. The question goes to the phone app, which asks Claude through
// Anthropic with the user's own key; this checks back once a second for the answer. A long answer is
// shown a page at a time. "Ask more" is a follow-up in the same conversation.

let asking = false          // the dictation on screen is a question, not a reply to a text
let askFresh = true         // the next question starts a new conversation with Claude
let arriving = false        // the answer is coming in, a few words at a time
let thinking = false        // a question is out and the answer is not back yet
let askRun = 0              // changes whenever a question is started or dropped
let answerUnder = false     // the dictation screen was opened from an answer
const ASK_WAIT_MS = 60000

// A built-in paragraph, for trying out scroll styles and speeds without asking a question.
const SCROLL_TEST = 'This is a scrolling test, so the words do not matter much. Read along at your normal pace and notice ' +
  'whether the text keeps up with you, runs ahead, or leaves you waiting. If it runs ahead, slide the speed toward slower ' +
  'on the phone. If you are waiting on it, slide it toward faster. Try each scroll style too: smooth keeps moving the ' +
  'whole time, glide slides up one line and then rests, and lines jumps a line at a time. The last sentence is coming up ' +
  'now. When you can read this line comfortably, the speed is set about right for you. That is the end of the test.'

/** The phone-page button: puts the test paragraph up on the glasses. */
export function scrollTest(): void {
  collapse()
  openDash()
  openScrollTest()
}

function openScrollTest(): void {
  thinking = false
  askRun++
  nav.push('answer')
  enter()
  showAnswer('Scroll test', SCROLL_TEST)
}

function openAsk(): void {
  warm()
  stopFollow()
  hush()
  listenContext = ''
  followUp = false
  convo = undefined
  tasking = false
  askFresh = route() !== 'answer'              // from the dashboard: a new conversation, nothing carried over
  answerUnder = route() === 'answer'
  askRun++                  // a question still out is dropped
  thinking = false
  asking = true
  target = undefined
  nav.push('dictate')
  enter()
  void startDictation()
}

let ansHead = 'Claude'
let ansFull = ''

/** Puts up an answer: written out a word at a time, or all at once when it has been read before. */
function showAnswer(title: string, text: string, how: 'write' | 'on' | 'whole' = 'write'): void {
  ansHead = title
  ansFull = text
  readDue = 0
  put(ansTitle, headline())
  if (how !== 'on') layChat()
  if (thinking || how === 'whole') {
    answerPen.stop()
    put(ansText, text)
    nudge(() => answerScroller.scrollToEnd({ animated: thinking }))
  } else write(text, how === 'on')
}

// ---- Writing it out ------------------------------------------------------------------
//
// Claude's words appear one at a time, at the speed set for scrolling, from the moment they start coming in. The
// box fills from the top; once the writing is on its last line everything moves up under it, smoothly, and what
// was said before goes out of sight at the top. A moment after the last word it is the user's turn.

const DRAW_MS = 200               // each drawing goes over Bluetooth: faster than this, words go up two or three at a time
let askedAt = 0                   // when the answer screen was put up

interface Desk {
  text: State<string>
  box(): ScrollController
  fit(): Fit
  view: number                    // how tall the box is
  above(): number                 // what is in it over the writing
  up(): boolean                   // it is on screen
  more(): boolean                 // more is coming: the last word may still be half a word
  done(): void                    // the last word is up
}
interface Pen { write(text: string, on?: boolean): void; stop(): void; settle(): void; busy(): boolean }

function penFor(d: Desk): Pen {
  let words: string[] = []
  let at = 0                      // how many of them are up
  let busy = false
  let next: ReturnType<typeof setTimeout> | undefined
  let lift: ReturnType<typeof setInterval> | undefined
  let rise = 0                    // how far the page has been moved up, in pixels

  const stop = (): void => {
    if (next) clearTimeout(next)
    next = undefined
    if (lift) clearInterval(lift)
    lift = undefined
    busy = false
  }
  /** All of it is up. */
  const settle = (): void => {
    stop()
    at = words.length
    if (words.length) put(d.text, words.join(' '))
    nudge(() => d.box().scrollToEnd({ animated: true }))
  }
  /** Keeps the line being written in sight. */
  const follow = (): void => {
    const fit = d.fit()
    const lines = paginate(d.text.get(), fit.wrap).length
    const over = d.above() + lines * fit.px + chatTail.get() - d.view
    // A little more than reckoned, in case the lens breaks the lines sooner. It stops at the end of the text by itself.
    const want = over > 0 ? over + lines * 2 : 0
    if (want <= rise) return
    if (rise === 0 && at < 6 || scrollStyle !== 'smooth') {      // what came before makes room right away
      rise = want
      nudge(() => d.box().scrollToEnd({ animated: scrollStyle !== 'lines' }))
      return
    }
    if (lift) clearInterval(lift)
    lift = setInterval(() => {
      if (!d.up() || rise >= want) { if (lift) clearInterval(lift); lift = undefined; return }
      // A touch faster than the writing, so it is never left behind.
      const step = fit.px * TICK_MS / (lineSec(fit) * 1000 / reading.hurry) * (want - rise > 1.5 * fit.px ? 2 : 1.15)
      rise += step
      nudge(() => d.box().scrollBy(step))
    }, TICK_MS)
  }
  const dip = (): void => {
    next = undefined
    if (!d.up()) { stop(); return }
    if (at >= words.length) {
      if (d.more()) return                       // write() goes on when there is more
      settle()
      d.done()
      return
    }
    const each = letterMs()
    let ms = 0
    do ms += (words[at++].length + 1) * each
    while (at < words.length && ms < DRAW_MS)
    put(d.text, words.slice(0, at).join(' '))
    follow()
    awake()                                      // reading is not idling
    next = setTimeout(dip, ms)
  }
  return {
    stop, settle, busy: () => busy,
    /** Writes this, or goes on with more of what is being written. */
    write(text, on = false) {
      const all = text.split(/\s+/).filter(w => w)
      if (!on) { stop(); at = 0; rise = 0 }
      words = d.more() ? all.slice(0, -1) : all
      at = Math.min(at, words.length)
      busy = true
      if (!next) dip()
    },
  }
}

const answerPen = penFor({
  text: ansText, box: () => answerScroller, fit: () => FIT, view: CHAT.view, above: () => chatWasH.get() + chatSaidH.get() + chatAskedH.get(),
  up: () => route() === 'answer', more: () => arriving, done: () => wrote(),
})
let cardRead: () => void = () => undefined
const cardPen = penFor({
  text: cardText, box: () => card?.alert ? alertScroller : cardScroller, fit: cardFit, view: CARD_VIEW, above: () => 0,
  up: () => card !== undefined && onCard(), more: () => false, done: () => cardRead(),
})
function write(text: string, on = false): void { answerPen.write(text, on) }

const ELSE = /\b(?:any|some)thing else\b[^.?!]*\?\s*$/i
/** Whether Claude needs an answer, apart from "Anything else?". */
export function asksBack(text: string): boolean { return text.replace(ELSE, '').includes('?') }
/** Every reply hands the turn back: with its own question, or with this one. */
function handBack(text: string): string { return /\?["')\s]*$/.test(text) ? text : `${text.trim()} Anything else?` }

/** The last words of an answer, which stay in sight on the listening screen. */
function lastPart(text: string): string {
  const parts = text.match(/[^.?!]+[.?!]+["')]*\s*|[^.?!]+$/g) ?? [text]
  let out = ''
  while (parts.length && (out + parts[parts.length - 1]).length <= 88) out = parts.pop()! + out
  return out.trim() || `…${text.slice(-80)}`
}

/** The last word is up: a moment later it is the user's turn. */
function wrote(): void {
  readDue = Date.now() + reading.gapMs
  orbTick()
  // With voice control on, its own mic opens by then. Otherwise this opens one.
  if (hands || ansHead !== TALK_TITLE || micMode !== 'record') return
  const my = askRun
  stopFollow()
  const open = (): void => {
    followTimer = undefined
    if (my !== askRun || route() !== 'answer' || thinking || hands) return
    if (aloudAt(Date.now())) { followTimer = setTimeout(open, 200); return }      // let it be read out first
    openFollowUp(lastPart(ansFull))
  }
  followTimer = setTimeout(open, reading.gapMs)
}

let ends: (text: string) => boolean = () => false
/** voice.ts knows the ways people end a conversation. */
export function onEnds(test: (text: string) => boolean): void { ends = test }

function pause(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** For the crash log: where things stand, in the app's own words. */
export function standing(): string {
  return `screen ${route()}, ${listening ? 'dictating, ' : ''}${thinking ? 'waiting for Claude, ' : ''}${aloud && !aloudEnd ? 'reading aloud, ' : ''}directions ${tripName() ? 'on' : 'off'}, phone app ${misses >= 3 ? 'not answering' : 'linked'}, crown ${crown.turns} turns and ${crown.presses} presses${crown.at ? `, last turn ${Math.round((Date.now() - crown.at) / 1000)} s ago` : ''}`
}

async function submitAsk(question: string): Promise<void> {
  mark('question sent')
  hush()
  line = noLine()
  const before = answerUnder && talking && !thinking ? ansFull : ''
  const was: [Turn, Turn | undefined] = [turn, past]
  // In the same conversation, the last question and answer move up and stay in sight.
  past = !askFresh && turn.q && !thinking ? turn : undefined
  turn = { q: question, a: '' }
  const my = ++askRun
  thinking = true
  talking = true
  void cancelDictation()
  nav.pop()                                   // leave the dictation screen
  if (!answerUnder) nav.push('answer')
  enter()
  arriving = false
  askedAt = Date.now()
  showAnswer('Claude is thinking…', '…')
  let title = 'Ask problem'
  let text = ''
  let drafted: Draft | undefined
  try {
    await askStart(question, askFresh, await roughPlace())
    askFresh = false
    const began = Date.now()
    let seen = 0
    for (;;) {
      if (Date.now() - began > ASK_WAIT_MS) {
        text = 'No answer came back in time. Try again.'
        break
      }
      let now: { state: string; answer: string; draft?: Draft }
      try { now = await askWait(seen) } catch { await pause(250); if (my !== askRun) return; continue }   // one missed check is not a failure
      if (my !== askRun) return                // closed, or a newer question
      if (now.state !== 'done' && now.state !== 'error' && now.state !== 'idle') {
        if (now.answer.length > seen) {
          // The writing starts with the first words, while the rest is still being thought up.
          const first = !arriving
          arriving = true
          ansHead = TALK_TITLE
          ansFull = now.answer
          if (first) { put(ansTitle, headline()); orbTick(); mark('first words') }
          write(now.answer, !first)
          seen = now.answer.length
          await pause(150)
          if (my !== askRun) return
        } else await pause(50)
        continue
      }
      if (now.state === 'done') {
        title = 'Claude'
        text = now.answer || 'No answer came back.'
        drafted = now.draft && lineUp(now.draft)
        break
      }
      if (now.state === 'error') { text = now.answer || 'Something went wrong.'; break }
      if (now.state === 'idle') { text = 'The phone app lost the question. Try again.'; break }
    }
  } catch (error) {
    if (my !== askRun) return
    text = explain(error)
  }
  let went: boolean | undefined
  if (drafted?.kind === 'go') {
    went = true                               // what was written so far made way for this
    showAnswer('Looking it up…', drafted.name)
    try {
      const got = await places(drafted.name)
      if (my !== askRun) return
      choices = got.found
      choice = 0
      inMiles = got.miles
      if (choices.length === 0) { text = `I could not find ${drafted.name}. Try the street address.`; drafted = undefined }
      else if (choices.length === 1 && !tripName() && !line.next.length) {
        // Only one place it can be: off you go. The address is named, so a wrong one is noticed.
        const to = choices[0]
        await navStart(to)
        if (my !== askRun) return
        void refreshAfterChange()
        text = `Routing you to ${clip(to.name, 40)}${to.address && to.address !== to.name ? `, ${clip(to.address, 60)}` : ''}.`
        drafted = undefined
      }
    } catch (error) {
      if (my !== askRun) return
      text = explain(error)
      drafted = undefined
    }
  }
  const begun = arriving && title === 'Claude'
  thinking = false
  arriving = false
  mark(title === 'Claude' ? 'answer came' : 'no answer came')
  if (title === 'Claude' && text === '[not for me]') {
    // Claude could tell it was said to someone else: back to what was on screen, without a word.
    screenAt = Date.now()
    ;[turn, past] = was
    showAnswer(TALK_TITLE, before || 'Go ahead.', 'whole')      // it has been read already
    awake()
    return
  }
  if (title === 'Claude' && !drafted) { lastAnswer = text.replace(/\s+/g, ' ').trim(); lastAnswerAt = Date.now() }
  screenAt = Date.now()                       // words begun before the answer was up are not a reply to it
  if (title === 'Claude' && !drafted) text = handBack(text)
  turn.a = text
  showAnswer(title === 'Claude' ? TALK_TITLE : title, text, drafted ? 'whole' : begun && went === undefined ? 'on' : 'write')
  awake()
  // "Text my wife..." comes back as a draft: put it up with Send and Cancel. Cancel returns here.
  if (drafted && route() === 'answer') {
    offerDraft(drafted)
    if (route() === 'offer') say(`${confirmTitle.get()} ${confirmText.get().replace(/\n/g, ', ')}`)
  } else if (route() === 'answer' && title === 'Claude' && line.next.length) await nextInLine(line, text.replace(ELSE, '').replace(/[. ]+$/, ''))
  else if (route() === 'answer') say(text)
}

