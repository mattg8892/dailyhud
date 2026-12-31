import assert from 'node:assert/strict'
import { scrolls, store, toasts, mic } from './rapp-mock'
import { phone, server, changed, KEY } from './phone'
import * as model from '../src/model'
import { setKey, waitChange } from '../src/link'

const m = model as typeof model & { nav: { depth(): number } }
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const at = () => m.nav.current().name
const last = () => toasts[toasts.length - 1]
async function until(what: string, ok: () => boolean, ms = 12000) { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`never happened: ${what} (on ${at()}, "${m.dictStatus.get()}", toast "${last()}")`); await wait(50) } }
/** Turns the crown to button i from the first one, then presses. */
function go(i: number, from = 0) { for (let n = from; n < i; n++) m.moveHighlight(1); m.press() }
async function speak(words: string) { phone.heard = words; await until('mic open', () => mic.open > 0); await until('words shown', () => ['Send', 'Add', 'Confirm'].includes(m.useLabel.get()) || at() === 'offer'); await wait(750) }
const tests: Array<[string, () => Promise<void>]> = [
  ['no link key yet, then linked', async () => {
    for (let i = 0; i < 3; i++) await m.refresh()
    assert.match(m.linkStatus.get(), /not linked yet/)
    await setKey(KEY); await m.refresh()
    assert.equal(m.linkStatus.get(), 'Linked to the phone app.')
  }],
  ['dashboard: today, tomorrow and tasks', async () => {
    phone.tasks = [{ id: 'u', title: 'Gate code 4411', label: 'urgent', today: true, urgent: true }, { id: 'a', title: 'Pay rent', label: 'due today', today: true }, { id: 'b', title: 'Milk', label: '', today: false }]
    await m.refresh(); m.press()
    assert.equal(at(), 'dash'); assert.equal(m.tileToday.get(), '3:00'); assert.equal(m.tileTomorrow.get(), '10:30'); assert.equal(m.tileTasks.get(), '3')
    assert.equal(m.dashText.get(), 'Urgent: Gate code 4411\nToday: 3:00 PM  Dentist')
    m.run('dash', 1); assert.equal(at(), 'calendar'); assert.equal(m.calTitle.get(), 'Today  (1)'); m.press(); assert.equal(at(), 'dash')
    m.run('dash', 2); assert.equal(m.calTitle.get(), 'Tomorrow  (2)'); assert.match(m.calText.get(), /Trash day\n10:30 AM\s+Brunch/); m.press()
    phone.today = []; phone.tomorrow = ['1', '2', '3', '4', '5'].map(n => `${n}:00 PM  Event ${n}`); await m.refresh(); assert.equal(m.tileToday.get(), '–'); assert.match(m.dashText.get(), /Tomorrow: 1:00 PM/)
    m.run('dash', 1); assert.equal(m.calText.get(), 'Nothing left on your calendar today.'); m.press(); m.run('dash', 2); assert.match(m.calText.get(), /Event 3\nand 2 more$/); phone.today = ['3:00 PM  Dentist']
  }],
  ['an urgent task stays up when a text takes the first line', async () => {
    m.collapse(); m.press(); phone.messages = [{ key: 'z', who: 'Ann', app: 'Messages', text: 'hi', when: 1, gone: false }]; await m.refresh(); assert.equal(m.dashText.get(), 'Text from Ann\nUrgent: Gate code 4411'); phone.messages = []; await m.refresh()
  }],
  ['complete a task from the glasses', async () => {
    phone.tasks.shift(); await m.refresh(); m.collapse(); m.press(); m.run('dash', 5); assert.equal(at(), 'tasks'); assert.equal(m.taskText.get(), 'Pay rent')
    go(2); assert.equal(at(), 'confirm'); assert.equal(m.confirmYes.get(), 'Complete'); m.press(); assert.equal(phone.tasks.length, 2, 'a press as the screen appears must not count')
    await wait(750); m.press(); await until('done', () => at() === 'tasks'); assert.deepEqual(phone.tasks.map(t => t.id), ['b']); assert.equal(m.taskText.get(), 'Milk')
  }],
  ['say a new task, with a failed try first', async () => {
    m.collapse(); m.press(); m.run('dash', 5); go(1); assert.equal(at(), 'dictate')
    await speak('Locker 12'); assert.equal(m.useLabel.get(), 'Add')
    phone.addFail = 'The list is full.'; m.press(); await until('refusal', () => /Not added/.test(m.dictStatus.get())); assert.equal(m.dictText.get(), 'Locker 12'); await wait(50)
    phone.addFail = ''; m.press(); await until('added', () => last() === 'Task added'); assert.equal(at(), 'tasks'); assert.equal(m.taskText.get(), 'Locker 12')
  }],
  ['a new text pops up, a press answers it', async () => {
    m.collapse(); await m.refresh()
    phone.messages = [{ key: 'k1', who: 'Ann', app: 'Messages', text: 'Are you coming?', when: 5, gone: false }]; await m.refresh()
    assert.equal(at(), 'card'); assert.equal(m.cardWho.get(), 'Ann'); assert.equal(m.cardShort.get(), 'Are you coming?'); assert.equal(m.bellCount.get(), '1')
    m.press(); assert.equal(at(), 'dictate'); await speak('Yes, on my way'); m.press()
    await until('sent', () => at() === 'home'); const r = phone.log.filter(q => q.op === 'reply'); assert.equal(r.length, 1); assert.equal(r[0].text, 'Yes, on my way'); assert.equal(m.bellCount.get(), '')
  }],
  ['a short text flashes, stays 12 seconds, then leaves', async () => {
    phone.messages = [{ key: 'k2', who: 'Ann', app: 'Messages', text: 'Call me', when: 6, gone: false }]; await m.refresh(); const t = Date.now()
    await until('outline off', () => m.cardFrame.get() === 0, 600); await wait(3200); assert.equal(m.cardFrame.get(), 1); assert.equal(at(), 'card')
    await m.refresh(); await until('gone', () => at() === 'home', 14000); assert.ok(Date.now() - t > 11500); await m.refresh(); assert.equal(at(), 'home', 'must not pop up twice')
  }],
  ['turn the crown to Ignore, then press: off the glasses, not replied to', async () => {
    phone.log.length = 0; phone.messages = [{ key: 'k9', who: 'Ann', app: 'Messages', text: 'Call me', when: 20, gone: false }]; await m.refresh(); assert.equal(at(), 'card')
    assert.equal(m.rings.card[0].get(), m.GREEN); m.moveHighlight(1); assert.equal(m.rings.card[1].get(), m.GREEN); assert.equal(m.rings.card[0].get(), m.BLACK)
    m.press(); assert.equal(at(), 'home'); await until('ignored', () => /^Ignored/.test(last())); assert.deepEqual(phone.log.map(q => q.op), ['ignore']); await m.refresh(); assert.equal(at(), 'home'); assert.equal(m.bellCount.get(), '')
  }],
  ['turning the crown keeps the card up while you decide', async () => {
    phone.messages = [{ key: 'k10', who: 'Ann', app: 'Messages', text: 'Hey', when: 21, gone: false }]; await m.refresh(); await wait(8000); m.moveHighlight(1); await wait(6000); assert.equal(at(), 'card'); await until('gone', () => at() === 'home', 5000); phone.messages = []; await m.refresh()
  }],
  ['a long text glides in small steps to its end, then leaves', async () => {
    m.setScroll(1, false); scrolls.length = 0; const text = 'This one is long enough that it cannot fit in the box, so it has to glide upward the whole way until the last word can be read.'
    phone.messages = [{ key: 'k3', who: 'Bob', app: 'Messages', text, when: 7, gone: false }]; await m.refresh(); assert.equal(m.cardLong.get(), text); assert.equal(m.cardShort.get(), '')
    await until('the end', () => scrolls.some(Number.isNaN)); const s = scrolls.filter(n => !Number.isNaN(n)); assert.ok(s.length > 10 && new Set(s).size === 1, 'even steps')
    await until('gone', () => at() === 'home', 14000); m.setScroll(8, false)
  }],
  ['the text size slider: limits, saving, and bigger text scrolls', async () => {
    m.setTextSize(99); assert.equal(m.cardFont.get(), 44); assert.equal(m.inboxFont.get(), 40); assert.equal(store.get('textSteps'), 10); m.nudgeTextSize(1); assert.equal(m.textSteps.get(), 10)
    phone.messages = [{ key: 'k7', who: 'Ann', app: 'Messages', text: 'Dinner at six on Friday?', when: 11, gone: false }]; await m.refresh(); assert.equal(m.cardShort.get(), ''); assert.equal(m.cardLong.get(), 'Dinner at six on Friday?'); m.collapse()
    m.setTextSize(-5); assert.equal(m.cardFont.get(), 24); m.setTextSize(4); assert.equal(m.textLabel.get(), 'Text size: 32 (standard)')
    phone.messages = [{ key: 'k8', who: 'Ann', app: 'Messages', text: 'Dinner at six on Friday?', when: 12, gone: false }]; await m.refresh(); assert.equal(m.cardShort.get(), 'Dinner at six on Friday?'); phone.messages = []; await m.refresh(); assert.equal(at(), 'home')
    m.nudgeTextSize(1); await m.loadTextSize(); assert.equal(m.cardFont.get(), 34); m.setTextSize(4)
  }],
  ['a newer text replaces the card; one read on the phone takes it down; a call goes over it', async () => {
    const msg = (key: string, who: string, when: number) => ({ key, who, app: 'Messages', text: 'hey', when, gone: false })
    phone.messages = [msg('k4', 'Cat', 8)]; await m.refresh(); phone.messages = [msg('k5', 'Dan', 9), msg('k4', 'Cat', 8)]; await m.refresh(); assert.equal(m.cardWho.get(), 'Dan'); assert.equal(m.nav.depth(), 2)
    phone.messages = [msg('k4', 'Cat', 8)]; await m.refresh(); assert.equal(at(), 'home')
    phone.messages = [msg('k6', 'Eve', 10)]; await m.refresh(); assert.equal(at(), 'card'); phone.call = { ...phone.call, ringing: true, who: 'Mom', since: 3 }; await m.refresh(); assert.equal(at(), 'call')
    phone.call.ringing = false; await m.refresh(); assert.equal(at(), 'home'); phone.messages = []; await m.refresh()
  }],
  ['another app: pops up with Close, once each, one at a time', async () => {
    phone.log.length = 0; phone.alerts = [{ id: 'a1', app: 'Claude', text: 'Your answer is ready' }, { id: 'a2', app: 'Mail', text: 'Invoice' }]; await m.refresh()
    assert.equal(at(), 'alert'); assert.equal(m.cardWho.get(), 'Claude'); assert.equal(m.cardShort.get(), 'Your answer is ready'); assert.equal(m.bellCount.get(), '')
    m.press(); assert.equal(at(), 'home'); await m.refresh(); assert.equal(m.cardWho.get(), 'Mail'); m.press(); await wait(100); await m.refresh(); assert.equal(at(), 'home'); assert.deepEqual(phone.log.map(q => q.op + q.id), ['alertDonea1', 'alertDonea2'])
  }],
  ['another app: a long one scrolls and leaves by itself', async () => {
    m.setScroll(1, false); scrolls.length = 0; phone.alerts = [{ id: 'a3', app: 'Claude', text: 'This one is long enough that it cannot fit in the box, so it has to glide upward until the last word can be read.' }]; await m.refresh()
    await until('the end', () => scrolls.some(Number.isNaN)); await until('gone', () => at() === 'home', 14000); await wait(100); assert.equal(phone.alerts.length, 0); await m.refresh(); assert.equal(at(), 'home'); m.setScroll(8, false)
  }],
  ['another app: a text or a call goes first, then it comes back', async () => {
    phone.alerts = [{ id: 'a4', app: 'Claude', text: 'Done' }]; await m.refresh(); assert.equal(at(), 'alert')
    phone.messages = [{ key: 'k20', who: 'Ann', app: 'Messages', text: 'Hi', when: 40, gone: false }]; await m.refresh(); assert.equal(at(), 'card'); assert.equal(m.cardWho.get(), 'Ann'); assert.equal(m.nav.depth(), 2)
    phone.messages = []; await m.refresh(); assert.equal(at(), 'alert')
    phone.call = { ...phone.call, ringing: true, who: 'Mom', since: 44 }; await m.refresh(); assert.equal(at(), 'call'); phone.call.ringing = false; await m.refresh(); assert.equal(at(), 'alert')
    phone.alerts = []; await m.refresh(); assert.equal(at(), 'home', 'opened on the phone')
  }],
  ['another app: never interrupts an open screen', async () => {
    m.press(); phone.alerts = [{ id: 'a5', app: 'Claude', text: 'Later' }]; await m.refresh(); assert.equal(at(), 'dash'); m.collapse(); await m.refresh(); assert.equal(at(), 'alert'); m.press(); await wait(100)
  }],
  ['directions: stay up, count down, step aside for a text, and go when done', async () => {
    m.collapse(); phone.nav = { distance: '500 ft', turn: 'Turn right onto Green Bay Rd', arrive: '10:45 AM', arrow: 'right', road: 'Green Bay Rd' }; await m.refresh()
    assert.equal(at(), 'home'); assert.equal(m.navDistance.get(), '500 ft'); assert.equal(m.navRoad.get(), 'Green Bay Rd'); assert.equal(m.navArrow.get(), '@nav-right.svg'); assert.equal(m.navArrowOn.get(), 1); assert.equal(m.peek.get(), '')
    phone.nav.distance = '450 ft'; phone.nav.arrow = ''; await m.refresh(); assert.equal(m.navDistance.get(), '450 ft'); assert.equal(m.navArrowOn.get(), 0, 'no arrow when the way is not known')
    phone.messages = [{ key: 'k30', who: 'Ann', app: 'Messages', text: 'Hi', when: 50, gone: false }]; await m.refresh(); assert.equal(at(), 'card'); phone.nav.distance = '300 ft'; phone.messages = []; await m.refresh(); assert.equal(at(), 'home'); assert.equal(m.navDistance.get(), '300 ft')
    phone.up = false; await m.refresh(); await m.refresh(); await m.refresh(); assert.equal(m.navDistance.get(), '', 'no old directions when the phone is lost'); assert.match(m.peek.get(), /not reachable/); phone.up = true; await m.refresh(); assert.equal(m.navDistance.get(), '300 ft')
    phone.nav = undefined; await m.refresh(); assert.equal(m.navRoad.get(), ''); assert.equal(m.navArrowOn.get(), 0)
  }],
  ['Claude: add a task needs Confirm', async () => {
    m.press(); m.press(); assert.equal(at(), 'dictate'); phone.ask = { state: 'done', answer: 'Add to your list: Bread', draft: { kind: 'add', id: '', name: 'Bread', text: 'Bread' } }
    await speak('add bread'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Add this to your tasks?'); assert.ok(!phone.tasks.some(t => t.title === 'Bread'))
    await wait(750); m.press(); await until('home', () => at() === 'home'); assert.ok(phone.tasks.some(t => t.title === 'Bread'))
  }],
  ['Claude: an appointment goes on the calendar only after Confirm', async () => {
    phone.log.length = 0; m.collapse(); m.press(); m.press()
    phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'event', id: '', name: 'Haircut', text: 'Haircut\nSat Jan 2, 8:00 AM', start: '2027-01-02T08:00', minutes: 60, both: false, urgent: false, calendar: 'appointments' } }
    await speak('haircut Saturday at 8 am'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Add to calendar (appointments)?'); assert.equal(m.confirmText.get(), 'Haircut\nSat Jan 2, 8:00 AM')
    assert.ok(!phone.log.some(q => q.op === 'eventAdd')); await wait(750); phone.eventFail = 'No calendar'; m.press(); await until('refusal', () => last() === 'No calendar'); assert.equal(at(), 'offer'); await wait(100)
    phone.eventFail = ''; m.press(); await until('home', () => at() === 'home'); const e = phone.log.filter(q => q.op === 'eventAdd')[1]; assert.equal(`${e.title} ${e.start} ${e.minutes} ${e.both}`, 'Haircut 2027-01-02T08:00 60 false')
  }],
  ['Claude: an urgent task, and making an old one urgent', async () => {
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'add', id: '', name: 'Call bank', text: 'Call bank (urgent)', due: '', urgent: true } }
    await speak('add call the bank, make it urgent'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmText.get(), 'Call bank (urgent)'); await wait(750); m.press(); await until('home', () => at() === 'home')
    assert.ok(phone.tasks.some(t => t.title === 'Call bank' && t.urgent)); phone.log.length = 0
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Change', draft: { kind: 'change', id: 'b', name: 'Milk', text: 'Milk (urgent)', due: '', urgent: true } }
    await speak('make milk urgent'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Change this task?'); await wait(750); m.press(); await until('home', () => at() === 'home'); assert.ok(phone.log.some(q => q.op === 'taskChange' && q.id === 'b' && q.urgent === true))
  }],
  ['Claude: cancel sends nothing', async () => {
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'Hi' } }
    await speak('text Sam hi'); m.press(); await until('offer', () => at() === 'offer'); await wait(750); go(2); assert.equal(at(), 'dash'); assert.ok(!phone.log.some(q => q.op === 'text'))
  }],
  ['Claude asks back: the mic opens by itself', async () => {
    m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'What do you want to say?' }
    await speak('text Sam'); m.press(); await until('answer', () => at() === 'answer'); await until('mic', () => at() === 'dictate'); await until('open', () => mic.open === 1); m.collapse()
  }],
  ['an answer: Close when it fits, Read on when there is more', async () => {
    m.setScroll(8, false); m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'It is 4.' }; await speak('two plus two'); m.press(); await until('answer', () => m.ansText.get() === 'It is 4.')
    assert.equal(m.ansNext.get(), 'Close'); m.press(); assert.equal(at(), 'home')
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'word '.repeat(40).trim() }; await speak('a long one'); m.press(); await until('answer', () => m.ansTitle.get() === 'Claude' && at() === 'answer'); assert.equal(m.ansNext.get(), 'Read on')
    for (let i = 0; i < 12 && m.ansNext.get() === 'Read on'; i++) { m.press(); assert.equal(at(), 'answer') }
    assert.equal(m.ansNext.get(), 'Close'); m.press(); assert.equal(at(), 'home')
    m.setScroll(0, false); m.press(); m.press(); await speak('pages'); m.press(); await until('answer', () => at() === 'answer' && /page 1/.test(m.ansTitle.get()) && /^Claude  /.test(m.ansTitle.get())); while (m.ansNext.get() === 'Read on') m.press(); m.press(); assert.equal(at(), 'home'); m.setScroll(8, false)
  }],
  ['no key: the reason is shown', async () => {
    m.press(); m.press(); phone.ask = { state: 'error', answer: 'Claude needs your key.' }; await speak('hello there'); m.press()
    await until('reason', () => m.ansText.get() === 'Claude needs your key.'); m.collapse()
  }],
  ['new text and call from People', async () => {
    m.press(); m.run('dash', 4); assert.equal(m.peopleText.get(), 'Sam'); go(2); await wait(750); m.press(); await until('dialled', () => phone.log.some(q => q.op === 'dial' && q.id === '7'))
    m.press(); m.run('dash', 4); go(1); await speak('See you at 5'); m.press(); await until('texted', () => phone.log.some(q => q.op === 'text' && q.text === 'See you at 5'))
  }],
  ['a ringing call takes the screen, Ignore clears it', async () => {
    m.collapse(); phone.call = { ...phone.call, ringing: true, who: 'Dad', since: 9 }; await m.refresh(); assert.equal(at(), 'call'); m.press(); assert.equal(at(), 'home'); await m.refresh(); assert.equal(at(), 'home'); phone.call.ringing = false
  }],
  ['a change on the phone is pushed', async () => { const v = await waitChange(-1); const p = waitChange(v); await wait(100); changed(); assert.equal(await p, v + 1) }],
  ['phone app closed: said after three misses, then recovers', async () => {
    phone.up = false; await m.refresh(); assert.doesNotMatch(m.peek.get(), /not reachable/); await m.refresh(); await m.refresh(); assert.match(m.peek.get(), /not reachable/)
    phone.up = true; await m.refresh(); assert.equal(m.peek.get(), '')
  }],
  ['the mic is never left open', async () => { await wait(300); assert.equal(mic.open, 0) }],
]
server.listen(38927, '127.0.0.1', async () => {
  m.tick(); m.enter(); let bad = 0
  for (const [name, run] of tests) {
    try { await run(); console.log('ok    ', name) } catch (e) { bad++; console.log('FAILED', name, '\n      ', (e as Error).message); m.collapse(); await wait(300) }
  }
  console.log(bad ? `${bad} failed` : `all ${tests.length} passed`); process.exit(bad ? 1 : 0)
})
