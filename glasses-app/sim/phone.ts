// A stand-in for the phone app: same port, same one-line JSON answers as Bridge.java.
import net from 'node:net'
export const KEY = 'abcdefghjkmnpqrstuvwxyz2'
export const phone = {
  up: true, heard: '', ask: { state: 'done', answer: 'ok' } as Record<string, unknown>, v: 1, noteFail: '',
  messages: [] as Array<Record<string, unknown>>, tasks: [] as Array<{ id: string; title: string; label: string; today: boolean }>,
  notes: [] as Array<{ id: string; text: string; pinned: boolean }>, notesV: 100, notesSent: 0, audio: 0,
  people: [{ id: '7', name: 'Sam' }], call: { ringing: false, who: '', since: 0, canAnswer: true, canDecline: true },
  log: [] as Array<Record<string, unknown>>,
}
const waiting: Array<() => void> = []
export function changed() { phone.v++; for (const w of waiting.splice(0)) w() }
function handle(q: Record<string, any>): Record<string, unknown> {
  if (q.t !== KEY) return { ok: false, error: 'Wrong link key' }
  if (!['hub', 'heard', 'askState', 'audio', 'wait'].includes(q.op)) phone.log.push(q)
  switch (q.op) {
    case 'hub': {
      const out: Record<string, unknown> = {
        ok: true, access: true, messages: phone.messages, call: phone.call, missed: [], battery: { phone: 80, glasses: -1 },
        today: { state: 'ok', problem: '', open: phone.tasks.length, due: phone.tasks.filter(t => t.today).length, tasks: phone.tasks.slice(0, 12) },
        people: { allowed: true, canText: true, canCall: true, list: phone.people }, calendar: { allowed: true, events: ['3:00 PM  Dentist'] }, notesV: phone.notesV,
      }
      if (q.notesV !== phone.notesV) { out.notes = phone.notes; phone.notesSent++ }
      return out
    }
    case 'taskAdd': phone.tasks.push({ id: 't' + phone.tasks.length, title: q.title, label: '', today: false }); changed(); return { ok: true }
    case 'taskDone': { const n = phone.tasks.length; phone.tasks = phone.tasks.filter(t => t.id !== q.id); return n === phone.tasks.length ? { ok: false, error: 'That task is no longer open' } : { ok: true } }
    case 'noteAdd': if (phone.noteFail) return { ok: false, error: phone.noteFail }; phone.notes = [{ id: 'n' + phone.notesV, text: q.text, pinned: false }, ...phone.notes]; phone.notesV++; return { ok: true }
    case 'notePin': phone.notes = phone.notes.map(n => ({ ...n, pinned: n.id === q.id ? q.on : n.pinned && !q.on })); phone.notesV++; return { ok: true }
    case 'noteDelete': phone.notes = phone.notes.filter(n => n.id !== q.id); phone.notesV++; return { ok: true }
    case 'reply': case 'ignore': phone.messages = phone.messages.filter(m => m.key !== q.key); return { ok: true }
    case 'audio': phone.audio++; return { ok: true }
    case 'heard': return { ok: true, state: 'done', answer: phone.heard, detail: '' }
    case 'askState': return { ok: true, ...phone.ask }
    case 'transcribe': case 'ask': case 'text': case 'dial': case 'call': case 'ping': return { ok: true }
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
    else send(q.op === 'wait' && q.t === KEY ? { ok: true, v: phone.v } : handle(q))
  })
})
