// DailyHUD's own directions: follows the car along the route and keeps the mini map moving.
//
// The phone app holds the trip and fetches places, routes and streets. This side knows where the car is.
//
// The map is made to glide, not to be redrawn. A sheet of map, bigger than its window, is drawn once.
// After that only three numbers go to the glasses each second (slide across, slide down, turn), and the
// glasses fill in the movement between them. A second sheet is drawn out of sight before the first runs
// out, and the two are swapped.
import { location, State, state, storage } from 'rapp'
import { explain, LinkError, navFind, navRoads, navRoute, navStop, type Place, type Trip } from './link'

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

// ---- The mini map's window and sheets ----------------------------------------------------------

/** The window, top right on the lens, and the marker's place in it: low, so there is more road ahead. */
export const WINDOW = { x: 378, y: 8, w: 146, h: 140 }
export const MARKER = { x: WINDOW.x + 73, y: WINDOW.y + 92 }
/** A sheet is laid out this big and shown ZOOM times bigger, so it never has to be larger than the lens. */
export const SHEET = 210
export const ZOOM = 2.2
export const GLIDE_MS = 1050       // a hair over the second between two fixes, so it never stops and starts

const HALF = SHEET / 2
const NEAR = 2.4                   // meters per dot on the lens in town…
const WIDE = 6                     // …and on the highway
/** How far, in the sheet's own dots, the car can go from its middle before a corner of the window runs empty. */
const ROOM = HALF - Math.hypot(73, 92) / ZOOM

/** What is on one sheet: streets by size, and the route, in the sheet's own dots from its middle. */
export interface Ink { roads: number[][]; route: number[] }
export const inks: Ink[] = [{ roads: [], route: [] }, { roads: [], route: [] }]

@State
class Print { n = 0 }

export const prints = [state(new Print()), state(new Print())]
export const slideX = [state(0), state(0)]
export const slideY = [state(0), state(0)]
export const sheetOn = [state(0), state(0)]
// How each sheet is turned. A sheet is drawn already turned most of the way, and a quarter turn short, so that
// this stays between 0 and 180 and never passes either: an angle that goes from 359 to 1 can be taken for
// nearly a whole turn back, and the map would spin.
export const turns = [state(90), state(90)]
const MIDDLE = 90
const SWING = 85                   // as far as a sheet may turn either way
const FRESH = 40                   // turned this far, the next sheet is drawn
export const mapOn = state(0)

// The plain map: one picture drawn again at every fix. It steps instead of gliding, and is there in case
// some glasses do not take to the sliding sheets.
export const plainPrint = state(new Print())
export const plainOn = state(0)
let plain = false
export const mapLabel = state('Mini map: smooth')
function paintMapLabel(): void { mapLabel.set(plain ? 'Mini map: plain' : 'Mini map: smooth') }
export async function loadMap(): Promise<void> {
  plain = (await storage.get('plainMap')) === true
  paintMapLabel()
}
export async function toggleMap(): Promise<void> {
  plain = !plain
  paintMapLabel()
  light()
  await storage.set('plainMap', plain)
}
/** Lights the sheet in use, or the plain picture. */
function light(): void {
  const up = laid[front] !== undefined
  set(sheetOn[front], up && !plain ? 1 : 0)
  set(sheetOn[1 - front], 0)
  set(plainOn, up && plain ? 1 : 0)
  if (up && plain) plainPrint.update(p => { p.n++ })
}
/** The sheet the plain picture is taken from, and how it lies under the marker. */
export function plainView(): { sheet: number; x: number; y: number; turn: number } {
  return { sheet: front, x: slideX[front].get(), y: slideY[front].get(), turn: turns[front].get() * RAD }
}

interface Laid { at: Spot; base: number; scale: number; way: Way | undefined; streets: boolean }
const laid: Array<Laid | undefined> = [undefined, undefined]
let front = 0
let swapping: ReturnType<typeof setTimeout> | undefined
let laying = false
export const timing = { swapMs: GLIDE_MS + 250, again: 15000, parked: 60000, every: 6000, least: 2500 }

function set(s: State<number>, value: number): void {
  const v = Math.round(value * 100) / 100
  if (s.get() !== v) s.set(v)
}

