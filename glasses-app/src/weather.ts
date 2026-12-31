// The outdoor temperature for the top line of the lens.
//
// Where you are comes from the phone, rounded to about 7 miles, and goes only to Open-Meteo, a free
// weather service that needs no account. The last place is remembered, so the temperature still
// updates when the phone cannot get a fix (indoors, say).
import { fetch, location, storage } from 'rapp'

const EVERY_MS = 15 * 60 * 1000
const RETRY_MS = 60 * 1000          // until the first reading, try again every minute
const PLACE = 'weatherPlace'

interface Place { lat: number; lon: number }

function round(n: number): number {
  return Math.round(n * 10) / 10
}

function reason(error: unknown): string {
  const e = error as { code?: unknown; message?: unknown }
  return String(e?.code ?? e?.message ?? error).slice(0, 60)
}

/** The place to ask about, and a note when it is not a fresh fix. */
async function where(): Promise<{ place?: Place; note: string }> {
  try {
    const fix = await location.phone.getCurrentPosition({ accuracy: 'approximate', timeoutMs: 15000, maximumAgeMs: 30 * 60 * 1000 })
    const place = { lat: round(fix.latitude), lon: round(fix.longitude) }
    await storage.set(PLACE, JSON.stringify({ ...place, at: Date.now() }))
    return { place, note: '' }
  } catch (error) {
    const why = reason(error)
    try {
      const saved = await storage.get(PLACE)
      const place = typeof saved === 'string' ? JSON.parse(saved) as Place : undefined
      if (place && typeof place.lat === 'number' && typeof place.lon === 'number') {
        return { place, note: ` (last known place; location: ${why})` }
      }
    } catch { /* nothing saved */ }
    return { note: `no location yet (${why}). Allow location for this app in RayNeo AI, then tap Update weather.` }
  }
}

/** The last rough spot and when it was read, for a question to Claude that turns out to need it. */
export async function roughPlace(): Promise<{ lat: number; lon: number; at: number } | undefined> {
  try {
    const saved = await storage.get(PLACE)
    const p = typeof saved === 'string' ? JSON.parse(saved) as { lat?: unknown; lon?: unknown; at?: unknown } : undefined
    if (p && typeof p.lat === 'number' && typeof p.lon === 'number' && typeof p.at === 'number') return { lat: p.lat, lon: p.lon, at: p.at }
  } catch { /* none */ }
  return undefined
}

/** The temperature as "31°F" ('' when it cannot be had), and a line saying how it went. */
export async function readTemperature(): Promise<{ text: string; status: string }> {
  const { place, note } = await where()
  if (!place) return { text: '', status: `Weather: ${note}` }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m&temperature_unit=fahrenheit`
  let res
  try {
    res = await fetch(url)
  } catch (error) {
    return { text: '', status: `Weather: could not reach the weather service (${reason(error)}).` }
  }
  if (!res.ok) return { text: '', status: `Weather: the weather service answered ${res.status}.` }
  let t: unknown
  try {
    t = (JSON.parse(await res.text()) as { current?: { temperature_2m?: unknown } })?.current?.temperature_2m
  } catch { /* handled below */ }
  if (typeof t !== 'number' || !isFinite(t)) return { text: '', status: 'Weather: the answer had no temperature in it.' }
  const text = `${Math.round(t)}°F`
  return { text, status: `Weather: ${text}${note}` }
}

let show: (text: string) => void = () => undefined
let tell: (status: string) => void = () => undefined
let goodAt = 0
let busy = false
let timer: ReturnType<typeof setTimeout> | undefined

/** Reads the temperature now. A failed update leaves the last reading up for an hour, then clears it. */
export async function updateWeather(): Promise<void> {
  if (busy) return
  busy = true
  if (timer) clearTimeout(timer)
  tell('Weather: checking…')
  let result = { text: '', status: 'Weather: something went wrong.' }
  try { result = await readTemperature() } catch (error) { result.status = `Weather: ${reason(error)}` }
  if (result.text) {
    goodAt = Date.now()
    show(result.text)
  } else if (Date.now() - goodAt > 60 * 60 * 1000) show('')
  tell(result.status)
  busy = false
  timer = setTimeout(() => { void updateWeather() }, goodAt ? EVERY_MS : RETRY_MS)
}

export function watchWeather(onText: (text: string) => void, onStatus: (status: string) => void): void {
  show = onText
  tell = onStatus
  void updateWeather()
}
