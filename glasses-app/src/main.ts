import { appContext } from 'rapp'
import { waitChange } from './link'
import { GlassesScene } from './GlassesScene'
import { loadCrownMode, loadDashStyle, loadMic, loadOrb, startOrb, standing, loadBell, loadScroll, loadTextSize, loadTop, nav, refresh, refreshAfterChange, setTemperature, tick, weatherStatus } from './model'
import { watchWeather } from './weather'
import { loadVoice, micState } from './voice'
import { loadHelper, startHelper } from './helper'
import { beat, guardTimers, oops, startBox } from './blackbox'
import { PhoneScene } from './PhoneScene'

export async function main(argv: string[]): Promise<void> {
  guardTimers()
  await startBox(() => `${standing()}, ${micState()}`)
  try { await begin() } catch (error) { oops('start', error); throw error }
}

async function begin(): Promise<void> {
  try { await loadCrownMode() } catch { /* first run: stay in highlight mode */ }
  try { await loadTop() } catch { /* first run: everything on */ }
  try { await loadScroll() } catch { /* first run: 3 seconds per line */ }
  try { await loadTextSize() } catch { /* first run: standard size */ }
  try { await loadMic() } catch { /* first run: the glasses mic */ }
  try { await loadOrb() } catch { /* first run: orb moves */ }
  try { await loadHelper() } catch { /* first run: the ghost */ }
  startOrb()
  try { await loadDashStyle() } catch { /* first run: the side list */ }
  try { await loadBell() } catch { /* first run: bell on */ }
  // Each screen starts on its own, so a missing display does not block the other.
  for (const [Scene, on] of [[PhoneScene, 'phone'], [GlassesScene, 'glasses']] as const) {
    try {
      await appContext.runScene(Scene, { on })
    } catch (error) {
      oops(`${on} screen`, error)
      console.log(`[dailyhud] ${on} screen failed: ${String((error as Error)?.message ?? error)}`)
    }
  }
  startHelper()
  tick()
  try { await loadVoice() } catch { /* first run: off */ }
  watchWeather(setTemperature, status => weatherStatus.set(status))
  await refresh()
  // Ask the phone app what is new every two seconds, and keep the clock right. This stays on the
  // phone and only reaches the glasses when something on screen actually changes. It pauses while
  // you are in the middle of a reply.
  const free = (): boolean => {
    const screen = nav.current().name
    return screen !== 'reply' && screen !== 'dictate' && screen !== 'confirm' && screen !== 'offer'
  }
  let told = false                     // the phone app says by itself when something is new
  let round = 0
  setInterval(() => {
    beat()
    tick()
    if (free() && (!told || ++round % 2 === 0)) void refresh()
  }, 2000)
  // The timed check above can run late when the phone is locked or this app is in the background.
  // So one request is also left open with the phone app, which answers it the moment a text or a
  // call comes in; that answer arrives at once, and the new text goes straight to the lens.
  void (async () => {
    let seen = -1
    for (;;) {
      try {
        const asked = Date.now()
        const now = await waitChange(seen)
        told = now !== -2
        if (now === -2) return                      // older phone app: the timed check is all there is
        // An answer that says "nothing new" straight away is not how this is meant to go: slow down.
        if (now === seen && Date.now() - asked < 1000) await new Promise<void>(resolve => setTimeout(resolve, 3000))
        if (now !== seen) {
          const first = seen === -1
          seen = now
          if (!first && free()) { tick(); await refreshAfterChange() }
        }
      } catch {
        told = false
        await new Promise<void>(resolve => setTimeout(resolve, 3000))
      }
    }
  })()
}
