import * as crown from '../src/crown'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { sent, gps, scrolls, scrollTos, shown, store, toasts, mic } from './rapp-mock'
import * as box from '../src/blackbox'
import * as h from '../src/helper'
import { phone, server, changed, KEY } from './phone'
import * as model from '../src/model'
import { setKey, waitChange } from '../src/link'
import * as trip from '../src/trip'
import * as voice from '../src/voice'

const m = model as typeof model & { nav: { depth(): number } }
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const at = () => m.nav.current().name
const last = () => toasts[toasts.length - 1]
async function until(what: string, ok: () => boolean, ms = 12000) { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`never happened: ${what} (on ${at()}, "${m.dictStatus.get()}", toast "${last()}")`); await wait(50) } }
/** This answer is up, all of it; with or without the question that hands the turn back. */
const said = (t: string) => [t, `${t} Anything else?`].includes(m.ansText.get())
const goesOn = async () => { await until('goes on', () => /Anything else\?$/.test(m.ansText.get())); m.collapse() }
m.reading.hurry = 1000; m.reading.gapMs = 0; m.turning.drawMs = 0; m.turning.previewMs = 0
/** The speed slider, by half seconds a line as it used to be. */
const pace = (n: number) => n > 0 ? Math.max(1, Math.min(18, Math.round((500 / n - 40) / 20))) : 0
/** A pop-up has written all of this. */
const popped = (t: string) => until(t, () => m.cardText.get() === t, 5000)
/** Turns the crown to button i from the first one, then presses. */
function go(i: number, from = 0) { for (let n = from; n < i; n++) m.moveHighlight(1); m.press() }
async function speak(words: string) { phone.heard = words; await until('mic open', () => mic.open > 0); await until('words shown', () => ['Send', 'Add', 'Confirm'].includes(m.useLabel.get()) || at() === 'offer'); await wait(750) }

