// Works out what a crown key means. A press is key 13 (seen on the real glasses). The turn keys
// are not documented, so the usual left/right codes are recognized, and anything else is learned:
// the first unknown key is "forward", a second different one is "back". The keys seen are shown
// on the phone screen so the mapping can be checked.
import { state } from 'rapp'

export const keysSeen = state('Crown keys seen: none yet')

const PRESS = 13
const FORWARD = new Set([39, 40])
const BACKWARD = new Set([37, 38])
let learnedForward: number | undefined
let learnedBackward: number | undefined
const seen: number[] = []

/** Returns 0 for a press, 1 for a turn forward, -1 for a turn back. */
export function noteKey(code: number): 0 | 1 | -1 {
  if (!seen.includes(code)) {
    seen.push(code)
    keysSeen.set(`Crown keys seen: ${seen.join(', ')}`)
  }
  if (code === PRESS) return 0
  if (FORWARD.has(code)) return 1
  if (BACKWARD.has(code)) return -1
  if (learnedForward === undefined) learnedForward = code
  if (code === learnedForward) return 1
  if (learnedBackward === undefined) learnedBackward = code
  return code === learnedBackward ? -1 : 1
}

// The glasses sometimes report one turn twice, within a few hundredths of a second. But when the link is busy,
// separate turns come in just as close together, and dropping those made the crown feel dead. So this keeps count
// of whether turns come in pairs here, and only then takes two for one.
let turn = { code: 0, at: 0, n: 0 }
let pairs = 0
let singles = 0
export function realTurn(code: number, now: number): boolean {
  if (code === turn.code && now - turn.at < 60) {
    turn.at = now
    turn.n++
    return pairs >= singles ? turn.n % 2 === 1 : true
  }
  if (turn.n === 1) singles++
  if (turn.n === 2) pairs++
  if (pairs + singles > 20) { pairs /= 2; singles /= 2 }
  turn = { code, at: now, n: 1 }
  return true
}
