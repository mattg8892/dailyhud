// DailyHUD's own directions: follows the car along the route, and says what the next turn is and how far.
//
// The phone app holds the trip and fetches places and routes. This side knows where the car is.
import { location, state } from 'rapp'
import { mark, plainError } from './blackbox'
import { explain, LinkError, navFind, navRoute, navStop, type Place, type Trip } from './link'

// ---- Sums on the ground, in meters -----------------------------------------------------------

const M_PER_DEG = 111320
const RAD = Math.PI / 180
export interface Spot { lat: number; lon: number }

function east(lon: number, at: Spot): number { return (lon - at.lon) * M_PER_DEG * Math.cos(at.lat * RAD) }
function north(lat: number, at: Spot): number { return (lat - at.lat) * M_PER_DEG }
function apart(a: Spot, b: Spot): number { return Math.hypot(east(b.lon, a), north(b.lat, a)) }
function headingTo(a: Spot, b: Spot): number { return (Math.atan2(east(b.lon, a), north(b.lat, a)) / RAD + 360) % 360 }
/** The short way round from one heading to another, -180 to 180. */
function swing(from: number, to: number): number { return ((to - from) % 360 + 540) % 360 - 180 }

/** Unpacks the phone's route: the common "encoded polyline" format. */
export function unpack(s: string): Spot[] {
  const out: Spot[] = []
  const v = [0, 0]
  for (let i = 0, k = 0; i < s.length; k ^= 1) {
    let n = 0
    let shift = 0
    let c: number
    do { c = s.charCodeAt(i++) - 63; n |= (c & 31) << shift; shift += 5 } while (c >= 32)
    v[k] += n & 1 ? ~(n >> 1) : n >> 1
    if (k === 1) out.push({ lat: v[0] / 1e5, lon: v[1] / 1e5 })
  }
  return out
}

interface Turn { at: number; arrow: string; road: string }
/** The route: its points, how far along each one is, and the turns. */
interface Way { spots: Spot[]; far: number[]; turns: Turn[]; miles: boolean }

function onWay(way: Way, far: number): Spot {
  const n = way.spots.length
  if (far <= 0) return way.spots[0]
  if (far >= way.far[n - 1]) return way.spots[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (way.far[mid] <= far) lo = mid; else hi = mid }
  const t = (far - way.far[lo]) / Math.max(0.001, way.far[hi] - way.far[lo])
  const a = way.spots[lo]
  const b = way.spots[hi]
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }
}

/** Where on the route the car is: how far along, and how far off it. Looks near the last place first. */
function match(way: Way, fix: Spot, last: number, speed: number, heading: number): { far: number; off: number } {
  let best = { far: last, off: Infinity }
  let bestScore = Infinity
  const x = way.spots
  for (let i = 0; i + 1 < x.length; i++) {
    if (last >= 0 && (way.far[i + 1] < last - 150 || way.far[i] > last + 1500)) continue
    const ax = east(x[i].lon, fix)
    const ay = north(x[i].lat, fix)
    const bx = east(x[i + 1].lon, fix)
    const by = north(x[i + 1].lat, fix)
    const dx = bx - ax
    const dy = by - ay
    const len = dx * dx + dy * dy
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len))
    const off = Math.hypot(ax + t * dx, ay + t * dy)
    const far = way.far[i] + t * (way.far[i + 1] - way.far[i])
    // A piece of the route that runs the other way (the far side of a loop) is not where the car is.
    const against = speed > 4 && heading >= 0 && len > 1 && Math.abs(swing(headingTo(x[i], x[i + 1]), heading)) > 110 ? 60 : 0
    const score = off + against + (last >= 0 ? Math.abs(far - last) * 0.01 : 0)
    if (score < bestScore) { bestScore = score; best = { far, off: off + against } }
  }
  return best
}

/** "300 ft", "0.4 mi", "250 m", "3.2 km": in steps that do not flicker. */
export function distanceText(m: number, miles: boolean): string {
  if (!miles) return m < 1000 ? `${m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50} m` : `${m < 9950 ? (m / 1000).toFixed(1) : Math.round(m / 1000)} km`
  const ft = m * 3.28084
  if (ft < 975) return `${ft < 100 ? Math.round(ft / 10) * 10 : Math.round(ft / 50) * 50} ft`
  const mi = m / 1609.344
  return `${mi < 9.95 ? mi.toFixed(1) : Math.round(mi)} mi`
}

export const timing = { again: 15000, parked: 60000, every: 6000 }

