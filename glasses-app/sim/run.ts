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
async function speak(words: string) { phone.heard = words; await until('mic open', () => mic.open > 0); await until('words shown', () => ['Send', 'Save', 'Confirm'].includes(m.useLabel.get()) || at() === 'offer'); await wait(750) }
const tests: Array<[string, () => Promise<void>]> = [
  ['no link key yet, then linked', async () => {
    for (let i = 0; i < 3; i++) await m.refresh()
    assert.match(m.linkStatus.get(), /not linked yet/)
    await setKey(KEY); await m.refresh()
    assert.equal(m.linkStatus.get(), 'Linked to the phone app.')
  }],
  ['dashboard shows tasks, notes and the next event', async () => {
    phone.tasks = [{ id: 'a', title: 'Pay rent', label: 'due today', today: true }, { id: 'b', title: 'Milk', label: '', today: false }]
    phone.notes = [{ id: 'x', text: 'Gate code 4411', pinned: true }]; phone.notesV++
    await m.refresh(); m.press()
    assert.equal(at(), 'dash'); assert.equal(m.tileToday.get(), '1'); assert.equal(m.tileNotes.get(), '1'); assert.equal(m.tileCal.get(), '3:00')
    assert.match(m.dashText.get(), /Due: Pay rent\nNote: Gate code 4411/)
  }],
  ['notes are not sent again when unchanged', async () => { const n = phone.notesSent; await m.refresh(); await m.refresh(); assert.equal(phone.notesSent, n) }],
  ['mark a task done from the glasses', async () => {
    m.collapse(); m.press(); m.run('dash', 1); assert.equal(m.todayText.get(), 'Pay rent')
    go(1); assert.equal(at(), 'confirm'); m.press(); assert.equal(phone.tasks.length, 2, 'a press as the screen appears must not count')
    await wait(750); m.press(); await until('done', () => at() === 'today'); assert.deepEqual(phone.tasks.map(t => t.id), ['b']); assert.equal(m.todayText.get(), 'Milk')
  }],
  ['say a new note, with a failed save first', async () => {
    m.collapse(); m.press(); m.run('dash', 5); go(1); assert.equal(at(), 'dictate')
    await speak('Locker 12'); assert.equal(m.useLabel.get(), 'Save')
    phone.noteFail = 'Notes are full. Delete some first.'; m.press(); await until('refusal', () => /Not saved/.test(m.dictStatus.get())); assert.equal(m.dictText.get(), 'Locker 12'); await wait(50)
    phone.noteFail = ''; m.press(); await until('saved', () => last() === 'Note saved'); assert.equal(at(), 'notes'); assert.equal(m.noteText.get(), 'Locker 12')
  }],
  ['pin and delete a note', async () => {
    m.run('notes', 2); await until('pinned', () => m.pinLabel.get() === 'Unpin'); assert.deepEqual(phone.notes.map(n => n.pinned), [true, false])
    m.run('notes', 3); await wait(750); m.press(); await until('deleted', () => last() === 'Note deleted'); assert.equal(at(), 'notes'); assert.equal(m.noteText.get(), 'Gate code 4411')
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
  ['Claude: add a task needs Confirm', async () => {
    m.press(); m.press(); assert.equal(at(), 'dictate'); phone.ask = { state: 'done', answer: 'Add to your list: Bread', draft: { kind: 'add', id: '', name: 'Bread', text: 'Bread' } }
    await speak('add bread'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Add this to your list?'); assert.ok(!phone.tasks.some(t => t.title === 'Bread'))
    await wait(750); m.press(); await until('home', () => at() === 'home'); assert.ok(phone.tasks.some(t => t.title === 'Bread'))
  }],
  ['Claude: cancel sends nothing', async () => {
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'Hi' } }
    await speak('text Sam hi'); m.press(); await until('offer', () => at() === 'offer'); await wait(750); go(2); assert.equal(at(), 'dash'); assert.ok(!phone.log.some(q => q.op === 'text'))
  }],
  ['Claude asks back: the mic opens by itself', async () => {
    m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'What do you want to say?' }
    await speak('text Sam'); m.press(); await until('answer', () => at() === 'answer'); await until('mic', () => at() === 'dictate'); await until('open', () => mic.open === 1); m.collapse()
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