const BEHIND = 15                  // meters of route drawn behind the car: where you have been is not where to go
/** The route as it crosses a sheet. */
function routeInk(way: Way, at: Spot, k: number, from: number, reach: number): number[] {
  const out: number[] = []
  for (let i = 0; i + 1 < way.spots.length; i++) {
    if (way.far[i + 1] < from - BEHIND || way.far[i] > from + 3 * reach) {
      if (out.length) break
      continue
    }
    // A long straight piece is cut to the part near the sheet, so nothing is drawn miles away.
    const a = Math.max(way.far[i], from - BEHIND)
    const b = Math.min(way.far[i + 1], from + 3 * reach)
    if (out.length === 0) { const p = onWay(way, a); out.push(east(p.lon, at) / k, -north(p.lat, at) / k) }
    const p = onWay(way, b)
    out.push(east(p.lon, at) / k, -north(p.lat, at) / k)
  }
  return out.map(n => Math.round(n * 10) / 10)
}

/** Draws the next sheet out of sight, and swaps it in once it has settled into place. */
async function lay(at: Spot, scale: number, from: number, base: number): Promise<void> {
  if (laying) return
  laying = true
  const mine = run
  const now = way
  const k = scale * ZOOM                                   // meters per dot of the sheet
  const reach = HALF * k * 1.2
  let roads: number[][] = []
  let streets = true
  try { roads = await navRoads(at, reach, scale === WIDE, scale) } catch { streets = false }      // no streets just now: the route alone
  try {
    if (mine !== run) return
    const back = 1 - front
    inks[back] = {
      roads: roads.map(r => [r[0], ...turned(r.slice(1).map((v, i) => (i % 2 ? -v : v) / k), base)]),
      route: now ? turned(routeInk(now, at, k, from, reach), base) : [],
    }
    laid[back] = { at, base, scale, way: now, streets }
    prints[back].update(p => { p.n++ })
    if (aim) { slide(back, aim); turnTo(back, facing) }
    const first = !laid[front]
    if (swapping) clearTimeout(swapping)
    const swap = (): void => {
      swapping = undefined
      if (mine !== run) return
      front = back
      light()
      set(mapOn, 1)
    }
    if (first) { front = 1 - back; swap() } else swapping = setTimeout(swap, timing.swapMs)
  } finally {
    laying = false
  }
}

/** Points (x, y, x, y, …) as they lie on a sheet drawn for this heading. */
function turned(xy: number[], base: number): number[] {
  const a = (-base - MIDDLE) * RAD
  const c = Math.cos(a)
  const s = Math.sin(a)
  const out: number[] = []
  for (let i = 0; i + 1 < xy.length; i += 2) out.push(Math.round((xy[i] * c - xy[i + 1] * s) * 10) / 10, Math.round((xy[i] * s + xy[i + 1] * c) * 10) / 10)
  return out
}

/** Turns a sheet so that this heading is up. */
function turnTo(i: number, heading: number): void {
  const l = laid[i]
  if (l) set(turns[i], MIDDLE + Math.max(-SWING, Math.min(SWING, swing(heading, l.base))))
}

/** Puts a spot on the ground under the marker. */
function slide(i: number, at: Spot): void {
  const l = laid[i]
  if (!l) return
  const k = l.scale * ZOOM
  const a = (-l.base - MIDDLE) * RAD
  const x = -east(at.lon, l.at) / k
  const y = north(at.lat, l.at) / k
  set(slideX[i], x * Math.cos(a) - y * Math.sin(a))
  set(slideY[i], x * Math.sin(a) + y * Math.cos(a))
}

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
let aim: Spot | undefined          // the spot the map is gliding to
let aimFar = -1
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
let seen = true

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
  aim = undefined
  aimFar = -1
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
  if (swapping) clearTimeout(swapping)
  swapping = undefined
  laid[0] = laid[1] = undefined
  facing = -1
  for (const s of [...sheetOn, plainOn, mapOn]) set(s, 0)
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
  draw(fix)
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
  if (!way) { void route(); draw(p); return }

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
  draw(p)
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
    way = { spots, far: sum, turns: got.turns, miles: got.miles }
    routeFails = 0
    strays = 0
    far = -1
    aimFar = -1
    far = match(way, fix, -1, fix.speed, fix.heading).far
    draw(fix)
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

