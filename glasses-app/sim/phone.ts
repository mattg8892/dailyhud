// A stand-in for the phone app: same port, same one-line JSON answers as Bridge.java.
import net from 'node:net'
export const KEY = 'abcdefghjkmnpqrstuvwxyz2'
export const phone = {
  up: true, heard: '', ask: { state: 'done', answer: 'ok' } as Record<string, unknown>, v: 1, addFail: '', eventFail: '', today: ['3:00 PM  Dentist'] as string[], tomorrow: ['All day  Trash day', '10:30 AM  Brunch'] as string[],
  messages: [] as Array<Record<string, unknown>>, tasks: [] as Array<{ id: string; title: string; label: string; today: boolean; urgent?: boolean }>, audio: 0,
  nav: undefined as undefined | { distance: string; turn: string; arrive: string; arrow?: string; road?: string },
  trip: undefined as undefined | Record<string, unknown>, places: [] as unknown[], route: undefined as unknown, routeFail: '',
  alerts: [] as Array<{ id: string; app: string; text: string }>,
  people: [{ id: '7', name: 'Sam' }], call: { ringing: false, who: '', since: 0, canAnswer: true, canDecline: true },
  said: [] as string[], talks: false, sayMs: 1500, hushes: 0,
  local: [] as boolean[], lives: 0, drops: 0, expect: '', hearFail: '',
  partial: [] as string[], tidied: '', tidyMs: 0, whole: true, smart: false, hubs: 0, sames: 0, warms: 0,
  log: [] as Array<Record<string, unknown>>,
}
let trips = 0
let quiet: () => void = () => undefined
const pieces = new Map<string, number>()
const waiting: Array<() => void> = []
export function changed() { phone.v++; for (const w of waiting.splice(0)) w() }
function handle(q: Record<string, any>): Record<string, unknown> | Promise<unknown> {
  if (q.t !== KEY) return { ok: false, error: 'Wrong link key' }
  if (!['hub', 'heard', 'askState', 'audio', 'wait', 'transcribe', 'live', 'say', 'hush', 'askWait', 'warm', 'tidy'].includes(q.op)) phone.log.push(q)
  switch (q.op) {
    case 'hub': {
      phone.hubs++; if (phone.smart && q.v === phone.v) { phone.sames++; return { ok: true, same: true } }
      const out: Record<string, unknown> = {
        ok: true, access: true, messages: phone.messages, call: phone.call, missed: [], battery: { phone: 80, glasses: -1 },
        today: { state: 'ok', problem: '', open: phone.tasks.length, due: phone.tasks.filter(t => t.today).length, tasks: phone.tasks.slice(0, 12) },
        people: { allowed: true, canText: true, canCall: true, list: phone.people }, calendar: { allowed: true, today: phone.today, tomorrow: phone.tomorrow }, alerts: phone.alerts, nav: phone.nav, trip: phone.trip, ...(phone.smart ? { v: phone.v } : {}),
      }
      return out
    }
    case 'taskAdd': if (phone.addFail) return { ok: false, error: phone.addFail }; phone.tasks.push({ id: 't' + phone.tasks.length, title: q.title, label: q.urgent ? 'urgent' : '', today: !!q.urgent, urgent: !!q.urgent }); changed(); return { ok: true }
    case 'taskChange': phone.tasks = phone.tasks.map(t => t.id === q.id ? { ...t, urgent: q.urgent } : t); return { ok: true }
    case 'eventAdd': return phone.eventFail ? { ok: false, error: phone.eventFail } : { ok: true }
    case 'taskDone': { const n = phone.tasks.length; phone.tasks = phone.tasks.filter(t => t.id !== q.id); return n === phone.tasks.length ? { ok: false, error: 'That task is no longer open' } : { ok: true } }
    case 'alertDone': phone.alerts = phone.alerts.filter(a => a.id !== q.id); return { ok: true }
    case 'navFind': return { ok: true, places: phone.places, miles: true }
    case 'navStart': phone.trip = { id: ++trips, name: q.name, lat: q.lat, lon: q.lon }; return { ok: true }
    case 'navStop': phone.trip = undefined; return { ok: true }
    case 'navRoute': return phone.routeFail ? { ok: false, error: phone.routeFail } : { ok: true, miles: true, route: phone.route }
    case 'reply': case 'ignore': phone.messages = phone.messages.filter(m => m.key !== q.key); return { ok: true }
    case 'audio': phone.audio++; return { ok: true }
    case 'heard': return phone.hearFail ? { ok: true, state: 'error', answer: '', detail: phone.hearFail } : { ok: true, state: 'done', answer: phone.heard, detail: '' }
    case 'warm': phone.warms++; return { ok: true }
    case 'tidy': return new Promise(done => setTimeout(() => done({ ok: true, answer: phone.tidied || q.text }), phone.tidyMs))
    case 'askWait': if (phone.ask.state === 'busy') return new Promise(done => setTimeout(() => done({ ok: true, ...phone.ask }), 300))
      if (phone.partial.length) { const p = phone.partial.shift()!; return new Promise(done => setTimeout(() => done({ ok: true, state: 'working', answer: p }), 250)) }
      return { ok: true, ...phone.ask }
    case 'askState': return { ok: true, ...phone.ask }
    case 'transcribe': phone.local.push(!!q.local); phone.expect = q.expect; return { ok: true }
    case 'say': phone.said.push(String(q.text)); return phone.talks ? new Promise<unknown>(done => { quiet = () => done({ ok: true, spoken: true }); setTimeout(quiet, phone.sayMs) }) : { ok: true, spoken: false }
    case 'hush': phone.hushes++; quiet(); return { ok: true }
    case 'live': {
      if (phone.hearFail) return { ok: false, error: phone.hearFail }
      if (q.drop) { phone.drops++; return { ok: true, text: '', final: true } }
      if (!pieces.has(q.id)) phone.lives++
      const n = (pieces.get(q.id) ?? 0) + 1; pieces.set(q.id, n); phone.expect = q.expect
      return { ok: true, text: n > 3 || q.end ? phone.heard : '', final: !!q.end, whole: phone.whole }
    }
    case 'ask': case 'text': case 'dial': case 'call': case 'ping': return { ok: true }
    default: return { ok: false, error: 'Unknown request' }
  }
}
export const server = net.createServer(c => {
  if (!phone.up) { c.destroy(); return }
  let buf = ''
  c.on('error', () => undefined)
  c.on('data', d => {
    buf += d.toString()
    if (!buf.endsWith('\n')) return
    const q = JSON.parse(buf)
    const send = (o: unknown) => { c.end(JSON.stringify(o) + '\n') }
    if (q.op === 'wait' && q.t === KEY && q.v === phone.v) waiting.push(() => send({ ok: true, v: phone.v }))
    else void Promise.resolve(q.op === 'wait' && q.t === KEY ? { ok: true, v: phone.v } : handle(q)).then(send)
  })
})