// ---- A pretend drive: north half a mile, right for half a mile, a curve, then left to the end -----------
const M = 111320, LAT = 42, LON = -88
const spot = (x: number, y: number) => ({ lat: LAT + y / M, lon: LON + x / (M * Math.cos(LAT * Math.PI / 180)) })
const xy = (p: { lat: number; lon: number }) => [(p.lon - LON) * M * Math.cos(LAT * Math.PI / 180), (p.lat - LAT) * M]
const road: number[][] = [[0, 0], [0, 800], [800, 800]]
for (let a = 5; a <= 90; a += 5) road.push([800 + 200 * Math.sin(a * Math.PI / 180), 800 - 200 + 200 * Math.cos(a * Math.PI / 180)])
road.push([1000, 0], [1600, 0])
function pack(points: number[][]) {
  let out = '', a = 0, b = 0
  const put = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5 } out += String.fromCharCode(n + 63) }
  for (const q of points) { const s = spot(q[0], q[1]); const x = Math.round(s.lat * 1e5), y = Math.round(s.lon * 1e5); put(x - a); put(y - b); a = x; b = y }
  return out
}
/** Points one second apart along the road at this speed, with the heading there. */
function drive(points: number[][], v: number) {
  const out: Array<{ x: number; y: number; h: number }> = []; let over = 0
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i], [bx, by] = points[i + 1]; const len = Math.hypot(bx - ax, by - ay); let d = over
    for (; d < len; d += v) out.push({ x: ax + (bx - ax) * d / len, y: ay + (by - ay) * d / len, h: (Math.atan2(bx - ax, by - ay) * 180 / Math.PI + 360) % 360 })
    over = d - len
  }
  return out
}
const at1 = (p: { x: number; y: number; h: number }, v: number, wobble = 0) => { const s = spot(p.x + wobble, p.y - wobble); return { latitude: s.lat, longitude: s.lon, speedMetersPerSecond: v, headingDegrees: p.h, accuracyMeters: 6, timestampMs: Date.now() } }
const tests: Array<[string, () => Promise<void>]> = [
  ['no link key yet, then linked', async () => {
    for (let i = 0; i < 3; i++) await m.refresh()
    assert.match(m.linkStatus.get(), /not linked yet/)
    await setKey(KEY); await m.refresh()
    assert.equal(m.linkStatus.get(), 'Linked to the phone app.')
  }],
  ['dashboard: pressing X twice closes it, and does not open it again', async () => {
    m.collapse(); m.press(); assert.equal(at(), 'dash'); let n = 0; while (!m.onClose() && n++ < 9) m.moveHighlight(1); assert.ok(m.onClose()); m.press(); assert.equal(at(), 'home'); m.press(); await wait(600); m.press(); assert.equal(at(), 'home', 'stays closed')
    await wait(2100); m.press(); assert.equal(at(), 'dash', 'and opens again a moment later'); m.collapse(); m.again.ms = 0
  }],
  ['dashboard: today, tomorrow and tasks', async () => {
    phone.tasks = [{ id: 'u', title: 'Gate code 4411', label: 'urgent', today: true, urgent: true }, { id: 'a', title: 'Pay rent', label: 'due today', today: true }, { id: 'b', title: 'Milk', label: '', today: false }]
    await m.refresh(); m.press()
    assert.equal(at(), 'dash'); assert.equal(m.tileToday.get(), '3:00'); assert.equal(m.tileTomorrow.get(), '10:30'); assert.equal(m.tileTasks.get(), '3')
    assert.equal(m.dashText.get(), 'Urgent: Gate code 4411\nToday: 3:00 PM  Dentist')
    m.run('dash', 1); assert.equal(at(), 'calendar'); assert.equal(m.calTitle.get(), 'Today  (1)'); m.press(); assert.equal(at(), 'dash')
    m.run('dash', 2); assert.equal(m.calTitle.get(), 'Tomorrow  (2)'); assert.match(m.calText.get(), /Trash day\n10:30 AM\s+Brunch/); m.press()
    phone.today = []; phone.tomorrow = ['1', '2', '3', '4', '5'].map(n => `${n}:00 PM  Event ${n}`); await m.refresh(); assert.equal(m.tileToday.get(), '–'); assert.match(m.dashText.get(), /Tomorrow: 1:00 PM/)
    m.run('dash', 1); assert.equal(m.calText.get(), 'Nothing left on your calendar today.'); m.press(); m.run('dash', 2); assert.match(m.calText.get(), /Event 3\n4:00 PM\s+Event 4$/); phone.today = ['3:00 PM  Dentist']
  }],
  ['dashboard styles: the crown follows the screen and previews each item', async () => {
    assert.equal(m.dashStyleNow(), m.CHAT_HOME, 'the chat home to begin with'); m.setDashStyle(0); m.collapse(); phone.today = ['3:00 PM  Dentist', '5:30 PM  Parts', '6:00 PM  Gym', '7:00 PM  Dinner', '8:00 PM  Call', '9:00 PM  Bed']
    const msg = (key: string, who: string, text: string) => ({ key, who, app: 'Messages', text, when: new Date(2026, 11, 30, 19, 41).getTime(), gone: false }); m.press(); phone.messages = [msg('p1', 'Sam', 'Dinner at 6?'), msg('p2', 'Mom', 'Call me')]; await m.refresh()
    assert.equal(at(), 'dash'); assert.equal(m.pvHead.get(), 'Claude'); assert.match(m.pvBody.get(), /^Press and talk\n\nText from Sam/); m.moveHighlight(1)
    assert.equal(m.pvWho[0].get(), 'Sam  ·  7:41 PM'); assert.equal(m.pvText[1].get(), 'Call me'); assert.equal(m.pvBody.get(), ''); assert.equal(m.pvLine1.get(), 'Sam: Dinner at 6?'); assert.equal(m.tones[0].get(), m.GREEN); assert.notEqual(m.tones[3].get(), m.GREEN)
    m.moveHighlight(1); assert.equal(m.pvHead.get(), 'Today  ·  6'); assert.match(m.pvBody.get(), /^3:00 PM Dentist\n.*\n.*\n.*\nand 2 more$/); assert.equal(m.pvWho[0].get(), ''); assert.equal(m.pvLine2.get(), '5:30 PM Parts  (+4 more)'); assert.equal(m.counts[1].get(), '6')
    m.moveHighlight(1); m.moveHighlight(1); assert.equal(m.pvBody.get(), 'Sam'); m.moveHighlight(1); assert.equal(m.pvHead.get(), 'Tasks'); assert.match(m.pvBody.get(), /^! Gate code 4411\nPay rent/); m.moveHighlight(1); assert.equal(m.pvHead.get(), 'Close'); m.moveHighlight(1); assert.equal(m.pvHead.get(), 'Claude'); m.moveHighlight(-1); m.press(); assert.equal(at(), 'home', 'Close closes')
    phone.messages = []; await m.refresh()
    for (let i = 0; i < 5; i++) { m.setDashStyle(i); assert.equal(at(), 'dash'); assert.equal(store.get('dashStyle'), m.DASH_STYLES[i].name); assert.equal(m.rings.dash[3].get(), m.GREEN); const seen = new Set<number>(); for (let k = 0; k < 7; k++) { seen.add(m.rings.dash.findIndex(r => r.get() === m.GREEN)); m.moveHighlight(1) } assert.equal(seen.size, 7) }
    m.moveHighlight(1); assert.equal(m.rings.dash[4].get(), m.GREEN, 'the classic order is left to right'); await m.loadDashStyle(); assert.equal(m.dashStyleNow(), 4); m.setDashStyle(0); m.collapse(); phone.today = ['3:00 PM  Dentist']; await m.refresh()
  }],
  ['chat home: icons, previews, and only the buttons that make sense', async () => {
    const msg = (key: string, who: string, text: string) => ({ key, who, app: 'Messages', text, when: Date.now(), gone: false })
    const row = (screen: 'inbox' | 'tasks' | 'people' | 'calendar') => m.room[screen]!.map((w, i) => w.get() > 0 ? i : -1).filter(i => i >= 0)
    const keep = { tasks: phone.tasks, today: phone.today, messages: phone.messages }
    const around = () => { const first = m.rings[at() as 'inbox'].findIndex(r => r.get() === m.GREEN); const seen = [first]; for (let k = 0; k < 9; k++) { m.moveHighlight(1); const i = m.rings[at() as 'inbox'].findIndex(r => r.get() === m.GREEN); if (i === first) break; seen.push(i) } return seen }
    m.collapse(); m.setDashStyle(m.CHAT_HOME); m.collapse(); phone.messages = []; phone.tasks = []; phone.today = []; await m.refresh(); m.press(); assert.equal(at(), 'dash')
    assert.match(m.chatHead.get(), /^(Good|Hello)/); assert.match(m.chatBody.get(), /^Nothing waiting/); assert.deepEqual(around(), [3, 0, 1, 5, 6]); m.orbTick(); assert.equal(h.moodNow(), 'idle')
    m.moveHighlight(1); m.press(); assert.equal(at(), 'inbox'); assert.match(m.inboxText.get(), /^No texts/); assert.deepEqual(row('inbox'), [4, 5]); assert.deepEqual(around(), [5, 4]); m.press(); assert.equal(at(), 'people', 'New picks who to write to'); assert.equal(m.rings.people[1].get(), m.GREEN); m.run('people', 3); assert.equal(at(), 'inbox')
    phone.messages = [msg('h1', 'Sam', 'Are we still on for tonight? I can drive if you want me to, just say so')]; await m.refresh(); m.collapse(); m.press()
    assert.match(m.chatBody.get(), /^Sam: Are we still on/); assert.ok(m.chatBody.get().split('\n').length <= 4); assert.equal(m.counts[0].get(), '1')
    phone.messages = [msg('h2', 'Sam', 'Ok?'), msg('h3', 'Ann', 'Milk please')]; phone.tasks = [{ id: 'h', title: 'Gate', label: '', today: false }, { id: 'i', title: 'Rent', label: 'due today', today: true, urgent: true }]; phone.today = ['8:00 AM  Haircut']; await m.refresh(); await m.refresh()
    assert.equal(m.chatBody.get(), 'Sam: Ok?\nNext: 8:00 AM Haircut\nUrgent: Rent'); m.moveHighlight(1); assert.equal(m.chatHead.get(), '2 texts  ·  press to open'); assert.equal(m.chatBody.get(), 'Sam: Ok?\nAnn: Milk please'); assert.equal(m.frameOn.get(), 1)
    m.moveHighlight(1); assert.equal(m.chatHead.get(), '1 event today  ·  press to open'); m.press(); assert.equal(at(), 'calendar'); assert.deepEqual(row('calendar'), [1]); m.press(); assert.equal(at(), 'dash'); assert.equal(m.rings.dash[1].get(), m.GREEN, 'back on the icon it came from')
    m.moveHighlight(1); m.press(); assert.equal(at(), 'tasks'); assert.deepEqual(around(), [0, 2, 1, 3]); phone.tasks = phone.tasks.slice(0, 1); await m.refresh(); assert.ok(!row('tasks').includes(0)); assert.equal(m.rings.tasks[2].get(), m.GREEN, 'the highlight is on a button that is there'); m.press(); assert.equal(at(), 'confirm', 'Done still asks first'); m.orbTick(); assert.equal(h.moodNow(), 'idle'); m.run('confirm', 1)
    m.collapse(); m.press(); m.run('dash', 0); assert.deepEqual(around(), [0, 1, 2, 3, 5, 4]); m.run('inbox', 3); await until('the first is off', () => m.inboxText.get() === 'Milk please'); assert.ok(!row('inbox').includes(2)); m.run('inbox', 3); await until('all done', () => /^No texts/.test(m.inboxText.get())); assert.equal(at(), 'inbox')
    phone.today = [1, 2, 3, 4, 5, 6, 7].map(n => `${n}:00 PM  Event ${n}`); await m.refresh(); m.collapse(); m.press(); m.run('dash', 1); assert.deepEqual(row('calendar'), [0, 1]); m.press(); assert.equal(m.calText.get(), '5:00 PM  Event 5\n6:00 PM  Event 6\n7:00 PM  Event 7'); m.press(); assert.match(m.calText.get(), /^1:00/)
    m.collapse(); m.orbTick(); assert.equal(h.moodNow(), undefined, 'not on the clock'); m.setDashStyle(0); m.collapse(); Object.assign(phone, keep); await m.refresh()
    store.delete('chatHome'); await m.loadDashStyle(); assert.equal(store.get('chatHome'), true); await m.loadDashStyle(); m.setDashStyle(0); m.collapse()
  }],
  ['the crown: next to nothing is sent per turn, and no turn is lost when they come in bunched', async () => {
    m.collapse(); m.setDashStyle(m.CHAT_HOME); m.collapse(); m.turning.drawMs = 80; m.turning.previewMs = 250; m.press(); await wait(300); const lit = () => m.rings.dash.findIndex(x => x.get() === m.GREEN)
    assert.equal(lit(), 3); let n = sent.n; m.moveHighlight(1); assert.equal(lit(), 0, 'at once'); const first = sent.n - n; assert.ok(first <= 2, `${first} changes`); const head = m.chatHead.get(); await wait(100); assert.equal(m.chatHead.get(), head, 'the box waits'); await wait(250); assert.match(m.chatHead.get(), /^Texts|text/); const all = sent.n - n; assert.ok(all <= 4, `${all} changes`)
    n = sent.n; for (let i = 0; i < 22; i++) m.moveHighlight(1); await wait(400); assert.equal(lit(), 5, 'every turn counted'); const spin = sent.n - n; assert.ok(spin <= 6, `${spin} changes for 22 turns`); m.moveHighlight(1); m.press(); assert.equal(at(), 'home', 'a press goes by where the crown is, drawn or not'); await wait(300)
    console.log(`        a turn of the crown: ${first} changes at once, ${all} in all; 22 quick turns: ${spin}`)
    // One turn reported twice, until it is clear that this does not happen here; then close together means quick.
    let t = 1000; const turn = (gap: number) => crown.realTurn(39, t += gap); assert.ok(turn(500)); assert.ok(!turn(5)); assert.ok(turn(500)); assert.ok(!turn(5)); for (let i = 0; i < 6; i++) assert.ok(turn(300)); assert.ok(turn(5)); assert.ok(turn(5)); assert.ok(turn(5)); for (let i = 0; i < 20; i++) { turn(400); turn(4) } assert.ok(turn(400)); assert.ok(!turn(4))
    // The text size is dragged while the crown is in use: nothing goes out until it rests, and the crown goes on.
    await wait(500); n = sent.n; const font = m.cardFont.get(); for (let v = 4; v >= -3; v--) m.setTextSize(v, false); const drag = sent.n - n; assert.equal(m.cardFont.get(), font, 'not while dragging'); assert.ok(drag <= 24, `${drag}`); await wait(500); assert.equal(m.cardFont.get(), 18); assert.equal(m.textSlide.get(), 0); assert.equal(store.get('textSteps'), -3)
    m.press(); await wait(100); const from = lit(); m.moveHighlight(1); await wait(100); assert.notEqual(lit(), from, 'the crown still moves'); m.setTextSize(0); assert.equal(m.cardFont.get(), 24); assert.match(box.copyable(), /Running now.*crown \d+ turns and \d+ presses/); m.collapse()
    m.turning.drawMs = 0; m.turning.previewMs = 0; m.setDashStyle(0); m.collapse()
  }],
  ['an urgent task stays up when a text takes the first line', async () => {
    m.collapse(); m.press(); phone.messages = [{ key: 'z', who: 'Ann', app: 'Messages', text: 'hi', when: 1, gone: false }]; await m.refresh(); assert.equal(m.dashText.get(), 'Text from Ann\nUrgent: Gate code 4411'); phone.messages = []; await m.refresh()
  }],
  ['complete a task from the glasses', async () => {
    phone.tasks.shift(); await m.refresh(); m.collapse(); m.press(); m.run('dash', 5); assert.equal(at(), 'tasks'); assert.equal(m.taskText.get(), 'Pay rent')
    go(1); assert.equal(at(), 'confirm'); assert.equal(m.confirmYes.get(), 'Complete'); m.press(); assert.equal(phone.tasks.length, 2, 'a press as the screen appears must not count')
    await wait(750); m.press(); await until('done', () => at() === 'tasks'); assert.deepEqual(phone.tasks.map(t => t.id), ['b']); assert.equal(m.taskText.get(), 'Milk')
  }],
  ['say a new task, with a failed try first', async () => {
    m.collapse(); m.press(); m.run('dash', 5); m.run('tasks', 1); assert.equal(at(), 'dictate')
    await speak('Locker 12'); assert.equal(m.useLabel.get(), 'Add')
    phone.addFail = 'The list is full.'; m.press(); await until('refusal', () => /Not added/.test(m.dictStatus.get())); assert.equal(m.dictText.get(), 'Locker 12'); await wait(50)
    phone.addFail = ''; m.press(); await until('added', () => last() === 'Task added'); assert.equal(at(), 'tasks'); assert.equal(m.taskText.get(), 'Locker 12')
  }],
  ['a new text pops up, a press answers it', async () => {
    m.collapse(); await m.refresh()
    phone.messages = [{ key: 'k1', who: 'Ann', app: 'Messages', text: 'Are you coming?', when: 5, gone: false }]; await m.refresh()
    assert.equal(at(), 'card'); assert.equal(m.cardWho.get(), 'Ann'); assert.equal(m.cardText.get(), '…', 'the box comes first'); let flashed = 0, lit = 1; const look = setInterval(() => { const f = m.cardFrame.get(); if (f < lit && m.cardText.get() === '…') flashed++; lit = f }, 20); await popped('Are you coming?'); clearInterval(look); assert.equal(flashed, 3); assert.equal(m.bellCount.get(), '1')
    m.press(); assert.equal(at(), 'dictate'); await speak('Yes, on my way'); m.press()
    await until('sent', () => at() === 'home'); const r = phone.log.filter(q => q.op === 'reply'); assert.equal(r.length, 1); assert.equal(r[0].text, 'Yes, on my way'); assert.equal(m.bellCount.get(), '')
  }],
  ['a long reply is shown whole, from its first word, whatever the scroll setting', async () => {
    const long = 'First I have to stop at the yard and drop off the truck, then I will pick up the parts, and after that I should be able to get over to your place by around six thirty tonight.'
    for (const speed of [8, 0, 1]) {
      m.collapse(); m.setScroll(pace(speed), false); phone.messages = [{ key: 'long' + speed, who: 'Ann', app: 'Messages', text: 'When?', when: 70 + speed, gone: false }]; await m.refresh(); m.press(); await speak(long); assert.equal(m.dictText.get(), long, `speed ${speed}`)
    }
    scrolls.length = 0; await until('reached the end', () => scrolls.some(Number.isNaN), 9000); const n = scrolls.length; await until('starts over', () => scrolls.length > n + 5, 9000); assert.equal(at(), 'dictate')
    m.setScroll(pace(0), false); m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'Reply', draft: { kind: 'reply', id: 'long1', name: 'Ann', text: long } }; await speak('reply to Ann'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmText.get(), long); scrolls.length = 0; await until('moves', () => scrolls.length > 5, 15000); m.collapse(); phone.messages = []; m.setScroll(pace(8), false); await m.refresh()
  }],
  ['a short text flashes, stays 12 seconds, then leaves', async () => {
    phone.messages = [{ key: 'k2', who: 'Ann', app: 'Messages', text: 'Call me', when: 6, gone: false }]; await m.refresh(); const t = Date.now()
    await wait(2200); assert.equal(m.cardFrame.get(), 1); assert.equal(at(), 'card')
    await m.refresh(); await until('gone', () => at() === 'home', 14000); assert.ok(Date.now() - t > 11500); await m.refresh(); assert.equal(at(), 'home', 'must not pop up twice')
  }],
  ['turn the crown to Ignore, then press: off the glasses, not replied to', async () => {
    phone.log.length = 0; phone.messages = [{ key: 'k9', who: 'Ann', app: 'Messages', text: 'Call me', when: 20, gone: false }]; await m.refresh(); assert.equal(at(), 'card')
    assert.equal(m.rings.card[0].get(), m.GREEN); m.moveHighlight(1); assert.equal(m.rings.card[1].get(), m.GREEN); assert.equal(m.rings.card[0].get(), m.LINE)
    m.press(); assert.equal(at(), 'home'); await until('ignored', () => /^Ignored/.test(last())); assert.deepEqual(phone.log.map(q => q.op), ['ignore']); await m.refresh(); assert.equal(at(), 'home'); assert.equal(m.bellCount.get(), '')
  }],
  ['turning the crown keeps the card up while you decide', async () => {
    phone.messages = [{ key: 'k10', who: 'Ann', app: 'Messages', text: 'Hey', when: 21, gone: false }]; await m.refresh(); await wait(8000); m.moveHighlight(1); await wait(6000); assert.equal(at(), 'card'); await until('gone', () => at() === 'home', 5000); phone.messages = []; await m.refresh()
  }],
  ['a long text glides in small steps to its end, then leaves', async () => {
    m.setScroll(pace(1), false); m.reading.hurry = 1; scrolls.length = 0; const text = 'This one is long enough that it cannot fit in the box, so it has to glide upward the whole way until the last word can be read.'
    phone.messages = [{ key: 'k3', who: 'Bob', app: 'Messages', text, when: 7, gone: false }]; await m.refresh(); await until('written', () => m.cardText.get() === text, 12000)
    m.reading.hurry = 1000; const s = scrolls.filter(n => !Number.isNaN(n)); assert.ok(s.length > 5 && Math.max(...s) < 20, 'small steps')
    await until('gone', () => at() === 'home', 14000); m.setScroll(pace(8), false)
  }],
  ['the text size slider: limits, saving, and bigger text scrolls', async () => {
    m.setTextSize(99); assert.equal(m.cardFont.get(), 44); assert.equal(m.boxLines.get(), 2); assert.equal(m.homeLines.get(), 1); assert.equal(store.get('textSteps'), 10); m.nudgeTextSize(1); assert.equal(m.textSteps.get(), 10)
    phone.messages = [{ key: 'k7', who: 'Ann', app: 'Messages', text: 'Dinner at six on Friday?', when: 11, gone: false }]; await m.refresh(); await popped('Dinner at six on Friday?'); assert.ok(scrolls.length > 0); m.collapse()
    m.setTextSize(-9); assert.equal(m.cardFont.get(), 18); assert.equal(m.boxLines.get(), 5); assert.equal(m.homeLines.get(), 4); assert.equal(store.get('textSteps'), -3); await m.loadTextSize(); assert.equal(m.cardFont.get(), 18); m.setTextSize(0); assert.equal(m.cardFont.get(), 24); assert.equal(m.textLabel.get(), 'Text size: 24 (standard)')
    phone.messages = [{ key: 'k8', who: 'Ann', app: 'Messages', text: 'Dinner at six on Friday?', when: 12, gone: false }]; await m.refresh(); await popped('Dinner at six on Friday?'); phone.messages = []; await m.refresh(); assert.equal(at(), 'home')
    m.nudgeTextSize(1); await m.loadTextSize(); assert.equal(m.cardFont.get(), 26); m.setTextSize(0)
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
    assert.equal(at(), 'alert'); assert.equal(h.moodNow(), 'speaking', 'the character tells it'); assert.equal(m.cardWho.get(), 'Claude'); await popped('Your answer is ready'); assert.equal(m.bellCount.get(), '')
    m.press(); assert.equal(at(), 'home'); await m.refresh(); assert.equal(m.cardWho.get(), 'Mail'); m.press(); await wait(100); await m.refresh(); assert.equal(at(), 'home'); assert.deepEqual(phone.log.map(q => q.op + q.id), ['alertDonea1', 'alertDonea2'])
  }],
  ['another app: a long one scrolls and leaves by itself', async () => {
    m.setScroll(pace(1), false); scrolls.length = 0; phone.alerts = [{ id: 'a3', app: 'Claude', text: 'This one is long enough that it cannot fit in the box, so it has to glide upward until the last word can be read.' }]; await m.refresh()
    await until('the end', () => scrolls.some(Number.isNaN)); await until('gone', () => at() === 'home', 14000); await wait(100); assert.equal(phone.alerts.length, 0); await m.refresh(); assert.equal(at(), 'home'); m.setScroll(pace(8), false)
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
  ['directions: asked by voice, pick the place, confirm', async () => {
    m.collapse(); m.press(); m.press(); gps.at = at1({ x: 0, y: 0, h: 0 }, 0)
    const end = spot(1600, 0); phone.places = [{ name: 'Menards', address: '1 Main St', ...spot(9, 9), meters: 900 }, { name: 'Menards North', address: '2 Main St', ...end, meters: 5000 }]
    phone.ask = { state: 'done', answer: 'Directions to Menards', draft: { kind: 'go', id: '', name: 'Menards', text: 'Menards' } }
    await speak('take me to Menards'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Go to Menards?'); assert.equal(m.confirmText.get(), '1 Main St\n0.6 mi away  (1 of 2)'); assert.equal(m.offerAgain.get(), 'Next')
    go(1); assert.equal(at(), 'offer'); assert.equal(m.confirmTitle.get(), 'Go to Menards North?'); assert.ok(!phone.trip, 'nothing starts before Confirm')
    phone.route = { line: pack(road), turns: [{ at: 1, arrow: 'right', road: 'Oak St' }, { at: road.length - 2, arrow: 'left', road: 'Pine Rd' }, { at: road.length - 1, arrow: 'end', road: '' }] }
    phone.nav = { distance: '9 mi', turn: 'Google', arrive: '', arrow: 'left', road: 'Google Rd' }
    await wait(750); m.press(); await goesOn(); await until('route', () => m.navDistance.get() === '0.5 mi'); assert.equal(m.navRoad.get(), 'Oak St'); assert.equal(m.navArrow.get(), '@nav-right.svg')
    assert.match(m.homeLine.get(), /^\d+:\d\d [AP]M$/, 'only the clock on top'); assert.equal(m.peek.get(), ''); assert.equal(gps.on, 1); phone.nav = undefined
  }],
  ['directions: a whole drive, every turn in time and no more on the link than the words', async () => {
    const v = 14; const path = drive(road, v); const seen: string[] = []; const last = path.length - 8; let before = Infinity, changes = 0, shown = ''
    for (let n = 0; n < last; n++) {
      gps.push(at1(path[n], v, n % 2 ? 2 : -2)); await wait(15)
      const t = `${m.navArrow.get()} ${m.navRoad.get()}`; const feet = (d => parseFloat(d) * (/mi/.test(d) ? 5280 : 1))(m.navDistance.get())
      if (seen[seen.length - 1] !== t) { seen.push(t); before = Infinity }
      assert.ok(feet <= before + 1, `second ${n}: ${feet} after ${before}`); before = feet; if (m.navDistance.get() !== shown) { changes++; shown = m.navDistance.get() }
    }
    assert.deepEqual(seen, ['@nav-right.svg Oak St', '@nav-left.svg Pine Rd', '@nav-end.svg Menards North']); assert.ok(changes < path.length / 2, `${changes} changes`)
    for (const k of ['mapOn', 'sheetOn', 'turns', 'plainOn']) assert.ok(!(k in trip), k); assert.ok(!phone.log.some(q => q.op === 'navRoads'), 'no streets are asked for')
  }],
  ['directions: an hour of fixes leaves nothing running or piling up', async () => {
    const kept = phone.trip; const list = drive(road, 14); const t = Date.now(); for (let n = 0; n < 3600; n++) gps.push(at1(list[190 + n % 20], n % 20 ? 14 : 0)); assert.ok(Date.now() - t < 4000); await wait(200); assert.equal(phone.trip, kept); assert.equal(gps.on, 1); gps.push(at1(list[212], 14)); assert.equal(m.navRoad.get(), 'Menards North')
  }],
  ['directions: a text goes over them and they come back', async () => {
    phone.messages = [{ key: 'k40', who: 'Ann', app: 'Messages', text: 'Hi', when: 60, gone: false }]; await m.refresh(); assert.equal(at(), 'card'); phone.messages = []; await m.refresh(); assert.equal(at(), 'home'); assert.equal(m.navRoad.get(), 'Menards North')
  }],
  ['directions: go on by themselves when the phone app is slow', async () => {
    phone.up = false; for (let i = 0; i < 4; i++) await m.refresh(); assert.equal(m.navRoad.get(), 'Menards North'); assert.equal(m.peek.get(), ''); phone.up = true; await m.refresh(); assert.equal(m.navRoad.get(), 'Menards North')
  }],
  ['directions: arriving ends the trip and the top line comes back', async () => {
    trip.timing.again = 100; gps.push(at1({ x: 1590, y: 0, h: 90 }, 3)); assert.equal(m.navArrow.get(), '@nav-end.svg'); assert.equal(m.navRoad.get(), 'Menards North'); await until('over', () => !phone.trip && m.navRoad.get() === ''); await m.refresh(); assert.equal(m.homeLine.get(), m.cornerLine.get()); assert.equal(gps.on, 0, 'location is off again')
  }],
  ['directions: a missed turn finds a new way, once', async () => {
    trip.timing.every = 300; phone.log.length = 0; gps.at = at1({ x: 0, y: 700, h: 0 }, 14); phone.trip = { id: 90, name: 'Work', ...spot(1600, 0) }; await m.refresh(); gps.push(gps.at); await until('route', () => m.navRoad.get() === 'Oak St')
    const again = () => phone.log.filter(q => q.op === 'navRoute').length; assert.equal(again(), 1); await wait(320)
    const old = phone.route; phone.route = { line: pack([[0, 900], [0, 1500], [1600, 1500], [1600, 0]]), turns: [{ at: 1, arrow: 'right', road: 'North Ave' }, { at: 3, arrow: 'end', road: '' }] }
    for (let y = 714; y < 980; y += 14) { gps.push(at1({ x: 0, y, h: 0 }, 14)); await wait(40) }
    assert.equal(again(), 2); assert.equal(m.navRoad.get(), 'North Ave'); assert.equal(m.navDistance.get(), '0.3 mi'); phone.route = old
  }],
  ['directions: no route, the reason is shown and it tries again', async () => {
    phone.trip = undefined; await m.refresh(); assert.equal(m.navRoad.get(), ''); phone.routeFail = 'TomTom did not accept your key.'; phone.trip = { id: 91, name: 'Work', ...spot(1600, 0) }; await m.refresh(); gps.push(at1({ x: 0, y: 0, h: 0 }, 0)); await until('reason', () => m.navRoad.get() === 'TomTom did not accept your key.')
    phone.routeFail = ''; await wait(150); gps.push(at1({ x: 0, y: 0, h: 0 }, 0)); await until('route', () => m.navRoad.get() === 'Oak St')
  }],
  ['directions: turn the crown on the clock screen to end them', async () => {
    m.moveHighlight(1); assert.equal(at(), 'confirm'); assert.equal(m.confirmTitle.get(), 'End directions?'); m.moveHighlight(1); m.press(); assert.equal(at(), 'home'); assert.equal(m.navRoad.get(), 'Oak St', 'Cancel keeps them')
    m.moveHighlight(-1); await wait(750); m.press(); await until('ended', () => !phone.trip && at() === 'home'); assert.equal(m.navRoad.get(), ''); await m.refresh(); assert.equal(gps.on, 0)
  }],
  ['Claude: add a task needs Confirm', async () => {
    m.press(); m.press(); assert.equal(at(), 'dictate'); phone.ask = { state: 'done', answer: 'Add to your list: Bread', draft: { kind: 'add', id: '', name: 'Bread', text: 'Bread' } }
    await speak('add bread'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Add this to your tasks?'); assert.ok(!phone.tasks.some(t => t.title === 'Bread'))
    await wait(750); m.press(); await goesOn(); assert.ok(phone.tasks.some(t => t.title === 'Bread'))
  }],
  ['Claude: an appointment goes on the calendar only after Confirm', async () => {
    phone.log.length = 0; m.collapse(); m.press(); m.press()
    phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'event', id: '', name: 'Haircut', text: 'Haircut\nSat Jan 2, 8:00 AM', start: '2027-01-02T08:00', minutes: 60, both: false, urgent: false, calendar: 'appointments' } }
    await speak('haircut Saturday at 8 am'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Add to calendar (appointments)?'); assert.equal(m.confirmText.get(), 'Haircut\nSat Jan 2, 8:00 AM')
    assert.ok(!phone.log.some(q => q.op === 'eventAdd')); await wait(750); phone.eventFail = 'No calendar'; m.press(); await until('refusal', () => last() === 'No calendar'); assert.equal(at(), 'offer'); await wait(100)
    phone.eventFail = ''; m.press(); await goesOn(); const e = phone.log.filter(q => q.op === 'eventAdd')[1]; assert.equal(`${e.title} ${e.start} ${e.minutes} ${e.both}`, 'Haircut 2027-01-02T08:00 60 false')
  }],
  ['Claude: an urgent task, and making an old one urgent', async () => {
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'add', id: '', name: 'Call bank', text: 'Call bank (urgent)', due: '', urgent: true } }
    await speak('add call the bank, make it urgent'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmText.get(), 'Call bank (urgent)'); await wait(750); m.press(); await goesOn()
    assert.ok(phone.tasks.some(t => t.title === 'Call bank' && t.urgent)); phone.log.length = 0
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Change', draft: { kind: 'change', id: 'b', name: 'Milk', text: 'Milk (urgent)', due: '', urgent: true } }
    await speak('make milk urgent'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Change this task?'); await wait(750); m.press(); await goesOn(); assert.ok(phone.log.some(q => q.op === 'taskChange' && q.id === 'b' && q.urgent === true))
  }],
  ['Claude: the rough spot goes along to the phone app, with its age', async () => {
    m.collapse(); store.set('weatherPlace', JSON.stringify({ lat: 40.1, lon: -90, at: 1234 })); phone.log.length = 0; m.press(); m.press(); phone.ask = { state: 'done', answer: 'Sunny.' }; await speak('weather'); m.press(); await until('answer', () => said('Sunny.'))
    const a = phone.log.find(q => q.op === 'ask')!; assert.equal(`${a.lat} ${a.lon} ${a.placeAt}`, '40.1 -90 1234'); store.delete('weatherPlace'); m.collapse(); phone.log.length = 0
  }],
  ['Claude: cancel sends nothing', async () => {
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'Hi' } }
    await speak('text Sam hi'); m.press(); await until('offer', () => at() === 'offer'); await wait(750); go(2); assert.equal(at(), 'dash'); assert.ok(!phone.log.some(q => q.op === 'text'))
  }],
  ['Claude asks back: the mic opens by itself', async () => {
    m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'What do you want to say?' }
    await speak('text Sam'); m.press(); await until('answer', () => at() === 'answer'); await until('mic', () => at() === 'dictate'); await until('open', () => mic.open === 1); m.collapse()
  }],
  ['an answer: Done closes it, Ask more goes on, and nothing else is there', async () => {
    m.setScroll(pace(8), false); m.collapse(); m.reading.gapMs = 60000; m.press(); m.press(); phone.ask = { state: 'done', answer: 'It is 4.' }; await speak('two plus two'); m.press(); await until('answer', () => said('It is 4.')); m.press(); assert.equal(at(), 'answer', 'a second press right behind the first does not close it')
    assert.equal(m.rings.answer.length, 2); assert.equal(m.rings.answer[0].get(), m.GREEN); await wait(750); m.moveHighlight(1); assert.equal(m.rings.answer[1].get(), m.GREEN); m.press(); assert.equal(at(), 'dictate'); m.collapse(); m.press(); m.press(); await speak('again'); m.press(); await until('answer', () => said('It is 4.')); await wait(750); m.press(); assert.equal(at(), 'home'); m.reading.gapMs = 0
  }],
  ['an answer writes itself out at the scroll speed, and moves up once the box is full', async () => {
    m.collapse(); m.setScroll(pace(2), false); m.reading.hurry = 1; m.reading.gapMs = 1000; const A = 'The snow starts around noon and gets heavier by four, so leave early and take the highway instead of the back roads, which are plowed last. Bring the good shovel.'
    m.press(); m.press(); phone.ask = { state: 'done', answer: A }; await speak('snow'); scrolls.length = 0; const seen: Array<[number, number, number]> = []; m.press(); await until('first word', () => m.ansText.get() === 'The snow' || m.ansText.get() === 'The snow starts'); const t = Date.now(); m.orbTick(); assert.equal(h.moodNow(), 'speaking')
    await until('all of it', () => { const now = m.ansText.get(); const n = now.split(' ').length; if (at() === 'answer' && seen[seen.length - 1]?.[0] !== n) { assert.ok(`${A} Anything else?`.startsWith(now), now); seen.push([n, Date.now() - t, scrolls.length]) } return m.ansText.get() === `${A} Anything else?` })
    const took = Date.now() - t; assert.equal(m.scrollLabel.get(), 'Reading speed: 260 words a minute'); const due = `${A} Anything else?`.length / 6 / 260 * 60000; assert.ok(Math.abs(took - due) < due * 0.2, `${took} ms for ${due}`); assert.ok(seen.length > 20 && Math.max(...seen.slice(1).map((x, i) => x[0] - seen[i][0])) <= 4, 'a few words at a time')
    const moved = seen.find(x => x[2] > 1)!; assert.ok(moved[0] >= 10 && moved[0] < 22, `moves from word ${moved[0]}`); const steps = scrolls.filter(x => !Number.isNaN(x)); assert.ok(steps.length > 15 && Math.max(...steps) < 13, 'in small steps')
    assert.equal(at(), 'answer'); const end = Date.now(); await until('mic', () => at() === 'dictate', 3000); const gap = Date.now() - end; assert.ok(gap > 800 && gap < 1600, `${gap} ms`); m.collapse(); m.reading.hurry = 1000; m.reading.gapMs = 0; m.setScroll(pace(8), false)
  }],
  ['no voice control: back and forth, straight to directions, until "no, that is all"', async () => {
    m.collapse(); phone.trip = undefined; await m.refresh(); phone.log.length = 0; const asks = () => phone.log.filter(q => q.op === 'ask'); const reply = async (words: string) => { await until('mic', () => at() === 'dictate' && mic.open === 1); phone.heard = words }
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Which one?' }; await speak('I need to go to the grocery store'); m.press(); await until('asks back', () => m.dictText.get() === 'Which one?' || asks().length === 1); assert.equal(asks()[0].fresh, true)
    phone.route = { line: pack(road), turns: [{ at: 1, arrow: 'right', road: 'Oak St' }, { at: road.length - 1, arrow: 'end', road: '' }] }; gps.at = at1({ x: 0, y: 0, h: 0 }, 0)
    phone.places = [{ name: 'Piggly Wiggly', address: '7600 30th Ave', ...spot(1600, 0), meters: 5000 }]; phone.ask = { state: 'done', answer: 'Directions', draft: { kind: 'go', id: '', name: 'Piggly Wiggly', text: 'x' } }; await reply('the Piggly Wiggly in Kenosha on 30th'); await until('asked', () => asks().length === 2); assert.equal(asks()[1].fresh, false, 'no press needed, the same conversation')
    await until('on the way', () => phone.trip !== undefined); await until('said so', () => said('Routing you to Piggly Wiggly, 7600 30th Ave.')); await reply("No, that's all."); await until('over', () => at() === 'home'); assert.equal(asks().length, 2); await m.refresh(); assert.ok(phone.trip)
    // Nothing said: with directions on, the turns come back; otherwise the answer stays.
    phone.ask = { state: 'done', answer: 'It is 4.' }; m.press(); m.press(); await speak('two plus two'); mic.auto = false; m.press(); await until('mic', () => at() === 'dictate' && mic.open === 1); await until('back to the turns', () => at() === 'home', 11000); phone.trip = undefined; await m.refresh(); await m.refresh(); mic.auto = true
  }],
  ['no key: the reason is shown', async () => {
    m.press(); m.press(); phone.ask = { state: 'error', answer: 'Claude needs your key.' }; await speak('hello there'); m.press()
    await until('reason', () => said('Claude needs your key.')); m.collapse()
  }],
  ['new text and call from People', async () => {
    m.press(); m.run('dash', 4); assert.equal(m.peopleText.get(), 'Sam'); go(1); await wait(750); m.press(); await until('dialled', () => phone.log.some(q => q.op === 'dial' && q.id === '7'))
    m.press(); m.run('dash', 4); m.press(); await speak('See you at 5'); m.press(); await until('texted', () => phone.log.some(q => q.op === 'text' && q.text === 'See you at 5'))
  }],
  ['a ringing call takes the screen, Ignore clears it', async () => {
    m.collapse(); phone.call = { ...phone.call, ringing: true, who: 'Dad', since: 9 }; await m.refresh(); assert.equal(at(), 'call'); m.press(); assert.equal(at(), 'home'); await m.refresh(); assert.equal(at(), 'home'); phone.call.ringing = false
  }],
  ['a change on the phone is pushed', async () => { const v = await waitChange(-1); const p = waitChange(v); await wait(100); changed(); assert.equal(await p, v + 1) }],
  ['phone app closed: said after three misses, then recovers', async () => {
    phone.up = false; await m.refresh(); assert.doesNotMatch(m.peek.get(), /not reachable/); await m.refresh(); await m.refresh(); assert.match(m.peek.get(), /not reachable/)
    phone.up = true; await m.refresh(); assert.equal(m.peek.get(), '')
  }],
  ['voice: what counts as "Hey Claude"', async () => {
    const yes: Array<[string, string]> = [['Hey Claude', ''], ['hey cloud', ''], ['Hey, Claude. Texts', 'Texts'], ['OK Claude, what is 2 plus 2?', 'what is 2 plus 2?'], ['a Claude tomorrow', 'tomorrow'], ['Hey Claude take me to Menards', 'take me to Menards'], ['um hey Claude, close', 'close'], ['and I told him hey Claude, tomorrow', 'tomorrow']]
    for (const [t, rest] of yes) assert.equal(voice.afterWake(t), rest, t)
    for (const t of ['', 'claude is great', 'a quad of them', 'hey you', 'he called me yesterday', 'okay cool', 'hey Claudette hi']) assert.equal(voice.afterWake(t), undefined, t)
  }],
  ['voice: wake words of your own', async () => {
    for (const bad of ['abc', 'ok', 'send it', 'Tomorrow', 'next one', 'there', 'one two three four five six']) assert.notEqual(await voice.saveWake(bad), '', bad)
    assert.equal(voice.wakeName(), 'Hey Claude', 'a bad one changes nothing')
    const check = (t: string, rest: string | undefined) => assert.equal(voice.afterWake(t), rest, `"${t}" with ${voice.wakeName()}`)
    assert.equal(await voice.saveWake('  Jarvis '), ''); assert.equal(voice.wakeText.get(), 'Jarvis'); assert.equal(store.get('wake'), 'Jarvis'); assert.match(voice.voiceHelp.get(), /^Say "Jarvis"/)
    check('Jarvis', ''); check('Jervis, open texts', 'open texts'); check('Hey Jarvis what time is it?', 'what time is it?'); check('Hey Claude texts', undefined); check('I like Jarvis', undefined); check('hey Travis texts', 'texts'); check('hey service', ''); check('so then I said hey Jarvis tasks', 'tasks'); check('Travis called', undefined); check('hey Charles', undefined); check('hey guys', undefined); check('hey Jeff', undefined); check('harvest the corn', undefined); check('', undefined)
    assert.equal(await voice.saveWake('Yo Glasses'), ''); check('yo glasses tomorrow', 'tomorrow'); check('Yoglasses close', 'close'); check('your glasses are nice', undefined); check('glasses', undefined)
    assert.equal(await voice.saveWake('R2-D2'), ''); check('R2 D2 texts', 'texts'); check('r2d2', '')
    assert.equal(await voice.saveWake('Okay Computer'), ''); check('OK computer call Sam', 'call Sam'); await voice.loadVoice(); assert.equal(voice.wakeName(), 'Okay Computer')
    assert.equal(await voice.saveWake('  '), ''); assert.equal(voice.wakeText.get(), 'Hey Claude'); check('Hey Claude texts', 'texts'); assert.equal(store.get('wake'), '')
  }],
  ['voice: taught how this phone hears the wake words', async () => {
    await voice.saveWake('Jarvis'); voice.teach(); assert.match(voice.teachLine.get(), /on first/); mic.auto = false; await voice.setVoice(true); await until('ear', () => mic.open === 1); voice.teach(); assert.match(voice.teachLine.get(), /1 of 5/)
    assert.equal(voice.afterWake('chavez tomorrow'), undefined); for (const t of ['Jarvis', 'Chavez', 'yes', 'jar of this', 'Jarvis']) { await wait(900); const was = voice.teachLine.get(); phone.heard = t; mic.talk(500); await until('next', () => voice.teachLine.get() !== was, 4000); assert.equal(at(), 'home') }
    assert.match(voice.teachLine.get(), /understood 2 of 5 before, and 4 of 5 now/); assert.equal(voice.afterWake('Chavez, tomorrow'), 'tomorrow'); assert.equal(voice.afterWake('jar of this'), ''); assert.equal(voice.afterWake('yes'), undefined, 'an everyday word is never taken for it')
    await voice.loadVoice(); assert.equal(voice.afterWake('chavez'), ''); await voice.saveWake(''); assert.equal(voice.afterWake('chavez'), undefined, 'new wake words start afresh'); await voice.setVoice(false); await until('shut', () => mic.open === 0); mic.auto = true; m.collapse(); await until('message gone', () => m.hintOn.get() === 0, 5000)
  }],
  ['voice: whatever a button says, saying it works', async () => {
    const src = fs.readFileSync('src/GlassesScene.ts', 'utf8'); const keys = [...src.matchAll(/(?:Key|Opt)\('(\w+)', (\d), ('[^']+'|\w+)/g)]; assert.ok(keys.length > 30)
    const states: Record<string, string[]> = { nextLabel: ['Next', 'More'], useLabel: ['Send', 'Add', 'Ask', 'Done'], offerAgain: ['Retry', 'Next'] }
    for (const [, screen, n, label] of keys) for (const word of label.startsWith("'") ? [label.slice(1, -1)] : states[label] ?? []) assert.ok(voice.command(word, screen as never), `"${word}" on ${screen} ${n}`)
    const yes = (label: string, title = 'x?') => (t: string) => { m.confirmYes.set(label); m.confirmTitle.set(title); return voice.yesTo(t).yes }
    for (const label of ['End', 'Send', 'Call', 'Complete', 'Confirm']) for (const t of [label, `${label} it`, `yes ${label}`, `${label} ${label} ${label}`, 'yes', 'confirm', `${label} please`]) assert.ok(yes(label)(t), `"${t}" with ${label}`)
    for (const t of ['and', 'and and and', 'yes end the navigation', 'yes and navigation', 'end navigation', 'exit', 'stop navigation', 'ended', 'and it']) assert.ok(yes('End')(t), t)
    for (const t of ['cancel', 'no', 'and then we went home', 'never mind', 'in the morning', 'retry']) assert.ok(!yes('End')(t), t); assert.ok(yes('Send')('sent')); assert.ok(!yes('Send')('and')); assert.ok(!yes('Confirm')('and')); m.confirmYes.set('Send')
  }],
  ['voice: "end navigation", heard as "and navigation", then "end", heard as "and"', async () => {
    mic.auto = false; await voice.setVoice(true); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); const talk = async (words: string) => { await wait(900); phone.heard = words; mic.talk(600); await wait(2300) }
    for (const ends of ['and', 'Yes', 'yes, end the navigation', 'stop']) {
      phone.trip = { id: 200 + ends.length, name: 'Work', lat: 42.01, lon: -88 }; await m.refresh(); phone.log.length = 0; await talk('Hey Claude and navigation'); assert.ok(at() === 'confirm' || at() === 'offer'); assert.equal(m.confirmTitle.get(), 'End directions?'); assert.ok(!phone.log.some(q => q.op === 'ask'), 'no need to ask Claude')
      await talk(ends); await until(`ended with "${ends}"`, () => !phone.trip && at() === 'home', 3000); await m.refresh()
    }
    // By way of Claude, with something unclear first: it says what it is waiting for.
    phone.trip = { id: 300, name: 'Work', lat: 42.01, lon: -88 }; await m.refresh(); phone.ask = { state: 'done', answer: 'End?', draft: { kind: 'stop', id: '', name: 'Work', text: '' } }; await talk('Hey Claude please get me out of this route'); await until('offer', () => at() === 'offer'); await talk('banana'); assert.equal(m.hint.get(), 'Not done yet. Say "End" or "Cancel".'); assert.ok(phone.trip); await talk('and'); await until('ended', () => !phone.trip, 3000); await m.refresh()
    await voice.setVoice(false); await until('shut', () => mic.open === 0); mic.auto = true; m.collapse(); await until('message gone', () => m.hintOn.get() === 0, 6000)
  }],
  ['voice: buttons are whole sentences, never words in passing', async () => {
    m.collapse(); await m.refresh()
    for (const [t, r] of [['Send it.', 'offer'], ['Yes', 'offer'], ['cancel', 'offer'], ['next', 'offer'], ['try again', 'dictate'], ['Reply', 'card'], ['ignore', 'card'], ['reply on my way', 'card'], ['open my texts', 'dash'], ['tomorrow please', 'dash'], ['call Sam', 'dash'], ['close', 'answer'], ['mark it done', 'tasks'], ['decline', 'call'], ['end directions', 'answer']] as const) assert.ok(voice.command(t, r), `${t} on ${r}`)
    for (const [t, r] of [['yes I think we should send it tomorrow', 'offer'], ['did you send the email', 'offer'], ['yes', 'card'], ['send it', 'card'], ['call Bob', 'dash'], ['close', 'home'], ['no way that is great', 'offer'], ['I will reply later', 'card'], ['today was a good day', 'dash']] as const) assert.equal(voice.command(t, r), undefined, `${t} on ${r}`)
  }],
  ['voice: off, the mic stays shut', async () => { await wait(700); assert.equal(mic.open, 0); assert.equal(m.hintOn.get(), 0); assert.equal(voice.micDot.get(), 0) }],
  ['voice: on, hands free from one end to the other', async () => {
    mic.auto = false; phone.messages = []; phone.log.length = 0; phone.local.length = 0; voice.toggleVoice(); await until('ear', () => mic.open === 1); await until('dot', () => voice.micDot.get() > 0)
    const talk = async (words: string, ms = 700) => { await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(350); phone.heard = words; mic.talk(ms); await wait(ms + 1500) }
    await talk('and then we went to the store'); assert.equal(at(), 'home'); assert.ok(phone.lives > 0 && phone.local.length === 0, 'worked out live, on the phone only'); assert.ok(!phone.log.some(q => q.op === 'ask'), 'nothing goes to Claude')
    await talk('texts'); assert.equal(at(), 'home', 'needs Hey Claude on the clock screen'); await voice.saveWake('Jarvis'); await talk('Hey Claude, tomorrow'); assert.equal(at(), 'home'); await talk('Jarvis, tomorrow'); assert.equal(at(), 'calendar'); assert.equal(phone.expect, 'Jarvis'); await talk('close'); await voice.saveWake('')
    await talk('Hey Claude, tomorrow'); assert.equal(at(), 'calendar'); assert.match(m.calTitle.get(), /^Tomorrow/)
    await talk('back'); assert.equal(at(), 'dash'); await talk('tasks'); assert.equal(at(), 'tasks'); await talk('close'); assert.equal(at(), 'home')
    phone.messages = [{ key: 'v1', who: 'Ann', app: 'Messages', text: 'Where are you?', when: 90, gone: false }]; await m.refresh(); assert.equal(at(), 'card')
    await talk('lovely weather today'); assert.equal(at(), 'card'); await talk('reply on my way'); assert.equal(at(), 'offer'); assert.equal(m.confirmText.get(), 'On my way'); assert.ok(!phone.log.some(q => q.op === 'reply'), 'not sent yet')
    await talk('send it'); await until('sent', () => phone.log.some(q => q.op === 'reply' && q.text === 'On my way')); assert.equal(at(), 'home'); assert.equal(m.hint.get(), 'Sent to Ann'); assert.equal(m.hintOn.get(), 1)
  }],
  ['voice: a question goes to Claude, and what it offers waits for a yes', async () => {
    phone.log.length = 0; const talk = async (words: string, ms = 700) => { await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(350); phone.heard = words; mic.talk(ms); await wait(ms + 2600) }
    phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'add', id: '', name: 'Eggs', text: 'Eggs' } }
    await talk('Hey Claude, add eggs to my list', 1800); await until('offer', () => at() === 'offer'); assert.equal(phone.log.filter(q => q.op === 'ask').length, 1); assert.equal(phone.log.find(q => q.op === 'ask')!.q, 'add eggs to my list'); assert.ok(!phone.log.some(q => q.op === 'taskAdd'))
    await wait(700); await talk('yes'); await until('added', () => phone.log.some(q => q.op === 'taskAdd' && q.title === 'Eggs')); await until('goes on', () => said('Added. Anything else?')); await talk('no thanks'); assert.equal(at(), 'home')
    // "Hey Claude" alone opens the listening screen, and the same open mic takes the question.
    phone.ask = { state: 'done', answer: 'It is 4.' }; await talk('Hey Claude'); assert.equal(at(), 'dictate'); assert.equal(m.dictStatus.get(), 'Listening…'); const opens = phone.lives
    phone.heard = 'two plus two'; mic.talk(900); await until('live words', () => m.dictText.get() === 'two plus two', 1200); await until('answer', () => said('It is 4.'), 5000); assert.equal(phone.lives, opens + 1)
    assert.equal(phone.log.filter(q => q.op === 'ask').pop()!.q, 'two plus two'); await talk('close'); assert.equal(at(), 'home')
  }],
  ['voice: quick. The screen is up while the words are still being said', async () => {
    const quiet = async () => { m.collapse(); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0 && voice.micDot.get() < 1); await wait(700) }
    await quiet(); phone.heard = 'Hey Claude what is the capital of France'; phone.ask = { state: 'done', answer: 'Paris.' }; let t = Date.now(); mic.talk(2500); await until('listening screen', () => at() === 'dictate', 1500); const up = Date.now() - t; assert.ok(up < 1000, `up after ${up} ms`); await until('the words', () => m.dictText.get() === 'what is the capital of France', 600)
    await until('answer', () => said('Paris.'), 6000); const answered = Date.now() - t - 2500; await quiet()
    phone.heard = 'Hey Claude tomorrow'; t = Date.now(); mic.talk(700); await until('calendar', () => at() === 'calendar', 3000); const card = Date.now() - t - 700
    await until('quiet', () => voice.micDot.get() < 1); await wait(300); phone.heard = 'go back'; t = Date.now(); mic.talk(600); await until('back', () => at() === 'dash', 2500); const back = Date.now() - t - 600
    console.log(`        wake words to screen ${up} ms; after the last word: command ${card} ms, button ${back} ms, question to answer ${answered} ms (without the phone's and Claude's own time)`)
    // Nothing said: it goes away by itself. Not for us: let go early.
    voice.pace.waitMs = 900; await quiet(); phone.heard = 'Hey Claude'; mic.talk(500); await until('up', () => at() === 'dictate'); await until('gone', () => at() === 'home', 4000); voice.pace.waitMs = 7000
    voice.pace.giveUpMs = 700; await wait(800); const d = phone.drops; phone.heard = 'so anyway he told me about it'; mic.talk(2000); await until('let go', () => phone.drops > d, 2500); assert.equal(at(), 'home'); await wait(1500); voice.pace.giveUpMs = 3500
    // Trailing off is not the end.
    await quiet(); phone.log.length = 0; phone.heard = 'Hey Claude remind me to'; mic.talk(900); await wait(900 + 1300); assert.ok(!phone.log.some(q => q.op === 'ask'), 'still waiting'); m.collapse(); await wait(1200)
    // A press on Done ends it at once; Cancel drops it.
    await quiet(); phone.heard = 'Hey Claude how tall is Everest'; mic.talk(3000); await until('up', () => at() === 'dictate'); m.press(); await until('asked', () => phone.log.some(q => q.op === 'ask' && /Everest/.test(String(q.q))), 1500); await wait(2500); await quiet()
  }],
  ['voice: a conversation goes back and forth until "that is all"', async () => {
    phone.log.length = 0; const talk = async (words: string, ms = 700) => { await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(350); phone.heard = words; mic.talk(ms); await wait(ms + 900 + (at() === 'answer' || at() === 'offer' ? 1300 : 600)) }
    const asks = () => phone.log.filter(q => q.op === 'ask'); const answered = (t: string) => until(t, () => said(t))
    phone.ask = { state: 'done', answer: 'What town are you in? I can look it up.' }; await talk('Hey Claude, what is the weather like today'); await answered('What town are you in? I can look it up.'); assert.equal(at(), 'answer'); await until('mic back', () => /that is all/.test(m.ansTitle.get()), 2000); assert.equal(asks()[0].fresh, true)
    phone.ask = { state: 'done', answer: 'Sunny and 31.' }; await talk('Springfield'); await answered('Sunny and 31.'); assert.equal(asks().length, 2); assert.equal(asks()[1].q, 'Springfield'); assert.equal(asks()[1].fresh, false, 'the same conversation'); assert.equal(at(), 'answer')
    await talk('okay cool'); assert.equal(asks().length, 2, 'a nod is not a question'); assert.equal(at(), 'answer', 'and does not end it'); phone.ask = { state: 'done', answer: 'Which day?' }; await talk('and is it going to snow'); await answered('Which day?')
    phone.ask = { state: 'done', answer: 'No snow.' }; await talk('tomorrow'); await answered('No snow.'); assert.equal(asks()[3].q, 'tomorrow', 'an answer, not a command')
    phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'See you at 6' } }; await talk('text Sam that I will see him at six'); await until('offer', () => at() === 'offer')
    phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'See you at 7' } }; await talk('actually make it seven instead'); await until('changed', () => at() === 'offer' && m.confirmText.get() === 'See you at 7'); assert.ok(!phone.log.some(q => q.op === 'text'), 'nothing sent yet')
    await talk('send it'); await answered('Sent to Sam. Anything else?'); assert.equal(phone.log.filter(q => q.op === 'text').length, 1); assert.equal(phone.log.find(q => q.op === 'text')!.text, 'See you at 7')
    const n = asks().length; await talk('That is all.'); assert.equal(at(), 'home'); await talk('so what do you want for lunch'); assert.equal(asks().length, n, 'nothing more goes to Claude'); assert.equal(at(), 'home')
    for (const t of ["That's all", 'okay that is all thank you', "no that's it", 'nothing else', "I'm done", 'thanks that will be all', 'Thank you.', 'thanks', 'perfect, thank you so much', 'thank you Claude', 'got it thanks', 'that will do', "we're good", 'all set', 'goodbye', 'Good night', 'talk to you later', 'no more questions', 'I appreciate it', 'no thanks']) assert.ok(voice.isAll(t), t); for (const t of ['is that all you know', 'that is all wrong', 'all of it', 'I am done at five', 'okay', 'cool', 'got it', 'thank you for telling him', 'thanks to the snow', 'tell Sam thank you', 'good', 'no']) assert.ok(!voice.isAll(t), t)
  }],
  ['voice: every natural yes puts it on the calendar, and nothing is dropped quietly', async () => {
    const offer = async () => { m.collapse(); phone.log.length = 0; phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'event', id: '', name: 'Dentist', text: 'Dentist\nSat Jan 2, 3:00 PM', start: '2027-01-02T15:00', minutes: 60, both: false, urgent: false, calendar: 'appointments' } }; voice.heard('Hey Claude dentist Saturday at 3', { at: Date.now() }); await until('offer', () => at() === 'offer'); await wait(720) }
    const added = () => phone.log.some(q => q.op === 'eventAdd' && q.title === 'Dentist')
    for (const [t, ends] of [['yes', 0], ['yes add it', 0], ['Yeah, add it to my calendar.', 0], ['okay add it', 0], ['perfect', 0], ['looks good', 0], ["yes that's right", 0], ['put it on there', 0], ['yes please', 0], ['go ahead', 0], ['yes thank you', 1], ["yes, that's all", 1], ['perfect, thank you', 1]] as const) {
      await offer(); voice.heard(t, { at: Date.now() }); await until(`added after "${t}"`, added, 3000)
      if (ends) { await until('home', () => at() === 'home'); assert.equal(m.hint.get(), 'On your appointments calendar') } else await until('goes on', () => said('On your appointments calendar. Anything else?'))
    }
    for (const t of ['thank you', 'that is all']) { await offer(); voice.heard(t, { at: Date.now() }); await wait(100); assert.equal(at(), 'offer', 'still waiting'); assert.match(m.hint.get(), /Not done yet/); assert.ok(!added()) }
    voice.heard('no', { at: Date.now() }); await wait(50); assert.ok(said('Cancelled. Anything else?')); assert.ok(!added())
    // A text to someone takes a clear yes.
    phone.ask = { state: 'done', answer: 'Draft', draft: { kind: 'text', id: '7', name: 'Sam', text: 'Hi' } }; voice.heard('Hey Claude text Sam hi', { at: Date.now() }); await until('offer', () => at() === 'offer'); await wait(720)
    for (const t of ['perfect', 'okay', 'okay thank you']) { voice.heard(t, { at: Date.now() }); await wait(60); assert.ok(!phone.log.some(q => q.op === 'text'), t) }
    voice.heard('yes send it', { at: Date.now() }); await until('sent', () => phone.log.some(q => q.op === 'text')); m.collapse()
  }],
  ['words show up while you talk, in a reply and in a conversation', async () => {
    await voice.setVoice(false); await until('shut', () => mic.open === 0); m.collapse(); phone.messages = [{ key: 'w1', who: 'Ann', app: 'Messages', text: 'When?', when: 95, gone: false }]; await m.refresh(); assert.equal(at(), 'card')
    phone.heard = 'I am leaving right now'; m.press(); await until('ready', () => /Speak now/.test(m.dictText.get())); mic.talk(2500); await until('words', () => m.dictText.get() === 'I am leaving right now', 2000); assert.equal(at(), 'dictate'); assert.equal(m.useLabel.get(), 'Done', 'still listening')
    phone.heard = 'I am leaving right now. See you at 6.'; await until('the full words at the end', () => m.useLabel.get() === 'Send' && m.dictText.get() === phone.heard, 12000); m.collapse(); phone.messages = []; await m.refresh()
    await voice.setVoice(true); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); phone.ask = { state: 'done', answer: 'Sunny.' }; voice.heard('Hey Claude weather', { at: Date.now() }); await until('answer', () => said('Sunny.')); await wait(400)
    phone.heard = 'okay cool'; mic.talk(1500); await until('in the title', () => m.ansTitle.get() === '“okay cool”', 1500); await until('title back', () => /that is all/.test(m.ansTitle.get()), 4000); assert.ok(said('Sunny.'), 'the answer never left'); m.collapse(); await wait(900)
  }],
  ['reading the answer out to someone is not a question; cancel still works', async () => {
    m.collapse(); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0 && voice.micDot.get() < 1); phone.log.length = 0; const asks = () => phone.log.filter(q => q.op === 'ask').length; const A = 'It is 31 and sunny today, with a little snow tonight after nine.'
    phone.ask = { state: 'done', answer: A }; voice.heard('Hey Claude weather', { at: Date.now() }); await until('answer', () => said(A)); await wait(500)
    for (const t of ['it is 31 and sunny today', 'sunny today with a little snow tonight']) { phone.heard = t; mic.talk(900); await wait(3000); assert.equal(asks(), 1, t); assert.ok(said(A)); assert.match(m.ansTitle.get(), /that is all/) }
    assert.ok(!voice.isEcho('what about tonight after nine', Date.now())); assert.ok(!voice.isEcho('is it sunny today with snow', Date.now())); assert.ok(!voice.isEcho('cancel', Date.now()))
    phone.ask = { state: 'done', answer: '[not for me]' }; phone.heard = 'yeah so bring your big coat buddy'; mic.talk(900); await until('asked', () => asks() === 2, 4000); await until('back', () => said(A)); phone.heard = 'cancel'; await wait(400); mic.talk(500); await until('home', () => at() === 'home', 3000)
  }],
  ['voice: the mic is off while an answer is read from the lens, and the crown stops it', async () => {
    m.collapse(); m.reading.gapMs = 1000; m.reading.hurry = 4; m.setScroll(pace(8), false); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); phone.log.length = 0; const asks = () => phone.log.filter(q => q.op === 'ask').length; const A = 'It is 31 and sunny today, with a little snow tonight after nine.'
    // Also while it is thinking; a press then drops the question.
    phone.ask = { state: 'busy', answer: '' }; await wait(500); phone.heard = 'Hey Claude weather'; mic.talk(900); await until('thinking', () => at() === 'answer' && asks() === 1); await until('off', () => mic.open === 0, 1000); await wait(750); go(0); assert.equal(at(), 'home'); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0)
    phone.ask = { state: 'done', answer: A }; await wait(500); phone.heard = 'Hey Claude weather'; mic.talk(900); await until('writing', () => /^It is/.test(m.ansText.get())); await until('off', () => mic.open === 0, 1000); assert.match(m.ansTitle.get(), /mic off/); await until('answer', () => said(A)); const t = Date.now(); phone.heard = 'hey it says 31 and sunny what do you think'; mic.talk(1200)
    await until('back', () => mic.open === 1 && voice.micDot.get() > 0, 8000); const took = Date.now() - t; assert.ok(took > 900 && took < 2200, `${took} ms`); assert.match(m.ansTitle.get(), /that is all/); await wait(500); assert.equal(asks(), 2, 'nothing said meanwhile counts'); assert.ok(said(A))
    await wait(500); phone.heard = 'that is all'; mic.talk(700); await until('home', () => at() === 'home', 3000); m.reading.gapMs = 0; m.reading.hurry = 1000
  }],
  ['voice: still caught after a lot of other talk', async () => {
    await until('ear', () => mic.open === 1 && voice.micDot.get() < 1); await wait(600); voice.pace.giveUpMs = 700; phone.heard = 'and then the other guy said that we could'; mic.talk(4500); await wait(2500); assert.equal(at(), 'home'); phone.heard = 'we could hey Claude tomorrow'; await until('calendar', () => at() === 'calendar', 5000); voice.pace.giveUpMs = 5000; m.collapse(); await wait(900)
  }],
  ['talking back: reads answers, stops when you speak, and never hears itself', async () => {
    const quiet = async () => { m.collapse(); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0 && voice.micDot.get() < 1); await wait(500) }
    await quiet(); phone.said.length = 0; phone.talks = true; phone.sayMs = 2500; phone.log.length = 0; const asks = () => phone.log.filter(q => q.op === 'ask').length
    phone.ask = { state: 'done', answer: 'You have the dentist at three and then dinner with Sam at six.' }; voice.heard('Hey Claude what is on today', { at: Date.now() }); await until('said', () => phone.said.length === 1); assert.equal(phone.said[0], 'You have the dentist at three and then dinner with Sam at six. Anything else?'); const n = asks()
    // The mic is off while it talks, so neither its own voice nor anyone else's gets in, and on again after.
    await until('mic off', () => mic.open === 0 && voice.micDot.get() === 0, 1500); assert.match(m.ansTitle.get(), /mic off/); phone.hushes = 0; phone.heard = 'never mind what about tomorrow'; mic.talk(900); await wait(1200); assert.equal(asks(), n); assert.equal(phone.hushes, 0); await until('mic back', () => mic.open === 1 && voice.micDot.get() > 0, 4000); assert.match(m.ansTitle.get(), /that is all/); assert.equal(asks(), n, 'nothing said meanwhile comes through later')
    // Done stops it and closes.
    phone.ask = { state: 'done', answer: 'It is at the office on Main Street.' }; phone.sayMs = 60000; await wait(500); phone.heard = 'where is it'; mic.talk(900); await until('said', () => phone.said.length === 2); await until('mic off', () => mic.open === 0); await wait(750); go(0); await until('told to stop', () => phone.hushes === 1, 1000); assert.equal(at(), 'home'); await until('mic back', () => mic.open === 1 && voice.micDot.get() > 0, 1500); phone.ask = { state: 'done', answer: 'Cold.' }; phone.sayMs = 200; await wait(400); phone.heard = 'Hey Claude how cold is it'; mic.talk(900); await until('said', () => phone.said.includes('Cold. Anything else?')); assert.equal(asks(), n + 2)
    // Something waiting for a yes is read out, and so is what came of it.
    phone.sayMs = 200; await wait(300); phone.ask = { state: 'done', answer: 'Add', draft: { kind: 'add', id: '', name: 'Eggs', text: 'Eggs' } }; voice.heard('add eggs to my list', { at: Date.now() }); await until('offer', () => at() === 'offer'); await wait(800); assert.match(phone.said[phone.said.length - 1], /Eggs/); voice.heard('yes', { at: Date.now() }); await until('said', () => phone.said.includes('Added. Anything else?'))
    // "That is all" ends the talking too.
    phone.sayMs = 5000; phone.ask = { state: 'done', answer: 'A long story about the weather.' }; voice.heard('tell me about the weather', { at: Date.now() }); await until('said', () => phone.said.includes('A long story about the weather. Anything else?')); const h = phone.hushes; await wait(50); voice.heard('that is all', { at: Date.now() }); await until('hushed', () => phone.hushes > h); assert.equal(at(), 'home'); phone.talks = false; await wait(300)
  }],
  ['voice: dictating takes the mic over cleanly, however quickly', async () => {
    for (const gap of [0, 5, 40, 320]) {
      await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); m.press(); await wait(gap); m.press(); await until('ready', () => /Speak now/.test(m.dictText.get())); assert.equal(mic.open, 1); await wait(500); assert.equal(mic.open, 1, `the mic stays open after ${gap} ms`); m.collapse()
    }
    await until('ear again', () => mic.open === 1 && voice.micDot.get() > 0)
  }],
  ['voice: words begun before the question was up do not answer it', async () => {
    m.press(); m.run('dash', 5); m.run('tasks', 2); assert.equal(at(), 'confirm'); voice.heard('yes', { at: Date.now() - 5000 }); await wait(100); assert.equal(at(), 'confirm'); voice.heard('no', { at: Date.now() + 1 }); assert.equal(at(), 'tasks'); m.collapse()
  }],
  ['voice: a mic that will not open is tried again; a phone that cannot do it says so', async () => {
    voice.pace.retryMs = 200; mic.fail = 'busy'; await voice.setVoice(false); assert.equal(mic.open, 0); void voice.setVoice(true); await until('reason', () => /busy/.test(voice.voiceStatus.get())); mic.fail = ''; await until('ear', () => mic.open === 1)
    phone.hearFail = 'on-device recognizer: not on this phone'; await wait(400); mic.talk(700); await until('told', () => /by itself yet/.test(voice.voiceStatus.get())); await until('shut', () => mic.open === 0); phone.hearFail = ''
    await voice.setVoice(true); await until('ear', () => mic.open === 1); await wait(400); phone.heard = 'Hey Claude turn off voice control'; mic.talk(900); await until('off', () => voice.voiceLabel.get() === 'Voice control: off'); await until('shut', () => mic.open === 0); assert.equal(store.get('voice'), false); mic.auto = true
  }],
  ['fast: a dictated reply is up at once, and the neat version takes its place', async () => {
    await voice.setVoice(false); m.collapse(); const msg = { key: 'f1', who: 'Ann', app: 'Messages', text: 'When?', when: 300, gone: false }; phone.messages = [msg]; await m.refresh(); assert.equal(at(), 'card'); mic.auto = false; phone.local.length = 0; phone.log.length = 0
    phone.heard = 'i will be there at five thirty'; phone.tidied = 'I will be there at 5:30.'; phone.tidyMs = 900; m.press(); await until('ready', () => /Speak now/.test(m.dictText.get())); mic.talk(1200); await until('live', () => m.dictText.get() === phone.heard, 2500); await wait(300); m.press(); const t = Date.now()
    await until('up', () => m.useLabel.get() === 'Send' && m.dictText.get() === phone.heard, 2000); const took = Date.now() - t; assert.ok(took < 400, `${took} ms`); assert.equal(phone.local.length, 0, 'not transcribed a second time'); await until('neat', () => m.dictText.get() === 'I will be there at 5:30.', 2000); assert.equal(m.useLabel.get(), 'Send')
    await wait(750); m.press(); await until('sent', () => phone.log.some(q => q.op === 'reply')); assert.equal(phone.log.find(q => q.op === 'reply')!.text, 'I will be there at 5:30.'); console.log(`        Done to words on the lens: ${took} ms`)
    // Sent before the neat version came: what was on screen goes, and nothing is changed after.
    phone.messages = [{ ...msg, key: 'f2', when: 301 }]; await m.refresh(); phone.log.length = 0; phone.tidyMs = 3000; m.press(); await until('ready', () => /Speak now/.test(m.dictText.get())); mic.talk(900); await wait(1300); m.press(); await until('up', () => m.useLabel.get() === 'Send'); await wait(750); m.press(); await until('sent', () => phone.log.some(q => q.op === 'reply')); assert.equal(phone.log.find(q => q.op === 'reply')!.text, phone.heard); await wait(2600); assert.equal(at(), 'home')
    // A pause may have swallowed something: then the whole recording is gone over, as before.
    phone.messages = [{ ...msg, key: 'f3', when: 302 }]; await m.refresh(); phone.whole = false; m.press(); await until('ready', () => /Speak now/.test(m.dictText.get())); mic.talk(900); await wait(1300); m.press(); await until('up', () => m.useLabel.get() === 'Send'); assert.equal(phone.local.length, 1); phone.whole = true; phone.tidied = ''; phone.tidyMs = 0; phone.messages = []; m.collapse(); await m.refresh()
  }],
  ['fast: an answer shows up while it is still being written', async () => {
    m.collapse(); phone.partial = ['The tides come from', 'The tides come from the moon pulling on']; phone.ask = { state: 'done', answer: 'The tides come from the moon pulling on the sea.' }; const w = phone.warms; await voice.setVoice(true); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(400); phone.heard = 'Hey Claude how do tides work'; const seen: string[] = []; mic.talk(900)
    await until('done', () => { const t = m.ansText.get(); if (at() === 'answer' && seen[seen.length - 1] !== t) seen.push(t); return said('The tides come from the moon pulling on the sea.') }, 9000); assert.ok(seen.includes('The tides come'), seen.join('|')); assert.ok(!seen.includes('The tides come from the moon pulling on'), 'the last word may still be half a word'); assert.ok(seen.slice(1).every((x, i) => i === 0 || x.startsWith(seen[i])), seen.join('|')); assert.ok(phone.warms > w, 'the connection was readied meanwhile')
    // Stopped halfway: gone, and what comes later does not bring it back.
    m.collapse(); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(600); phone.partial = Array.from({ length: 30 }, (_, i) => 'A long story ' + 'on '.repeat(i + 1)); mic.talk(900); await until('first words', () => /^A long/.test(m.ansText.get())); await wait(750); go(0); assert.equal(at(), 'home'); await wait(1200); assert.equal(at(), 'home'); phone.partial = []
  }],
  ['fast: the mic is handed over, not closed and opened again', async () => {
    let opened = 0, last = mic.open; const look = setInterval(() => { if (mic.open > last) opened++; last = mic.open }, 2); m.collapse(); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(500); opened = 0
    m.press(); m.press(); const t = Date.now(); await until('ready', () => /Speak now/.test(m.dictText.get())); const ready = Date.now() - t; assert.ok(ready < 250, `${ready} ms`); m.collapse(); await until('ear', () => voice.micDot.get() > 0 && mic.open === 1); await wait(900); assert.equal(opened, 0, 'never opened again'); assert.equal(mic.open, 1); clearInterval(look)
    await voice.setVoice(false); assert.equal(mic.open, 0, 'off is off at once'); console.log(`        press to "Speak now": ${ready} ms`)
  }],
  ['fast: the phone is not asked for everything when nothing is new', async () => {
    phone.smart = true; await m.refresh(); const s = phone.sames; await m.refresh(); await m.refresh(); assert.equal(phone.sames, s + 2); phone.messages = [{ key: 'n1', who: 'Ann', app: 'Messages', text: 'New', when: 400, gone: false }]; phone.v++; await m.refresh(); assert.equal(at(), 'card'); m.collapse(); phone.up = false; await m.refresh(); phone.up = true; const h = phone.sames; await m.refresh(); assert.equal(phone.sames, h, 'after a lost link: everything'); phone.smart = false; phone.messages = []; await m.refresh(); m.collapse()
  }],
  ['helper: loaded once, one at a time; a picture when it will not play', async () => {
    h.pace.quietMs = 0; h.holdOff(); h.pace.startMs = 10; h.pace.nextMs = 5; m.collapse(); h.startHelper(); await until('first', () => h.motions.get().length === 1); const all = () => h.motions.get() as h.Motion[]
    assert.match(all()[0].file, /^@h-ghost-listening-light/); assert.ok(!fs.readdirSync('res').some(f => /smooth/.test(f))); for (const k of ['listening', 'thinking', 'speaking']) for (const w of ['robot', 'ghost', 'alien', 'spirit']) assert.ok(fs.statSync(`res/h-${w}-${k}-light.json`).size < 100000)
    h.showMood('listening'); assert.equal(h.stillOn.get(), 1); assert.equal(h.stillPic.get(), '@h-ghost-listening.png'); h.motionReady(all()[0]); assert.equal(h.stillOn.get(), 0); assert.equal(all()[0].lit.get(), 1)
    await until('second', () => all().length === 2); h.motionReady(all()[1]); await until('third', () => all().length === 3); h.motionReady(all()[2]); assert.match(h.helperStatus.get(), /3 of 3 animations ready/)
    h.showMood('thinking'); assert.deepEqual(all().map(x => x.lit.get()), [0, 1, 0]); h.showMood('happy'); assert.deepEqual(all().map(x => x.lit.get()), [0, 0, 0]); assert.equal(h.stillPic.get(), '@h-ghost-happy.png'); h.showMood(undefined); assert.equal(h.helperOn.get(), 0)
    const old = all()[0]; h.setWho(0); assert.equal(store.get('helperWho'), 'Robot'); await until('robot', () => /h-robot-listening/.test(all()[0]?.file ?? '')); h.motionReady(old); assert.equal(all()[0].state, 'loading', 'news of the one before does not count'); h.setWho(4); assert.equal(all().length, 0); h.showMood('listening'); assert.equal(h.orbShown.get(), 1); assert.equal(h.helperOn.get(), 0); h.showMood(undefined)
    h.setWho(1); h.nextMotion(); await wait(50); assert.equal(all().length, 0, 'pictures only'); h.nextMotion(); store.set('helperMotion', 'Smooth'); await h.loadHelper(); assert.match(h.motionLabel.get(), /light/, 'smooth is gone'); await until('one', () => all().length === 1); h.motionFails(all()[0], 'X'); h.showMood('listening'); assert.equal(h.stillOn.get(), 1); h.showMood(undefined); await h.loadHelper(); assert.equal(h.whoLabels[1].get(), '✓  Ghost'); m.demoHelper(); assert.equal(at(), 'answer'); m.orbTick(); assert.equal(h.moodNow(), 'happy'); m.collapse()
  }],
  ['conversation: the last question and answer stay above, and the new answer comes under them', async () => {
    mic.auto = true; m.reading.gapMs = 60000; await voice.setVoice(false); m.setScroll(pace(8), false); m.collapse(); m.press(); m.press(); phone.ask = { state: 'done', answer: 'It will be 34 and cloudy.' }; await speak('what is the weather tomorrow'); m.press(); await until('answer', () => said('It will be 34 and cloudy.'))
    assert.equal(m.chatAsked.get(), 'what is the weather tomorrow'); assert.equal(m.chatWas.get(), ''); assert.equal(m.chatWasH.get(), 0); m.orbTick(); assert.equal(h.moodNow(), 'idle')
    const long = 'Yes. ' + 'Leave by half past three so you beat the snow and the worst of the traffic. '.repeat(4); phone.ask = { state: 'done', answer: long.trim() }; go(1); await until('listening', () => at() === 'dictate'); await wait(200); m.orbTick(); assert.equal(h.moodNow(), 'listening'); await speak('should I leave early'); m.press(); await until('answer', () => said(long.trim()))
    assert.equal(m.chatWas.get(), 'what is the weather tomorrow'); assert.equal(m.chatSaid.get(), 'It will be 34 and cloudy.'); assert.equal(m.chatAsked.get(), 'should I leave early'); assert.equal(m.chatWasH.get() + m.chatSaidH.get(), 54)
    m.collapse()
    // A new conversation starts empty.
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Hi.' }; await speak('hello'); m.press(); await until('answer', () => said('Hi.')); assert.equal(m.chatWas.get(), ''); m.collapse(); m.orbTick(); assert.equal(h.moodNow(), undefined); m.reading.gapMs = 0
  }],
  ['several things in one breath: lists together, the rest one by one, nothing dropped', async () => {
    m.collapse(); const done = (id: string, name: string) => ({ kind: 'done', id, name, text: name }); phone.log.length = 0; phone.tasks = ['Haircut', 'Meat', 'Griddle', 'Rent'].map((title, i) => ({ id: `s${i}`, title, label: '', today: false })); await m.refresh()
    m.press(); m.press(); phone.ask = { state: 'done', answer: 'Three', draft: { ...done('s0', 'Haircut'), more: [done('s1', 'Meat'), done('s2', 'Griddle')] } as never }; await speak('the haircut is done and so are the meat and the griddle'); m.press(); await until('offer', () => at() === 'offer')
    assert.equal(m.confirmTitle.get(), 'Mark these 3 complete?'); assert.equal(m.confirmText.get(), 'Haircut\nMeat\nGriddle'); assert.ok(!phone.log.some(q => q.op === 'taskDone')); await wait(750); m.press(); await until('all', () => said('All 3 marked complete.')); assert.deepEqual(phone.log.filter(q => q.op === 'taskDone').map(q => q.id), ['s0', 's1', 's2']); m.collapse()
    // Mixed: the lists first, in one; then each text on its own. Cancel skips only that one. What was not understood is said at the end.
    phone.log.length = 0; m.press(); m.press(); phone.ask = { state: 'done', answer: 'Lots', draft: { kind: 'text', id: '7', name: 'Sam', text: 'On my way', note: 'Boat: I could not tell which task you meant.', more: [done('s3', 'Rent'), { kind: 'add', id: '', name: 'Milk', text: 'Milk (urgent)', due: '', urgent: true }, { kind: 'text', id: '8', name: 'Ann', text: 'Happy new year' }] } as never }
    await speak('a lot'); m.press(); await until('offer', () => at() === 'offer'); assert.equal(m.confirmTitle.get(), 'Do all 2 of these?  (1 of 3)'); assert.equal(m.confirmText.get(), 'Done: Rent\nAdd: Milk (urgent)'); await wait(750); m.press(); await until('second', () => m.confirmTitle.get() === 'Text Sam?  (2 of 3)'); assert.ok(!phone.log.some(q => q.op === 'text')); await wait(750); go(2)
    await until('third', () => m.confirmTitle.get() === 'Text Ann?  (3 of 3)'); await wait(750); m.press(); await until('over', () => said('Sent to Ann. Boat: I could not tell which task you meant.')); assert.deepEqual(phone.log.filter(q => q.op === 'text').map(q => q.text), ['Happy new year']); assert.ok(phone.log.some(q => q.op === 'taskAdd' && q.title === 'Milk')); m.collapse(); phone.tasks = []; await m.refresh()
  }],
  ['voice: a long request is heard to its end, pauses and all', async () => {
    await voice.setVoice(true); await until('ear', () => mic.open === 1 && voice.micDot.get() > 0); await wait(500); phone.log.length = 0; phone.ask = { state: 'done', answer: 'Ok.' }; const asks = () => phone.log.filter(q => q.op === 'ask').length
    phone.heard = 'Hey Claude my haircut is done we can remove that from my list and we can also remove picking up the meat'; const more = setInterval(() => { phone.heard += ' and more' }, 1500); mic.talk(23000); await wait(22500); clearInterval(more); assert.equal(asks(), 0, 'past twenty seconds and still listening'); assert.equal(at(), 'dictate'); await wait(500 + 1900); assert.equal(asks(), 0, 'a pause to think is not the end'); mic.talk(1500); await until('asked', () => asks() === 1, 6000); m.collapse(); await wait(500)
    phone.heard = 'Hey Claude what is the capital of France'; const t = Date.now(); mic.talk(900); await until('asked', () => asks() === 2, 4000); assert.ok(Date.now() - t < 3300, `a short question is not kept waiting: ${Date.now() - t}`); // Noise that just goes on is not talking.
    m.collapse(); await wait(900); voice.pace.noWordsMs = 2500; phone.heard = 'Hey Claude how far is the moon'; mic.talk(20000); await until('asked anyway', () => asks() === 3, 7000); voice.pace.noWordsMs = 8000; await voice.setVoice(false); mic.loudUntil = 0; m.collapse()
  }],
  ['crash log: says how the last run ended, and holds nothing private', async () => {
    await wait(1200)
    assert.equal(box.VERSION, JSON.parse(fs.readFileSync('manifest.json', 'utf8')).version.split('+')[0])
    const now = () => JSON.parse(String(store.get('box'))) as any; await wait(400); const all = JSON.stringify(now()); assert.ok(now().steps.length > 20 && now().steps.length <= 60); assert.match(all, /screen: home/); assert.match(all, /mic on: voice control|mic on: dictation/); assert.match(now().now, /^screen home, directions off, phone app linked, crown \d+ turns and \d+ presses, last turn \d+ s ago, voice control off, its mic closed$/)
    for (const word of ['Ann', 'Sam', 'Menards', 'Oak', 'dentist', 'weather', 'Springfield', 'Jarvis', KEY]) assert.ok(!all.toLowerCase().includes(word.toLowerCase()), word)
    const again = () => box.startBox(() => `${m.standing()}, ${voice.micState()}`)
    // Cut off in the middle of things.
    await again(); assert.match(box.stopLine.get(), /^Stopped \d+\/\d+ between .* after \d+ (seconds|minutes)\. Started again .*\nNo error was seen\./); assert.match(box.copyable(), /screen: home/)
    // The glasses went first.
    shown.tell({ target: 'glasses', visible: false }); await wait(50); assert.match(JSON.stringify(now()), /glasses screen gone/, 'written at once'); await again(); assert.match(box.stopLine.get(), /glasses screen went away first/)
    // An error in a timer: written down, with nothing private in it, and the app goes on.
    const real = [globalThis.setTimeout, globalThis.setInterval]; box.guardTimers(); let went = false; setTimeout(() => { throw new TypeError('cannot read "Ann: see you at 5" of 41.8812345') }, 5); setTimeout(() => { went = true }, 20); await wait(500); globalThis.setTimeout = real[0]; globalThis.setInterval = real[1]; assert.ok(went)
    assert.match(now().error, /^timer: TypeError: cannot read "…" of #/); assert.ok(!/Ann|41\.88/.test(JSON.stringify(now()))); await again(); assert.match(box.stopLine.get(), /DailyHUD had an error just before \(timer: TypeError/)
    for (let i = 0; i < 6; i++) await again(); assert.equal((JSON.parse(String(store.get('boxes'))) as string[]).length, 5); await box.clearStops(); assert.equal(box.stopLine.get(), 'No stops recorded yet.')
    store.set('box', '{broken'); await again(); assert.equal(box.stopLine.get(), 'No stops recorded yet.'); box.beat(); const old = Date.now; Date.now = () => old() + 60000; box.beat(); Date.now = old; await wait(1300); assert.match(JSON.stringify(now()), /stood still for 60 seconds/)
  }],
  ['the mic is never left open', async () => { await wait(300); assert.equal(mic.open, 0) }],
]
server.listen(38927, '127.0.0.1', async () => {
  await box.startBox(() => `${m.standing()}, ${voice.micState()}`)
  m.tick(); m.enter(); let bad = 0
  for (const [name, run] of tests) {
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) continue
    try { await run(); console.log('ok    ', name) } catch (e) { bad++; console.log('FAILED', name, '\n      ', (e as Error).message); m.collapse(); await wait(300) }
  }
  console.log(bad ? `${bad} failed` : `all ${tests.length} passed`); process.exit(bad ? 1 : 0)
})
