import { Button, clipboard, Column, Dimension, Image, Row, Scroll, Slider, Space, Text, TextField, Toast, UIScene, type UI } from 'rapp'
import { setKey } from './link'
import { keysSeen } from './crown'
import { helperStatus, motionLabel, nextMotion, setWho, whoLabels } from './helper'
import { toneLabel, toggleTone, demoHelper, dashStyleLabels, setDashStyle, TEXT_MAX, TEXT_MIN, nudgeTextSize, setTextSize, textLabel, textSteps, scrollTest, toggleOrb, orbLabel, toggleBell, bellLabel, cardStatus, drawStatus, styleLabel, toggleScrollStyle, micLabel, micLog, toggleMic, GAP_MAX, gapLabel, nudgeGap, nudgeScroll, SCROLL_MAX, scrollLabel, scrollSteps, setGap, setScroll, topGap, crownStatus, inboxText, inboxTitle, linkStatus, refresh, toggleCrownMode, toggleTop, topLabels, weatherStatus, type TopItem } from './model'
import { updateWeather } from './weather'
import { saveWake, teach, teachLine, toggleVoice, voiceHelp, voiceLabel, voiceStatus, wakeName, wakeText } from './voice'
import { tripStatus } from './trip'
import { clearStops, copyable, oops, stopLine, stopText } from './blackbox'

const FULL = Dimension.percent(1.0)

function Toggle(item: TopItem): UI {
  return Button({ label: topLabels[item] }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
    .onClick(() => { void toggleTop(item) })
}

function pickWho(i: number): void { setWho(i); demoHelper() }

function Who(i: number, picture: string): UI {
  return Column({ align: 'center' }, [
    Image({ res: picture }).style({ width: 76, height: 76 }),
    Button({ label: whoLabels[i] }).design({ kind: 'secondary' }).style({ width: 82, height: 40, borderRadius: 10 }).onClick(() => pickWho(i)),
  ]).style({ width: 82 })
}

function Style(i: number): UI {
  return Button({ label: dashStyleLabels[i] }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 }).onClick(() => setDashStyle(i))
}

function Action(label: string, kind: 'primary' | 'secondary', run: () => void): UI {
  return Button({ label }).design({ kind }).style({ width: FULL, height: 48, borderRadius: 12 }).onClick(run)
}

async function pasteKey(): Promise<void> {
  try {
    const text = (await clipboard.read())?.trim() ?? ''
    if (!/^[a-z0-9]{24}$/.test(text)) {
      Toast.show('That is not a link key. Copy it in the DailyHUD phone app first.')
      return
    }
    await setKey(text)
    Toast.show('Link key saved')
    await refresh()
  } catch (error) {
    Toast.show(String((error as Error)?.message ?? error))
  }
}

async function keepWake(): Promise<void> {
  const problem = await saveWake()
  Toast.show(problem || `Saved. Say "${wakeName()}".`)
}

/** Setup and status. The replying itself happens on the glasses. */
export class PhoneScene extends UIScene {
  protected override onError(error: Error): void { oops('phone page', error) }