// ---- Following the trip -------------------------------------------------------------------------

/** What the left side shows. */
export interface Guide { distance: string; road: string; arrow: string }
export let guide: Guide | undefined
export const tripStatus = state('Directions: not running.')

let show: () => void = () => undefined
/** The home screen, which draws the words. It is told whenever they change. */
export function onGuide(draw: () => void): void { show = draw }

let trip: Trip | undefined
let run = 0                        // goes up when a trip starts or ends, so late answers are dropped
let way: Way | undefined
let far = -1                       // how far along the route the car is
let fix: Fix | undefined
let fixAt = 0
let strays = 0
let routing = false
let routeAt = 0
let routeFails = 0
let routedAt: Spot | undefined     // where the car was when the way was last asked for
let movedAt = 0
let done = false
let stopWatch: (() => void) | undefined
let ticker: ReturnType<typeof setInterval> | undefined

interface Fix extends Spot { speed: number; heading: number; accuracy: number }

function say(distance: string, road: string, arrow = ''): void {
  if (guide && guide.distance === distance && guide.road === road && guide.arrow === arrow) return
  guide = { distance, road, arrow }
  show()
}

export function tripName(): string { return trip?.name ?? '' }

/** The phone says where we are going, or that we are not going anywhere. */
export function setTrip(next: Trip | undefined): void {
  if (next?.id === trip?.id && next?.name === trip?.name && next?.lat === trip?.lat) return
  clear()
  trip = next
  mark(next ? 'directions start' : 'directions end')
  if (!next) { show(); return }
  say('', 'Finding you…')
  void watch(run)
}

function clear(): void {
  run++
  trip = undefined
  guide = undefined
  way = undefined
  far = -1
  fix = undefined
  strays = 0
  routing = false
  routeAt = 0
  routeFails = 0
  done = false
  if (stopWatch) stopWatch()
  stopWatch = undefined
  if (ticker) clearInterval(ticker)
  ticker = undefined
  if (tripStatus.get() !== 'Directions: not running.') tripStatus.set('Directions: not running.')
}

const reason = (e: unknown): string => String((e as { code?: unknown })?.code ?? (e as Error)?.message ?? e).slice(0, 60)

async function watch(mine: number): Promise<void> {
  try {
    const w = await location.phone.watchPosition({ accuracy: 'precise', intervalMs: 1000 })
    if (mine !== run) { void w.stop(); return }
    const offs = [
      w.onUpdate(p => {
        if (mine !== run) return
        moved({ lat: p.latitude, lon: p.longitude, speed: p.speedMetersPerSecond ?? -1, heading: p.headingDegrees ?? -1, accuracy: p.accuracyMeters ?? 20 })
      }),
      w.onError(e => { if (mine === run) lost(reason(e)) }),
    ]
    stopWatch = () => { for (const off of offs) off(); void w.stop().catch(() => undefined) }
    if (w.current && !fix) {
      const p = w.current
      moved({ lat: p.latitude, lon: p.longitude, speed: p.speedMetersPerSecond ?? -1, heading: p.headingDegrees ?? -1, accuracy: p.accuracyMeters ?? 20 })
    }
  } catch (e) {
    if (mine !== run) return
    mark(`no location: ${plainError(e)}`)
    lost(reason(e))
    // Allowed a moment later, or the phone was busy: try again.
    setTimeout(() => { if (mine === run) void watch(mine) }, timing.again)
    return
  }
  ticker = setInterval(coast, 1000)
}

function lost(why: string): void {
  tripStatus.set(`Directions: no location (${why}). Allow precise location for this app in the RayNeo app.`)
  if (!fix) say('', why === 'PERMISSION_DENIED' ? 'Allow location in the RayNeo app' : 'Waiting for GPS')
}

/** A tunnel, or a gap between fixes: keep going along the route at the same speed for a while. */
function coast(): void {
  const quiet = Date.now() - fixAt
  if (!fix || quiet < 1800) return
  if (quiet > 20000) { if (!done) say(guide?.distance ?? '', 'Waiting for GPS', guide?.arrow); return }
  if (!way || far < 0 || fix.speed < 3 || strays > 0) return
  far = Math.min(way.far[way.far.length - 1], far + fix.speed)
  draw()
}