/** Puts the car's place on the lens: the words on the left and the map on the right. */
function draw(p: Fix): void {
  const following = way && far >= 0 && strays === 0
  if (way && following) {
    const next = way.turns.find(t => way!.far[t.at] > far + 6) ?? way.turns[way.turns.length - 1]
    const left = next ? way.far[next.at] - far : way.far[way.far.length - 1] - far
    say(distanceText(Math.max(0, left), way.miles), next?.arrow === 'end' || !next ? trip?.name ?? '' : next.road, next ? next.arrow : 'end')
  }
  // The lens takes a second to glide there, so the map heads for where the car will be by then.
  const lead = p.speed > 1 ? p.speed * 1.2 : 0
  let heading = p.heading >= 0 ? p.heading : 0
  if (way && following) {
    const end = way.far[way.far.length - 1]
    let to = Math.min(end, far + lead)
    if (to < aimFar && aimFar - to < 25) to = aimFar
    aimFar = to
    aim = onWay(way, to)
    const behind = onWay(way, Math.max(0, to - 10))
    const ahead = onWay(way, Math.min(end, to + 18))
    if (apart(behind, ahead) > 2) heading = headingTo(behind, ahead)
  } else {
    aimFar = -1
    aim = { lat: p.lat + lead * Math.cos(heading * RAD) / M_PER_DEG, lon: p.lon + lead * Math.sin(heading * RAD) / (M_PER_DEG * Math.cos(p.lat * RAD)) }
  }
  if (!seen) return                                    // another screen is up
  // Standing still or creeping, GPS does not know which way the car points: keep the last heading. Small
  // wobbles are not worth turning for either.
  const known = way && following ? p.speed > 0.8 : p.speed > 2.5
  if (facing < 0 || (known && Math.abs(swing(facing, heading)) > 2)) facing = heading
  heading = facing
  for (const i of [0, 1]) { slide(i, aim); turnTo(i, facing) }
  if (plain && laid[front]) plainPrint.update(p => { p.n++ })
  restock(p, heading)
}

let facing = -1                    // the heading that is up on the map
let scale = NEAR
let scaleAt = 0

/** Has the next sheet drawn before the one in the window runs out, or when the route or the zoom changed. */
function restock(p: Fix, heading: number): void {
  if (!aim || laying || swapping) return
  const turn = way?.turns.find(t => way!.far[t.at] > far + 6)
  const close = way && turn && far >= 0 ? way.far[turn.at] - far < 500 : false
  const want = p.speed > (scale === WIDE ? 20 : 25) && !close ? WIDE : NEAR
  if (want !== scale && Date.now() - scaleAt > 8000) { scale = want; scaleAt = Date.now() }
  const now = laid[front]
  const k = scale * ZOOM
  if (now) {
    // Time left on this sheet: drawing the next one takes a few seconds.
    const reach = apart(now.at, aim) / (now.scale * ZOOM) + p.speed * 4 / (now.scale * ZOOM)
    const old = Date.now() - laidAt
    const fresh = Math.abs(swing(heading, now.base)) < FRESH
    if (now.scale === scale && now.way === way && fresh && reach < ROOM && (now.streets || old < timing.again)) return
    if (now.scale === scale && now.way === way && old < (fresh ? timing.least : timing.least / 2)) return
  }
  laidAt = Date.now()
  // The middle of the sheet goes ahead of the car, so it lasts longer.
  const ahead = p.speed > 2 ? ROOM * k * 0.75 : 0
  const at = way && far >= 0 && strays === 0 ? along(way, aimFar, ahead)
    : { lat: aim.lat + ahead * Math.cos(heading * RAD) / M_PER_DEG, lon: aim.lon + ahead * Math.sin(heading * RAD) / (M_PER_DEG * Math.cos(aim.lat * RAD)) }
  void lay(at, scale, Math.max(0, aimFar), heading)
}
let laidAt = 0

/** The spot on the route this far from the car as the crow flies (a winding road covers less ground). */
function along(w: Way, from: number, reach: number): Spot {
  const here = onWay(w, from)
  let best = here
  for (let d = 0; d <= reach * 2; d += Math.max(5, reach / 20)) {
    const s = onWay(w, from + d)
    if (apart(here, s) > reach) break
    best = s
  }
  return best
}

/** Only move the map while the home screen is up; the words keep up regardless. */
export function setSeen(on: boolean): void {
  if (seen === on) return
  seen = on
  if (on && fix && trip && !done) draw(fix)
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

/** For the simulation: what is on a sheet, and where the map is heading. */
export function sheetAt(i: number): { at: Spot; base: number; scale: number } | undefined { return laid[i] }
export function aimAt(): Spot | undefined { return aim }
