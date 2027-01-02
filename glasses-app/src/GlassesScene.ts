import { Column, Dimension, ForEach, Image, Lottie, KeyEvent, Navigation, Row, Scroll, Space, Stack, Text, UIScene, type InputEvent, type ScrollController, type State, type UI } from 'rapp'
import {
  BLACK, GREEN, alertScroller, answerScroller, dictScroller, inboxScroller, ansNext, ansText, ansTitle, bellCount, bellOn, builtInFocus, calText, calTitle, callWho, cancelDictation, cardFont, cardFrame, cardLeft, cardLines, cardLong, cardScroller, cardShort, cardWho, confirmScroller, confirmText, confirmTitle, offerScroller,
  confirmYes, cornerLine, homeLine, offerAgain, dashText, navArrow, navArrowOn, navDistance, navRoad, orbOn, orbScale, ring1, ring2, ring3, textOn, tilePeople, tileTasks, tileTexts, tileToday, tileTomorrow, dictStatus, dictText, enter, inboxFont, inboxText, inboxTitle, moveHighlight, nav,
  nextLabel, peek, peopleText, peopleTitle, press, replyText, replyTitle, rings, run, taskText, taskTitle, useLabel, type Route,
} from './model'
import { counts, dashDate, dashStyleNow, dashTime, dashTitle, pvBody, pvHead, pvLine1, pvLine2, pvText, pvWho, strips, tones } from './model'
import { noteKey } from './crown'
import { hint, hintOn, pressed } from './model'
import { CHAT_HOME, WIDTHS, chatBody, chatHead, iconLit, room, shows } from './model'
import { micDot } from './voice'
import { readTone, CHAT, chatAsked, chatAskedH, chatSaid, chatSaidH, chatWas, chatWasH } from './model'
import { helperOn, motionFails, motionReady, motions, orbShown, stillOn, stillPic, type Motion } from './helper'
import { mark, oops } from './blackbox'

const FULL = Dimension.percent(1.0)

/** A button pressed through the glasses' own focus. */
function tap(screen: Route, i: number): void {
  pressed()
  try { run(screen, i) } catch (error) { oops('button', error) }
}
const DIM = 0x2ea646          // a dimmer green, for what matters less

// RayNeo's own guide for this lens: one green on black, no filled blocks, text at least 18 px,
// and keep clear of the edges (16 px left and right, 8 px top and bottom).
const EDGE = { left: 16, top: 8, right: 16, bottom: 8 }
const SCREEN = { width: FULL, height: FULL, padding: EDGE, background: BLACK }

// A command is a word with a thin line under it. The one a press will run has a bold bright bar there
// instead: the same mark the dashboard uses.
function Key(screen: Route, i: number, label: string | State<string>, width: number, fontSize = 20, height = 44): UI {
  const line = width - 16
  return Column({ align: 'center', justify: 'end' }, [
    Text({ str: label, maxLines: 1 }).style({ fontSize, textColor: GREEN }),
    Space(height > 40 ? 4 : 1),
    Stack({}, []).style({ width: line, height: 4, borderRadius: 2, background: { normal: rings[screen][i], focused: GREEN } }),
    Stack({}, []).style({ width: line, height: 2, background: DIM }),
  ]).style({ width, height, focusable: builtInFocus }).onClick(() => tap(screen, i))
}

/** A small button that is only there when it makes sense: left out, it takes no room. */
function Opt(screen: Route, i: number, label: string | State<string>): UI {
  return Stack({}, [
    Key(screen, i, label, WIDTHS[screen] ?? 62, 18, 30),
  ]).style({ width: room[screen]?.[i] ?? 62, height: 30, opacity: shows[screen]?.[i] ?? 1 })
}