/** A new position from the phone. */
export function moved(p: Fix): void {
  if (!trip || done) return
  const now = Date.now()
  // Some phones leave speed or heading out: work them out from the last two places.
  const step = fix ? apart(fix, p) : 0
  const secs = Math.max(0.3, (now - fixAt) / 1000)
  if (p.speed < 0) p.speed = fix && step > 3 ? Math.min(60, step / secs) : 0
  if ((p.heading < 0 || p.speed < 1.5) && fix) p.heading = p.heading < 0 && step > 5 ? headingTo(fix, p) : fix.heading
  if (p.accuracy > 120 && fix) return               // a wild guess (indoors, a cell tower): wait for a better one
  fix = p
  fixAt = now
  tripStatus.set(`Directions: to ${trip.name}. GPS within ${Math.round(p.accuracy)} m.`)
  if (!way) { void route(); draw(); return }

  const total = way.far[way.far.length - 1]
  const m = match(way, p, far, p.speed, p.heading)
  const left = total - m.far
  const toEnd = apart(p, trip)
  // There, or parked near enough: a big lot can be a long way from the pin on the map.
  if (p.speed > 1) movedAt = now
  if ((left < 25 && m.off < 60) || (left < 200 && toEnd < 40) || (Math.min(left, toEnd) < 200 && now - movedAt > timing.parked)) { arrive(); return }
  if (m.off <= 35 + Math.min(25, p.accuracy)) {
    strays = 0
    // GPS wanders a little; the car does not roll backwards for it.
    far = m.far < far && far - m.far < 20 ? far : m.far
  } else if (++strays >= 3 && toEnd > 150 && routedAt && apart(routedAt, p) > 60) {
    // Off the route and moving away from it. Pulling out of a parking lot does not count.
    void route()
  }
  draw()
}

function arrive(): void {
  if (done || !trip) return
  done = true
  say('', trip.name, 'end')
  const mine = run
  setTimeout(() => { if (mine === run) void endTrip().catch(() => undefined) }, timing.again)
}

/** Ends the trip here and on the phone. */
export async function endTrip(): Promise<void> {
  clear()
  show()
  await navStop()
}

/** Asks for the way from here: at the start, and again after leaving it. */
async function route(): Promise<void> {
  if (!trip || !fix || routing || Date.now() - routeAt < (routeFails ? Math.min(60000, timing.again * routeFails) : timing.every) && routeAt) return
  const mine = run
  routing = true
  routeAt = Date.now()
  routedAt = fix
  movedAt = Date.now()
  if (!way) say('', 'Finding the way…')
  else say('', 'Finding a new way…')
  try {
    const got = await navRoute(trip.id, fix, fix.speed > 3 && fix.heading >= 0 ? Math.round(fix.heading) : -1)
    if (mine !== run) return
    const spots = unpack(got.line)
    const sum: number[] = [0]
    for (let i = 1; i < spots.length; i++) sum.push(sum[i - 1] + apart(spots[i - 1], spots[i]))
    if (spots.length < 2) throw new LinkError('refused', 'No way there was found.')
    mark('route found')
    way = { spots, far: sum, turns: got.turns, miles: got.miles }
    routeFails = 0
    strays = 0
    far = -1
    far = match(way, fix, -1, fix.speed, fix.heading).far
    draw()
  } catch (e) {
    if (mine !== run) return
    routeFails++
    const why = explain(e)
    tripStatus.set(`Directions: ${why}`)
    if (!way) say('', why)
  } finally {
    if (mine === run) routing = false
  }
}

/** Puts the next turn on the lens. While the car is off the route, the last one stays. */
function draw(): void {
  if (!way || far < 0 || strays > 0) return
  const next = way.turns.find(t => way!.far[t.at] > far + 6) ?? way.turns[way.turns.length - 1]
  const left = next ? way.far[next.at] - far : way.far[way.far.length - 1] - far
  say(distanceText(Math.max(0, left), way.miles), next?.arrow === 'end' || !next ? trip?.name ?? '' : next.road, next ? next.arrow : 'end')
}

// ---- Finding a place ------------------------------------------------------------------------------

export async function places(words: string): Promise<{ found: Place[]; miles: boolean }> {
  let here: Spot
  try {
    const p = await location.phone.getCurrentPosition({ accuracy: 'balanced', timeoutMs: 10000, maximumAgeMs: 60000 })
    here = { lat: p.latitude, lon: p.longitude }
  } catch (e) {
    throw new LinkError('refused', reason(e) === 'PERMISSION_DENIED' ? 'Allow location for DailyHUD in the RayNeo app first.' : 'Your phone has no location yet. Try again outside.')
  }
  return navFind(words, here)
}