  protected override buildContent(): UI {
    return Scroll({ axis: 'vertical' }, [
      Column({}, [
        Text({ str: 'DailyHUD' }).style({ width: FULL, fontSize: 24 }),
        Space(4),
        Text({ str: linkStatus }).style({ width: FULL, fontSize: 15, textColor: 0x02c28d }),
        Space(4),
        Text({ str: cardStatus }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Text({ str: drawStatus }).style({ width: FULL, fontSize: 13, textColor: 0xe0a040 }),
        Text({ str: tripStatus }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(16),
        Text({ str: 'One-time setup' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: '1. Install the DailyHUD phone app (Android) from github.com/mattg8892/dailyhud.\n2. Open it, go to Setup, and tap "Copy link key".\n3. Come back here and tap "Paste link key".' })
          .style({ width: FULL, fontSize: 15 }),
        Space(12),
        Action('Paste link key', 'primary', () => { void pasteKey() }),
        Space(8),
        Action('Check the link', 'secondary', () => { void refresh() }),
        Space(20),
        Text({ str: 'Crash log' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: stopLine }).style({ width: FULL, fontSize: 15 }),
        Space(8),
        Action('Copy crash log', 'secondary', () => {
          void clipboard.write(copyable()).then(() => Toast.show('Crash log copied')).catch(() => Toast.show('Could not copy'))
        }),
        Space(4),
        Text({ str: 'Each time DailyHUD stops, this shows how, the next time it starts. That includes when you close it yourself. It holds only the app\'s own steps, never your texts, questions, contacts or places, and stays on this phone. The last 5 are kept; the full record is at the bottom of this page.' }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'On the glasses now' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: inboxTitle }).style({ width: FULL, fontSize: 16 }),
        Space(4),
        Text({ str: inboxText }).style({ width: FULL, fontSize: 18 }),
        Space(20),
        Text({ str: 'Voice control' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Button({ label: voiceLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
          .onClick(() => toggleVoice()),
        Space(4),
        Text({ str: voiceStatus }).style({ width: FULL, fontSize: 13, textColor: 0x02c28d }),
        Space(10),
        Text({ str: 'Wake words' }).style({ width: FULL, fontSize: 15 }),
        Space(6),
        TextField({ bind: wakeText }).style({ width: FULL, height: 48, fontSize: 17 }),
        Space(8),
        Action('Save wake words', 'secondary', () => { void keepWake() }),
        Space(4),
        Text({ str: 'Type anything you like, such as "Hey Jarvis". Two real words work best: your phone has to be able to spell them. Clear the box and save to go back to "Hey Claude".' }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(10),
        Action('Teach it my voice', 'secondary', () => teach()),
        Space(4),
        Text({ str: teachLine }).style({ width: FULL, fontSize: 13, textColor: 0x02c28d }),
        Text({ str: 'If the wake words only work some of the time, tap this and say them five times. It remembers how your phone hears them from you.' }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(10),
        Text({ str: voiceHelp }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: 'It keeps the glasses\' mic open, except while Claude is answering: then the mic is off, and a press of the crown closes it. Having it open means their battery will run down faster. What it hears is turned into words on your phone and dropped. Only what follows the wake words is sent to Claude, and then everything said until the conversation ends: with "that is all", or after a minute and a half of quiet.' })
          .style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'Home screen' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Style(5),
        Space(8),
        Style(0),
        Space(8),
        Style(1),
        Space(8),
        Style(2),
        Space(8),
        Style(3),
        Space(8),
        Style(4),
        Space(4),
        Text({ str: 'Tap one and it comes up on the glasses. Turn the crown there to see the previews. Chat is your helper, with small icons for texts, events and tasks.' }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'Your helper' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Row({ align: 'center', justify: 'between' }, [
          Who(0, '@h-robot-idle.png'), Who(1, '@h-ghost-idle.png'), Who(2, '@h-alien-idle.png'), Who(3, '@h-spirit-idle.png'),
        ]).style({ width: FULL }),
        Space(8),
        Button({ label: whoLabels[4] }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 }).onClick(() => pickWho(4)),
        Space(8),
        Button({ label: motionLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 }).onClick(() => nextMotion()),
        Space(6),
        Text({ str: helperStatus }).style({ width: FULL, fontSize: 15 }),
        Space(4),
        Text({ str: 'It sits beside the conversation: listening, thinking, talking. Picking one shows it on the glasses for a few seconds. Its animations go over to the glasses once, in the background, each time DailyHUD starts; until then you see a picture. If the glasses cannot play a smooth one, the light one is used.' }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'The orb' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Button({ label: orbLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
          .onClick(() => { void toggleOrb() }),
        Space(20),
        Text({ str: 'Reading long texts and answers' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: scrollLabel }).style({ width: FULL, fontSize: 15 }),
        Space(6),
        Row({ align: 'center', justify: 'between' }, [
          Button({ label: '◀' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeScroll(-1)),
          Slider({ bind: scrollSteps, min: 0, max: SCROLL_MAX, step: 1 }).style({ width: Dimension.percent(0.58), height: 48 })
            .onEvent('valueChange', event => setScroll((event.data as { value: number }).value, false))
            .onEvent('valueCommit', event => setScroll((event.data as { value: number }).value)),
          Button({ label: '▶' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeScroll(1)),
        ]).style({ width: FULL }),
        Space(4),
        Space(8),
        Button({ label: styleLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
          .onClick(() => { void toggleScrollStyle() }),
        Space(8),
        Action('Show the scroll test on the glasses', 'secondary', () => scrollTest()),
        Space(6),
        Text({ str: 'Also how fast Claude\'s answers write themselves out. Slide left for faster, right for slower. All the way left turns it off. A change restarts whatever long text is on the glasses from the top.' })
          .style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'Text messages on the glasses' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: textLabel }).style({ width: FULL, fontSize: 15 }),
        Space(6),
        Row({ align: 'center', justify: 'between' }, [
          Button({ label: '◀' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeTextSize(-1)),
          Slider({ bind: textSteps, min: TEXT_MIN, max: TEXT_MAX, step: 1 }).style({ width: Dimension.percent(0.58), height: 48 })
            .onEvent('valueChange', event => setTextSize((event.data as { value: number }).value, false))
            .onEvent('valueCommit', event => setTextSize((event.data as { value: number }).value)),
          Button({ label: '▶' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeTextSize(1)),
        ]).style({ width: FULL }),
        Space(4),
        Text({ str: 'Sets the size of new-text pop-ups and of the Texts screen. Bigger letters show fewer lines at once, and longer texts scroll. Below 22, Claude\'s answers get smaller too.' })
          .style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(8),
        Button({ label: toneLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 }).onClick(() => toggleTone()),
        Space(4),
        Text({ str: 'For texts, pop-ups and answers. Soft uses less light, so letters glow less and look finer. The glasses have only one letter thickness.' })
          .style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'Top line on the glasses' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: 'Tap to turn a part on or off. What is left stays centered.' }).style({ width: FULL, fontSize: 15 }),
        Space(8),
        Toggle('time'),
        Space(8),
        Toggle('date'),
        Space(8),
        Toggle('temp'),
        Space(8),
        Toggle('battery'),
        Space(8),
        Button({ label: bellLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
          .onClick(() => { void toggleBell() }),
        Space(14),
        Text({ str: gapLabel }).style({ width: FULL, fontSize: 15 }),
        Space(6),
        Row({ align: 'center', justify: 'between' }, [
          Button({ label: '◀' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeGap(-1)),
          Slider({ bind: topGap, min: 0, max: GAP_MAX, step: 1 }).style({ width: Dimension.percent(0.58), height: 48 })
            .onEvent('valueChange', event => setGap((event.data as { value: number }).value, false))
            .onEvent('valueCommit', event => setGap((event.data as { value: number }).value)),
          Button({ label: '▶' }).design({ kind: 'secondary' }).style({ width: 56, height: 48, borderRadius: 12 })
            .onClick(() => nudgeGap(1)),
        ]).style({ width: FULL }),
        Space(12),
        Text({ str: weatherStatus }).style({ width: FULL, fontSize: 15 }),
        Space(8),
        Action('Update weather', 'secondary', () => { void updateWeather() }),
        Space(20),
        Text({ str: 'Microphone' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Button({ label: micLabel }).design({ kind: 'secondary' }).style({ width: FULL, height: 48, borderRadius: 12 })
          .onClick(() => { void toggleMic() }),
        Space(20),
        Text({ str: 'Mic log (last dictation)' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Action('Copy mic log', 'secondary', () => {
          void clipboard.write(micLog.get()).then(() => Toast.show('Mic log copied')).catch(() => Toast.show('Could not copy'))
        }),
        Space(6),
        Text({ str: micLog }).style({ width: FULL, fontSize: 12, textColor: 0xa0a0a0 }),
        Space(20),
        Text({ str: 'Crown' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: crownStatus }).style({ width: FULL, fontSize: 15 }),
        Space(4),
        Text({ str: keysSeen }).style({ width: FULL, fontSize: 13, textColor: 0xa0a0a0 }),
        Space(8),
        Action('Crown not moving the highlight? Switch mode', 'secondary', () => { void toggleCrownMode() }),
        Space(20),
        Text({ str: 'Crash log, in full' }).style({ width: FULL, fontSize: 14, textColor: 0xa0a0a0 }),
        Space(6),
        Text({ str: stopText }).style({ width: FULL, fontSize: 12, textColor: 0xa0a0a0 }),
        Space(8),
        Action('Clear crash log', 'secondary', () => { void clearStops().then(() => Toast.show('Crash log cleared')).catch(() => undefined) }),
        Space(24),
      ]).theme({ textColor: 0xe6e6e6 }).style({ width: FULL, padding: 16 }),
    ]).style({ width: FULL, height: FULL, background: 0x000000 })
  }
}