// Every screen for talking or looking something up has the same shape: a title, the character on the left
// (see Helper), a box with the words, and small buttons centered under the box.
function Framed(title: State<string> | string, inside: () => UI, under: () => UI): UI {
  return Column({}, [
    Titled(title),
    Space(2),
    Boxed(inside),
    Space(2),
    Row({}, [Space(132), under()]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

function Boxed(inside: () => UI): UI {
  return Row({}, [
    Space(132),
    Stack({}, [
      Image({ res: '@chat-frame.svg' }).style({ width: 376, height: 142 }),
      inside(),
    ]).style({ width: 376, height: 142 }),
  ])
}
const UNDER = { width: 376, height: 30 }

// Words in the box that can be moved up by the app. The box never takes the glasses' own focus, so the crown
// keeps moving the highlight between buttons.
function BoxReader(text: State<string>, controller: ScrollController, fontSize: number | State<number> = 24): UI {
  return Scroll({ axis: 'vertical', controller }, [
    Text({ str: text }).style({ width: 354, fontSize, textColor: readTone }),
  ]).style({ width: 354, height: CHAT.view, focusable: false })
}

function BoxText(str: State<string>, fontSize: number, maxLines: number): UI {
  return Text({ str, maxLines }).style({ width: 354, height: CHAT.view, fontSize, textColor: readTone })
}

// The orb: three ring layers of one picture. Live, the whole thing swells and each ring brightens
// in turn; still, it is just the picture.
function Layer(res: string, glow: State<number>, size: number, live: boolean): UI {
  return live
    ? Image({ res }).style({ width: size, height: size }).animate({ opacity: glow }, { duration: 150, easing: 'linear' })
    : Image({ res }).style({ width: size, height: size })
}

function Orb(size: number, live: boolean): UI {
  return live
    ? Stack({}, [Layer('@orb3.png', ring3, size, true), Layer('@orb2.png', ring2, size, true), Layer('@orb1.png', ring1, size, true)])
      .style({ width: size, height: size })
      .animate({ scaleX: orbScale, scaleY: orbScale }, { duration: 150, easing: 'linear' })
    : Stack({}, [Layer('@orb3.png', ring3, size, false), Layer('@orb2.png', ring2, size, false), Layer('@orb1.png', ring1, size, false)])
      .style({ width: size, height: size })
}

// The words while dictating have two faces: a few of them while the mic is open or Claude is thinking, and
// then the whole text, which moves when it is long. Only one of the two is lit at a time.
function Words(): UI {
  return Stack({}, [
    Stack({}, [BoxReader(dictText, dictScroller)]).style({ width: 354, height: CHAT.view, opacity: textOn }),
    Text({ str: dictText, maxLines: 4 }).style({ width: 354, height: CHAT.view, fontSize: 24, textColor: GREEN, opacity: orbOn }),
  ]).style({ width: 354, height: CHAT.view })
}

// The top half of a tile: a live number, or the orb on the Claude tile.
function TileHead(top: State<string> | string | undefined, size: number): UI {
  return top === undefined ? Orb(44, false) : Text({ str: top, maxLines: 1 }).style({ fontSize: size, textColor: GREEN })
}

// A dashboard item: a live number (or the orb) over a short name, with no box around it. The
// selected one has a bold bar underneath. Names are a dimmer green so the numbers stand out.
function Tile(i: number, top: State<string> | string | undefined, name: string, width: number, size = 32): UI {
  return Column({ align: 'center' }, [
    Stack({}, [TileHead(top, size)]).style({ width, height: 46 }),
    Text({ str: name, maxLines: 1 }).style({ fontSize: 18, textColor: DIM }),
    Space(5),
    Stack({}, []).style({ width: Math.min(56, width - 12), height: 5, borderRadius: 3, background: { normal: rings.dash[i], focused: GREEN } }),
  ]).style({ width, height: 84, focusable: builtInFocus }).onClick(() => tap('dash', i))
}

// The time, date and temperature. The very same line, in the very same place, on the collapsed
// screen and on the dashboard, so it never moves when the dashboard opens.
// Voice control's mark, always in the top row: dim while it listens, bright while it hears you.
function Mic(): UI {
  return Image({ res: '@mic.svg' }).style({ width: 13, height: 20, opacity: micDot })
}

/** The top row of a screen that has a title instead of the time. */
function Titled(str: State<string> | string): UI {
  return Row({ align: 'center' }, [
    Text({ str, maxLines: 1 }).style({ width: 486, height: 28, fontSize: 22 }),
    Space(6),
    Mic(),
  ]).style({ width: 508, height: 28 })
}

function TopLine(line: State<string> = cornerLine): UI {
  // The bell and its count sit at the right-hand end. The same width is left empty at the other
  // end, so the time line itself stays dead center whether the bell is lit or not.
  return Row({ align: 'center', justify: 'center' }, [
    Space(35),
    Mic(),
    Space(8),
    Text({ str: line, maxLines: 1 }).style({ fontSize: 22, textColor: GREEN }),
    Space(6),
    Image({ res: '@bell.svg' }).style({ width: 22, height: 22, opacity: bellOn }),
    Space(4),
    Text({ str: bellCount, maxLines: 1 }).style({ width: 24, fontSize: 22, textColor: GREEN }),
  ])
}

// Collapsed. Almost all of the lens stays dark: one centered line at the top with the time, date,
// temperature and battery, then a bell with a count when texts are waiting. There are no buttons
// here; a press opens the dashboard.
// Directions take the top left corner: arrow, distance and road. The rest stays clear, with just the clock on top.
function Home(): UI {
  return Stack({ gravity: 'topStart' }, [
    Column({ align: 'center' }, [
      TopLine(homeLine),
      Space(8),
      // A fixed box: it starts out empty, and an empty line with no size of its own has no room to
      // show a line that arrives later.
      Text({ str: peek, maxLines: 3, align: 'center', gravity: 'topCenter' }).style({ width: 508, height: 160, fontSize: 24, textColor: GREEN }),
    ]).style({ width: FULL, height: FULL, padding: EDGE }),
    Column({}, [
      Row({ align: 'center' }, [
        Image({ res: navArrow }).style({ width: 48, height: 48, opacity: navArrowOn }),
        Space(8),
        Text({ str: navDistance, maxLines: 1, gravity: 'centerStart' }).style({ width: 112, height: 48, fontSize: 30, textColor: GREEN }),
      ]),
      Space(4),
      Text({ str: navRoad, maxLines: 3 }).style({ width: 300, height: 70, fontSize: 18, textColor: DIM }),
    ]).style({ width: 316, height: 150, padding: { left: 16, top: 6, right: 0, bottom: 0 } }),
  ]).style({ width: FULL, height: FULL, background: BLACK })
}

// Whatever comes in, the character says it: who it is from on top, the words in a speech bubble that flashes, and
// what to do about it. The words have two faces, and only one ever holds them: a short text stands still in the
// middle, a long one is in an area the app moves. Only the outline flashes, so they can be read from the start.
function Bubble(controller: ScrollController): UI {
  return Row({}, [
    Space(118),
    Stack({}, [
      Image({ res: '@bubble.svg' }).style({ width: 390, height: 142, opacity: cardFrame }),
      Stack({}, [
        Text({ str: cardShort, maxLines: cardLines, align: 'center', gravity: 'center' }).style({ width: 348, height: 126, fontSize: cardFont, textColor: readTone }),
        Scroll({ axis: 'vertical', controller }, [
          Text({ str: cardLong, align: 'center', gravity: 'topCenter' }).style({ width: 348, fontSize: cardFont, textColor: readTone }),
        ]).style({ width: 348, height: 126, focusable: false }),
      ]).style({ width: 390, height: 142, padding: { left: 27, top: 8, right: 15, bottom: 8 } }),
    ]).style({ width: 390, height: 142 }),
  ])
}

/** The name above a bubble, larger than a title. */
function From(str: State<string>): UI {
  return Row({ align: 'center' }, [
    Text({ str, maxLines: 1 }).style({ width: 486, height: 32, fontSize: 26, textColor: GREEN }),
    Space(6),
    Mic(),
  ]).style({ width: 508, height: 30 })
}

// A new text: Reply or Ignore.
function Card(): UI {
  return Column({}, [
    From(cardWho),
    Bubble(cardScroller),
    Space(2),
    Row({}, [Space(132), Row({ align: 'center', justify: 'center' }, [
      Key('card', 0, 'Reply', 108, 18, 30),
      Space(8),
      Key('card', 1, 'Ignore', 108, 18, 30),
    ]).style(UNDER)]),
  ]).style(SCREEN)
}

// A notification from another app: the app's name on top and one choice.
function AlertCard(): UI {
  return Column({}, [
    From(cardWho),
    Bubble(alertScroller),
    Space(2),
    Row({}, [Space(132), Row({ align: 'center', justify: 'center' }, [
      Key('alert', 0, 'Close', 108, 18, 30),
    ]).style(UNDER)]),
  ]).style(SCREEN)
}

// ---- The dashboard, in five styles -----------------------------------------------------------

const NAMES = ['Texts', 'Today', 'Tomorrow', 'Claude', 'People', 'Tasks', 'Close']

function Line(width: number, height: number): UI {
  return Stack({}, []).style({ width, height, background: DIM })
}

/** The bar under the highlighted item. */
function Bar(i: number, width: number, height = 4): UI {
  return Stack({}, []).style({ width, height, borderRadius: 2, background: { normal: rings.dash[i], focused: GREEN } })
}

// A name with its count at the far end; the highlighted one is bright, with a mark before it and a bar under it.
function Item(i: number, width: number, fontSize: number, height: number): UI {
  return Row({ align: 'start' }, [
    Text({ str: '›', maxLines: 1 }).style({ width: 16, fontSize, textColor: rings.dash[i] }),
    Column({}, [
      Text({ str: NAMES[i], maxLines: 1 }).style({ height: height - 5, fontSize, textColor: tones[i] }),
      Bar(i, Math.round(NAMES[i].length * fontSize * 0.5)),
    ]).style({ width: width - 52, height }),
    Stack({ gravity: 'topEnd' }, [
      Text({ str: counts[i], maxLines: 1 }).style({ fontSize, textColor: tones[i] }),
    ]).style({ width: 36, height }),
  ]).style({ width, height, focusable: builtInFocus }).onClick(() => tap('dash', i))
}

function CloseMark(): UI {
  return Column({ align: 'center' }, [
    Text({ str: '×', maxLines: 1 }).style({ height: 26, fontSize: 24, textColor: tones[6] }),
    Bar(6, 20),
  ]).style({ width: 28, height: 30, focusable: builtInFocus }).onClick(() => tap('dash', 6))
}

// A. The list down the left, and a roomy preview of the highlighted item beside it.
function SideDash(): UI {
  return Column({}, [
    Row({}, [
      Text({ str: dashTitle, maxLines: 1 }).style({ width: 455, height: 30, fontSize: 18, textColor: GREEN }),
      Mic(),
      Space(12),
      CloseMark(),
    ]),
    Row({}, [
      Column({}, [Item(3, 168, 20, 29), Item(0, 168, 20, 29), Item(1, 168, 20, 29), Item(2, 168, 20, 29), Item(4, 168, 20, 29), Item(5, 168, 20, 29)]).style({ width: 168, height: 174 }),
      Space(12),
      Line(1, 170),
      Space(14),
      // Two faces, and only one ever holds words: two texts, or a heading with what is under it.
      Stack({ gravity: 'topStart' }, [
        Column({}, [
          Text({ str: pvHead, maxLines: 1 }).style({ width: 312, height: 28, fontSize: 18, textColor: DIM }),
          Text({ str: pvBody, maxLines: 5 }).style({ width: 312, height: 142, fontSize: 20, textColor: GREEN }),
        ]),
        Column({}, [
          Text({ str: pvWho[0], maxLines: 1 }).style({ width: 312, height: 26, fontSize: 18, textColor: DIM }),
          Text({ str: pvText[0], maxLines: 2 }).style({ width: 312, height: 58, fontSize: 20, textColor: GREEN }),
          Text({ str: pvWho[1], maxLines: 1 }).style({ width: 312, height: 26, fontSize: 18, textColor: DIM }),
          Text({ str: pvText[1], maxLines: 2 }).style({ width: 312, height: 58, fontSize: 20, textColor: GREEN }),
        ]),
      ]).style({ width: 312, height: 172 }),
    ]),
  ]).style(SCREEN)
}

// B. A big clock, the items in two columns, and two lines of preview along the bottom.
function ClockDash(): UI {
  return Column({}, [
    Row({}, [
      Column({}, [
        Row({ align: 'start' }, [
          Text({ str: dashTime, maxLines: 1 }).style({ width: 160, height: 72, fontSize: 58, textColor: GREEN }),
          Mic(),
        ]),
        Text({ str: dashDate, maxLines: 2 }).style({ width: 176, height: 48, fontSize: 18, textColor: DIM }),
      ]).style({ width: 176, height: 122 }),
      Space(4),
      Column({}, [Space(6), Item(3, 134, 20, 36), Item(0, 134, 20, 36), Item(1, 134, 20, 36)]).style({ width: 134, height: 122 }),
      Space(8),
      Column({}, [Space(6), Item(2, 156, 20, 36), Item(4, 156, 20, 36), Item(5, 156, 20, 36)]).style({ width: 156, height: 122 }),
      Space(2),
      CloseMark(),
    ]),
    Line(508, 1),
    Space(8),
    Text({ str: pvLine1, maxLines: 1 }).style({ width: 508, height: 30, fontSize: 22, textColor: GREEN }),
    Text({ str: pvLine2, maxLines: 1 }).style({ width: 508, height: 28, fontSize: 20, textColor: DIM }),
  ]).style(SCREEN)
}

function StripItem(i: number, width: number): UI {
  return Column({ align: 'center' }, [
    Text({ str: strips[i], maxLines: 1 }).style({ height: 27, fontSize: 18, textColor: tones[i] }),
    Bar(i, width - 8),
  ]).style({ width, height: 32, focusable: builtInFocus }).onClick(() => tap('dash', i))
}

function Tick(): UI {
  return Row({}, [Space(2), Line(1, 18), Space(2)])
}

// C. Everything on one strip inside a head-up frame, with the preview in the middle.
function FrameDash(): UI {
  return Stack({}, [
    Image({ res: '@dash-frame.svg' }).style({ width: 540, height: 220 }),
    Column({ align: 'center' }, [
      Space(14),
      Row({ align: 'center' }, [
        Mic(),
        Space(8),
        Text({ str: dashTitle, maxLines: 1 }).style({ height: 28, fontSize: 18, textColor: GREEN }),
        Space(21),
      ]),
      Space(14),
      Row({ align: 'start' }, [
        StripItem(3, 66), Tick(), StripItem(0, 74), Tick(), StripItem(1, 78), Tick(), StripItem(2, 72), Tick(), StripItem(4, 90), Tick(), StripItem(5, 74), Tick(), StripItem(6, 24),
      ]),
      Space(16),
      Text({ str: pvLine1, maxLines: 1, align: 'center', gravity: 'center' }).style({ width: 484, height: 34, fontSize: 24, textColor: GREEN }),
      Text({ str: pvLine2, maxLines: 1, align: 'center', gravity: 'center' }).style({ width: 484, height: 30, fontSize: 20, textColor: DIM }),
    ]).style({ width: 540, height: 220 }),
  ]).style({ width: FULL, height: FULL, background: BLACK })
}

// D. Claude's orb large on the left, the rest beside it, and two lines of preview.
function OrbDash(): UI {
  return Column({}, [
    Stack({ gravity: 'centerEnd' }, [
      Row({ align: 'center' }, [
        Mic(),
        Space(8),
        Text({ str: dashTitle, maxLines: 1 }).style({ fontSize: 18, textColor: DIM }),
      ]),
    ]).style({ width: 508, height: 28 }),
    Row({}, [
      Column({ align: 'center' }, [
        Space(6),
        Orb(96, false),
        Text({ str: 'Claude', maxLines: 1 }).style({ height: 36, fontSize: 28, textColor: tones[3] }),
        Bar(3, 92, 5),
      ]).style({ width: 128, height: 168, focusable: builtInFocus }).onClick(() => tap('dash', 3)),
      Space(14),
      Column({}, [
        Space(4),
        Row({}, [
          Column({}, [Item(0, 168, 20, 32), Item(1, 168, 20, 32), Item(2, 168, 20, 32)]).style({ width: 168, height: 96 }),
          Space(24),
          Column({}, [Item(4, 168, 20, 32), Item(5, 168, 20, 32), Item(6, 168, 20, 32)]).style({ width: 168, height: 96 }),
        ]),
        Space(6),
        Line(366, 1),
        Space(6),
        Text({ str: pvLine1, maxLines: 1 }).style({ width: 366, height: 28, fontSize: 20, textColor: GREEN }),
        Text({ str: pvLine2, maxLines: 1 }).style({ width: 366, height: 26, fontSize: 18, textColor: DIM }),
      ]).style({ width: 366, height: 170 }),
    ]),
  ]).style(SCREEN)
}

// E. The dashboard: the top line, a row of tiles with live numbers, and two lines on what needs attention.
function ClassicDash(): UI {
  return Column({ align: 'center' }, [
    TopLine(),
    Space(14),
    Row({ align: 'center' }, [
      Tile(0, tileTexts, 'Texts', 70),
      Tile(1, tileToday, 'Today', 74, 26),
      Tile(2, tileTomorrow, 'Tomorrow', 92, 26),
      Tile(3, undefined, 'Claude', 74),
      Tile(4, tilePeople, 'People', 74),
      Tile(5, tileTasks, 'Tasks', 70),
      Tile(6, '×', 'Close', 52),
    ]),
    Space(10),
    Text({ str: dashText, maxLines: 2 }).style({ width: FULL, height: 52, fontSize: 20, textColor: DIM }),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// F. The chat home: the character and its box, with what matters now in it. The top row has small icons with
// counts. The crown goes over them and the box shows what is behind each; a press opens it.
function Icon(i: number, res: string): UI {
  return Column({ align: 'center' }, [
    Row({ align: 'center', justify: 'center' }, [
      Image({ res }).style({ width: 20, height: 20, opacity: iconLit[i] }),
      Space(5),
      Text({ str: counts[i], maxLines: 1 }).style({ width: 22, fontSize: 20, textColor: tones[i] }),
    ]).style({ width: 56, height: 25 }),
    Bar(i, 44, 3),
  ]).style({ width: 56, height: 28, focusable: builtInFocus }).onClick(() => tap('dash', i))
}

function ChatHome(): UI {
  return Column({}, [
    Row({ align: 'center' }, [
      Text({ str: dashTitle, maxLines: 1 }).style({ width: 315, height: 26, fontSize: 18, textColor: DIM }),
      Icon(0, '@i-texts.svg'),
      Icon(1, '@i-events.svg'),
      Icon(5, '@i-tasks.svg'),
      Space(12),
      Mic(),
    ]).style({ width: 508, height: 28 }),
    Space(2),
    Boxed(() => Column({}, [
      Text({ str: chatHead, maxLines: 1 }).style({ width: 354, height: 25, fontSize: 18, textColor: DIM }),
      Text({ str: chatBody, maxLines: 4 }).style({ width: 354, height: 109, fontSize: 21, textColor: readTone }),
    ]).style({ width: 354, height: CHAT.view })),
    Space(2),
    Row({}, [Space(132), Row({ align: 'center', justify: 'center' }, [
      Key('dash', 3, 'Talk', 108, 18, 30),
      Space(8),
      Key('dash', 6, 'Close', 108, 18, 30),
    ]).style(UNDER)]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// The style picked on the phone. The dashboard is built anew each time it opens, so a change shows at once.
function Dash(): UI {
  const style = dashStyleNow()
  if (style === CHAT_HOME) return ChatHome()
  if (style === 0) return SideDash()
  if (style === 1) return ClockDash()
  if (style === 2) return FrameDash()
  if (style === 3) return OrbDash()
  return ClassicDash()
}

// One task at a time. Next is the main button, so a stray press never marks one done.
function Tasks(): UI {
  return Framed(taskTitle, () => BoxText(taskText, 26, 4), () => Row({ align: 'center', justify: 'center' }, [
    Opt('tasks', 0, 'Next'),
    Opt('tasks', 2, 'Done'),
    Opt('tasks', 1, 'New'),
    Opt('tasks', 3, 'Back'),
  ]).style(UNDER))
}

// Quick contacts, one at a time. Next is the main button; turn the crown for Text or Call.
function People(): UI {
  return Framed(peopleTitle, () => BoxText(peopleText, 28, 3), () => Row({ align: 'center', justify: 'center' }, [
    Opt('people', 1, 'Text'),
    Opt('people', 0, 'Next'),
    Opt('people', 2, 'Call'),
    Opt('people', 3, 'Back'),
  ]).style(UNDER))
}

function Calendar(): UI {
  return Framed(calTitle, () => BoxText(calText, 20, 5), () => Row({ align: 'center', justify: 'center' }, [
    Opt('calendar', 0, 'More'),
    Opt('calendar', 1, 'Back'),
  ]).style(UNDER))
}

// A ringing call. Ignore is the main button: it only clears this screen, the phone keeps ringing.
function Call(): UI {
  return Framed('Incoming call', () => BoxText(callWho, 32, 3), () => Row({ align: 'center', justify: 'center' }, [
    Key('call', 0, 'Ignore', 108, 18, 30),
    Space(8),
    Key('call', 1, 'Answer', 108, 18, 30),
    Space(8),
    Key('call', 2, 'Decline', 108, 18, 30),
  ]).style(UNDER))
}

function Inbox(): UI {
  return Framed(inboxTitle, () => BoxReader(inboxText, inboxScroller, inboxFont), () => Row({ align: 'center', justify: 'center' }, [
    Opt('inbox', 0, 'Reply'),
    Opt('inbox', 1, 'Quick'),
    Opt('inbox', 2, nextLabel),
    Opt('inbox', 3, 'Done'),
    Opt('inbox', 5, 'New'),
    Opt('inbox', 4, 'Back'),
  ]).style(UNDER))
}

function QuickReply(): UI {
  return Framed(replyTitle, () => BoxText(replyText, 26, 4), () => Row({ align: 'center', justify: 'center' }, [
    Key('reply', 0, 'Use this', 108, 18, 30),
    Space(8),
    Key('reply', 1, 'Next', 108, 18, 30),
    Space(8),
    Key('reply', 2, 'Back', 108, 18, 30),
  ]).style(UNDER))
}

function Dictate(): UI {
  return Framed(dictStatus, () => Words(), () => Row({ align: 'center', justify: 'center' }, [
    Key('dictate', 0, useLabel, 108, 18, 30),
    Space(8),
    Key('dictate', 1, 'Retry', 108, 18, 30),
    Space(8),
    Key('dictate', 2, 'Cancel', 108, 18, 30),
  ]).style(UNDER))
}

// The conversation: what was said before, dim, then the question and its answer. Your own words are on the right.
function ChatBox(): UI {
  return Scroll({ axis: 'vertical', controller: answerScroller }, [
    Column({}, [
      Text({ str: chatWas, maxLines: 2, align: 'end' }).style({ width: 354, height: chatWasH, fontSize: 20, textColor: DIM }),
      Text({ str: chatSaid, maxLines: 3 }).style({ width: 354, height: chatSaidH, fontSize: 20, textColor: DIM }),
      Text({ str: chatAsked, maxLines: 2, align: 'end' }).style({ width: 354, height: chatAskedH, fontSize: 20, textColor: DIM }),
      Text({ str: ansText }).style({ width: 354, fontSize: 22, textColor: readTone }),
    ]).style({ width: 354 }),
  ]).style({ width: 354, height: CHAT.view, focusable: false })
}

// The character, or the orb. It sits outside the screens, so it stays loaded while they come and go, and is
// only lit where there is room for it: while you dictate, and in a conversation.
function Mover(motion: Motion): UI {
  return Lottie({ res: motion.file, autoplay: true, loop: true, controller: motion.control })
    .style({ width: 124, height: 124, opacity: motion.lit })
    .onEvent('lottieReady', () => motionReady(motion))
    .onEvent('lottieError', error => motionFails(motion, String((error as { code?: unknown })?.code ?? 'unknown')))
}

function Helper(): UI {
  return Stack({}, [
    Stack({}, [
      Image({ res: stillPic }).style({ width: 124, height: 124, opacity: stillOn }),
      ForEach(motions, motion => Mover(motion), motion => motion.key),
    ]).style({ width: 124, height: 124, opacity: helperOn }),
    Stack({}, [Orb(108, true)]).style({ width: 124, height: 124, opacity: orbShown }),
  ]).style({ width: 124, height: 124, translateX: 10, translateY: 40 })
}

// Claude's answer. "Reply" stays in the same conversation.
function Answer(): UI {
  return Column({}, [
    Titled(ansTitle),
    Space(2),
    Row({}, [
      Space(132),                                  // the character is here: see Helper
      Stack({}, [
        Image({ res: '@chat-frame.svg' }).style({ width: 376, height: 142 }),
        ChatBox(),
      ]).style({ width: 376, height: 142 }),
    ]),
    Space(2),
    Row({ align: 'center' }, [
      Space(150),                                  // centered under the box
      Key('answer', 0, ansNext, 108, 18, 30),
      Space(8),
      Key('answer', 1, 'Reply', 108, 18, 30),
      Space(8),
      Key('answer', 2, 'Back', 108, 18, 30),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// The first button does it (Send, or Done): one press. Turn the crown to reach Cancel.
function Confirm(): UI {
  return Framed(confirmTitle, () => BoxReader(confirmText, confirmScroller), () => Row({ align: 'center', justify: 'center' }, [
    Key('confirm', 0, confirmYes, 108, 18, 30),
    Space(8),
    Key('confirm', 1, 'Cancel', 108, 18, 30),
  ]).style(UNDER))
}

// The last step of a request made through Claude: Confirm (or Send), Retry, Cancel.
function Offer(): UI {
  return Framed(confirmTitle, () => BoxReader(confirmText, offerScroller), () => Row({ align: 'center', justify: 'center' }, [
    Key('offer', 0, confirmYes, 108, 18, 30),
    Space(8),
    Key('offer', 1, offerAgain, 108, 18, 30),
    Space(8),
    Key('offer', 2, 'Cancel', 108, 18, 30),
  ]).style(UNDER))
}

export class GlassesScene extends UIScene {
  private lastPress = 0
  private lastTurn = { code: 0, at: 0 }

  // In highlight mode no button takes the glasses' own focus, so every crown event lands here:
  // a press runs the highlighted button, a turn moves the highlight.
  // In built-in focus mode only a press with nothing focused lands here; it runs the main button.
  protected override onInputEvent(event: InputEvent): void {
    try { this.key(event) } catch (error) { oops('crown', error) }
  }

  protected override onError(error: Error): void { oops('glasses screen', error) }

  private key(event: InputEvent): void {
    if (!(event instanceof KeyEvent)) return
    const now = Date.now()
    const step = noteKey(event.code)
    if (step === 0) {                                  // the press
      if (event.repeat || now - this.lastPress < 500) return
      this.lastPress = now
      mark('press')
      press()
      return
    }
    if (builtInFocus.get()) return
    // The same key twice within a few hundredths of a second is one turn reported twice.
    if (event.code === this.lastTurn.code && now - this.lastTurn.at < 60) return
    this.lastTurn = { code: event.code, at: now }
    moveHighlight(step)
  }

  protected override buildContent(): UI {
    this.setFocusWrapEnabled(true)
    enter()
    return Stack({ gravity: 'topStart' }, [
      Navigation({ controller: nav }, {
      home: Home,
      card: Card,
      alert: AlertCard,
      dash: Dash,
      inbox: Inbox,
      tasks: Tasks,
      calendar: Calendar,
      call: Call,
      reply: QuickReply,
      dictate: Dictate,
      answer: Answer,
      people: People,
      confirm: Confirm,
      offer: Offer,
    }).onEvent('change', event => {
      // The glasses' own Back gesture also changes the screen: stop the mic, reset the highlight.
      const change = event.data as { operation?: string; reason?: string; from?: { name?: string } }
      if (change?.reason !== 'back') return
      if (change.from?.name === 'dictate') void cancelDictation()
      if (change.from?.name === 'card' || change.from?.name === 'alert') cardLeft()
      enter()
    }).style({ width: FULL, height: FULL }),
      Helper(),
      // A short message along the bottom, for things done without a press.
      Stack({}, [
        Text({ str: hint, maxLines: 1 }).style({ fontSize: 20, textColor: GREEN }),
      ]).style({ width: 508, height: 32, background: BLACK, borderRadius: 8, opacity: hintOn, translateX: 16, translateY: 182 }),
    ]).style({ width: FULL, height: FULL })
  }
}
