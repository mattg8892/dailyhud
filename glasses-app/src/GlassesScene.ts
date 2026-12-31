import { Column, Custom, Dimension, Image, KeyEvent, Navigation, Row, Scroll, Space, Stack, Text, UIScene, type InputEvent, type ScrollController, type State, type UI } from 'rapp'
import {
  BLACK, GREEN, alertScroller, answerScroller, dictScroller, inboxScroller, ansNext, ansText, ansTitle, bellCount, bellOn, builtInFocus, calText, calTitle, callWho, cancelDictation, cardFont, cardFrame, cardLeft, cardLines, cardLong, cardScroller, cardShort, cardWho, confirmText, confirmTitle,
  confirmYes, cornerLine, homeLine, offerAgain, dashText, navArrow, navArrowOn, navDistance, navRoad, orbOn, orbScale, ring1, ring2, ring3, textOn, tilePeople, tileTasks, tileTexts, tileToday, tileTomorrow, dictStatus, dictText, enter, inboxFont, inboxText, inboxTitle, moveHighlight, nav,
  nextLabel, peek, peopleText, peopleTitle, press, replyText, replyTitle, rings, run, taskText, taskTitle, useLabel, type Route,
} from './model'
import { noteKey } from './crown'
import { drawPlain, drawSheet } from './map'
import { GLIDE_MS, MARKER, SHEET, WINDOW, ZOOM, mapOn, mapTurn, plainOn, plainPrint, prints, sheetOn, slideX, slideY } from './trip'

const FULL = Dimension.percent(1.0)
const DIM = 0x2ea646          // a dimmer green, for what matters less

// RayNeo's own guide for this lens: one green on black, no filled blocks, text at least 18 px,
// and keep clear of the edges (16 px left and right, 8 px top and bottom).
const EDGE = { left: 16, top: 8, right: 16, bottom: 8 }
const SCREEN = { width: FULL, height: FULL, padding: EDGE, background: BLACK }
const TITLE = { width: FULL, height: 28, fontSize: 22 }
const BODY = { width: FULL, height: 112, fontSize: 28 }    // three lines
const BODY4 = { width: FULL, height: 116, fontSize: 22 }   // four smaller lines, for summaries

// Three lines of body text that can be moved up by the app (auto-scroll). It never takes the
// glasses' own focus, so the crown keeps moving the highlight between buttons.
function Reader(text: State<string>, controller: ScrollController, fontSize: number | State<number> = 28): UI {
  return Scroll({ axis: 'vertical', controller }, [
    Text({ str: text }).style({ width: FULL, fontSize }),
  ]).style({ width: FULL, height: 112, focusable: false })
}

// A command is a word with a thin line under it. The one a press will run has a bold bright bar there
// instead: the same mark the dashboard uses.
function Key(screen: Route, i: number, label: string | State<string>, width: number, fontSize = 20, height = 44): UI {
  const line = width - 16
  return Column({ align: 'center', justify: 'end' }, [
    Text({ str: label, maxLines: 1 }).style({ fontSize, textColor: GREEN }),
    Space(height > 40 ? 4 : 1),
    Stack({}, []).style({ width: line, height: 4, borderRadius: 2, background: { normal: rings[screen][i], focused: GREEN } }),
    Stack({}, []).style({ width: line, height: 2, background: DIM }),
  ]).style({ width, height, focusable: builtInFocus }).onClick(() => run(screen, i))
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

// The middle of a screen that has two faces: the full text, or (while the mic is open or Claude is
// thinking) the orb with a few words beside it. Only one of the two is lit at a time.
function OrbOrText(full: () => UI, words: State<string>): UI {
  return Stack({}, [
    Stack({}, [full()]).style({ width: FULL, height: 112, opacity: textOn }),
    Row({ align: 'center' }, [
      Orb(108, true),
      Space(16),
      Text({ str: words, maxLines: 4 }).style({ width: 380, height: 112, fontSize: 24, textColor: GREEN }),
    ]).style({ width: FULL, height: 112, opacity: orbOn }),
  ]).style({ width: FULL, height: 112 })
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
  ]).style({ width, height: 84, focusable: builtInFocus }).onClick(() => run('dash', i))
}

// The time, date and temperature. The very same line, in the very same place, on the collapsed
// screen and on the dashboard, so it never moves when the dashboard opens.
function TopLine(line: State<string> = cornerLine): UI {
  // The bell and its count sit at the right-hand end. The same width is left empty at the other
  // end, so the time line itself stays dead center whether the bell is lit or not.
  return Row({ align: 'center', justify: 'center' }, [
    Space(56),
    Text({ str: line, maxLines: 1 }).style({ fontSize: 22, textColor: GREEN }),
    Space(6),
    Image({ res: '@bell.svg' }).style({ width: 22, height: 22, opacity: bellOn }),
    Space(4),
    Text({ str: bellCount, maxLines: 1 }).style({ width: 24, fontSize: 22, textColor: GREEN }),
  ])
}

// One sheet of the mini map. It is drawn once; the glasses slide it along by themselves.
function Sheet(i: 0 | 1): UI {
  return Stack({}, [
    Custom({ bind: prints[i], draw: ({ canvas, rect, context }) => { if (rect && context.n > 0) drawSheet(canvas, rect, i) } })
      .style({ width: SHEET, height: SHEET })
      .animate({ translateX: slideX[i], translateY: slideY[i] }, { duration: GLIDE_MS, easing: 'linear' }),
  ]).style({ width: SHEET, height: SHEET }).animate({ opacity: sheetOn[i] }, { duration: 200, easing: 'linear' })
}

function Black(x: number, y: number, width: number, height: number): UI {
  return Stack({}, []).style({ width, height, background: BLACK, layoutGravity: 'topStart', translateX: x, translateY: y })
}

// The mini map, top right. The sheets turn about the marker so the way ahead is always up. They are
// larger than the window, and black (which this lens does not light at all) covers what sticks out.
function MiniMap(): UI {
  const right = WINDOW.x + WINDOW.w
  const bottom = WINDOW.y + WINDOW.h
  return Stack({ gravity: 'topStart' }, [
    Stack({}, [
      Stack({}, [
        Stack({}, [Sheet(0), Sheet(1)]).style({ width: SHEET, height: SHEET }).animate({ rotation: mapTurn }, { duration: GLIDE_MS, easing: 'linear' }),
      ]).style({ width: SHEET, height: SHEET, scaleX: ZOOM, scaleY: ZOOM }),
    ]).style({ width: SHEET, height: SHEET, layoutGravity: 'topStart', translateX: MARKER.x - SHEET / 2, translateY: MARKER.y - SHEET / 2 }),
    Custom({ bind: plainPrint, draw: ({ canvas, rect, context }) => { if (rect && context.n > 0) drawPlain(canvas, rect) } })
      .style({ width: WINDOW.w, height: WINDOW.h, layoutGravity: 'topStart', translateX: WINDOW.x, translateY: WINDOW.y, opacity: plainOn }),
    Black(0, 0, WINDOW.x, 220),
    Black(right, 0, 540 - right, 220),
    Black(WINDOW.x, 0, WINDOW.w, WINDOW.y),
    Black(WINDOW.x, bottom, WINDOW.w, 220 - bottom),
    Image({ res: '@map-frame.svg' }).style({ width: WINDOW.w, height: WINDOW.h, layoutGravity: 'topStart', translateX: WINDOW.x, translateY: WINDOW.y }),
    Image({ res: '@map-me.svg' }).style({ width: 22, height: 22, layoutGravity: 'topStart', translateX: MARKER.x - 11, translateY: MARKER.y - 11 }),
  ]).style({ width: 540, height: 220, opacity: mapOn })
}

// Collapsed. Almost all of the lens stays dark: one centered line at the top with the time, date,
// temperature and battery, then a bell with a count when texts are waiting. There are no buttons
// here; a press opens the dashboard.
// Directions take the two top corners: arrow, distance and road on the left, the mini map on the right.
// The middle stays clear, with just the clock on top.
function Home(): UI {
  return Stack({ gravity: 'topStart' }, [
    MiniMap(),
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
      Text({ str: navRoad, maxLines: 3 }).style({ width: 168, height: 70, fontSize: 18, textColor: DIM }),
    ]).style({ width: 184, height: 150, padding: { left: 16, top: 6, right: 0, bottom: 0 } }),
  ]).style({ width: FULL, height: FULL, background: BLACK })
}

// One line in the middle, as wide as the box of the new-text card, so the two always line up. The line
// is only as wide as its words and the area around it centers it: text that fills its area starts at
// the left whatever its own alignment says.
function Middle(str: State<string> | string, height: number, fontSize: number, textColor: number): UI {
  return Stack({ gravity: 'center' }, [
    Text({ str, maxLines: 1 }).style({ fontSize, textColor }),
  ]).style({ width: 480, height })
}

// The outlined box of a pop-up. It has two faces, and only one ever holds words: a short text stands
// still in the middle, a long one is in an area the app moves.
function CardBox(controller: ScrollController): UI {
  return Stack({}, [
    Stack({}, [
      Stack({}, []).style({ width: FULL, height: FULL, background: BLACK, borderRadius: 11 }),
    ]).style({ width: FULL, height: FULL, padding: 3, background: GREEN, borderRadius: 14, opacity: cardFrame }),
    Stack({}, [
      Text({ str: cardShort, maxLines: cardLines, align: 'center', gravity: 'center' }).style({ width: 456, height: 84, fontSize: cardFont, textColor: GREEN }),
      Scroll({ axis: 'vertical', controller }, [
        Text({ str: cardLong, align: 'center', gravity: 'topCenter' }).style({ width: 456, fontSize: cardFont, textColor: GREEN }),
      ]).style({ width: 456, height: 84, focusable: false }),
    ]).style({ width: 480, height: 98, padding: { left: 12, top: 7, right: 12, bottom: 7 } }),
  ]).style({ width: 480, height: 98 })
}

// A new text: who it is from, the words in an outlined box, and Reply or Ignore. The time line on
// top stays exactly where it is. Only the outline flashes, so the words can be read from the start.
function Card(): UI {
  return Column({ align: 'center' }, [
    TopLine(),
    Space(2),
    Middle(cardWho, 40, 32, GREEN),
    Space(2),
    CardBox(cardScroller),
    Space(2),
    Row({ align: 'center', justify: 'center' }, [
      Key('card', 0, 'Reply', 120, 18, 32),
      Space(40),
      Key('card', 1, 'Ignore', 120, 18, 32),
    ]),
  ]).style(SCREEN)
}

// A notification from another app: the same pop-up, with the app's name on top and one choice.
function AlertCard(): UI {
  return Column({ align: 'center' }, [
    TopLine(),
    Space(2),
    Middle(cardWho, 40, 32, GREEN),
    Space(2),
    CardBox(alertScroller),
    Space(2),
    Row({ align: 'center', justify: 'center' }, [
      Key('alert', 0, 'Close', 120, 18, 32),
    ]),
  ]).style(SCREEN)
}

// The dashboard: the top line, a row of tiles with live numbers, and two lines on what needs attention.
function Dash(): UI {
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

// One task at a time. Next is the main button, so a stray press never marks one done.
function Tasks(): UI {
  return Column({}, [
    Text({ str: taskTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: taskText, maxLines: 3 }).style(BODY),
    Space(8),
    Row({ align: 'center' }, [
      Key('tasks', 0, 'Next', 121),
      Space(8),
      Key('tasks', 1, 'New', 121),
      Space(8),
      Key('tasks', 2, 'Complete', 121),
      Space(8),
      Key('tasks', 3, 'Back', 121),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// Quick contacts, one at a time. Next is the main button; turn the crown for Text or Call.
function People(): UI {
  return Column({}, [
    Text({ str: peopleTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: peopleText, maxLines: 3 }).style({ width: FULL, height: 112, fontSize: 30 }),
    Space(8),
    Row({ align: 'center' }, [
      Key('people', 0, 'Next', 121),
      Space(8),
      Key('people', 1, 'Text', 121),
      Space(8),
      Key('people', 2, 'Call', 121),
      Space(8),
      Key('people', 3, 'Back', 121),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

function Calendar(): UI {
  return Column({}, [
    Text({ str: calTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: calText, maxLines: 4 }).style(BODY4),
    Space(8),
    Row({ align: 'center' }, [
      Key('calendar', 0, 'Back', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// A ringing call. Ignore is the main button: it only clears this screen, the phone keeps ringing.
function Call(): UI {
  return Column({}, [
    Text({ str: 'Incoming call', maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: callWho, maxLines: 2 }).style({ width: FULL, height: 112, fontSize: 32 }),
    Space(8),
    Row({ align: 'center' }, [
      Key('call', 0, 'Ignore', 164),
      Space(8),
      Key('call', 1, 'Answer', 164),
      Space(8),
      Key('call', 2, 'Decline', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

function Inbox(): UI {
  return Column({}, [
    Text({ str: inboxTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Reader(inboxText, inboxScroller, inboxFont),
    Space(8),
    Row({ align: 'center' }, [
      Key('inbox', 0, 'Reply', 96, 18),
      Space(7),
      Key('inbox', 1, 'Quick', 96, 18),
      Space(7),
      Key('inbox', 2, nextLabel, 96, 18),
      Space(7),
      Key('inbox', 3, 'Ignore', 96, 18),
      Space(7),
      Key('inbox', 4, 'Back', 96, 18),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

function QuickReply(): UI {
  return Column({}, [
    Text({ str: replyTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: replyText, maxLines: 3 }).style(BODY),
    Space(8),
    Row({ align: 'center' }, [
      Key('reply', 0, 'Use this', 164),
      Space(8),
      Key('reply', 1, 'Next', 164),
      Space(8),
      Key('reply', 2, 'Back', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

function Dictate(): UI {
  return Column({}, [
    Text({ str: dictStatus, maxLines: 1 }).style(TITLE),
    Space(6),
    OrbOrText(() => Reader(dictText, dictScroller), dictText),
    Space(8),
    Row({ align: 'center' }, [
      Key('dictate', 0, useLabel, 164),
      Space(8),
      Key('dictate', 1, 'Retry', 164),
      Space(8),
      Key('dictate', 2, 'Cancel', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// Claude's answer, a page at a time. "Follow up" stays in the same conversation.
function Answer(): UI {
  return Column({}, [
    Text({ str: ansTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    OrbOrText(() => Reader(ansText, answerScroller), ansText),
    Space(8),
    Row({ align: 'center' }, [
      Key('answer', 0, ansNext, 164),
      Space(8),
      Key('answer', 1, 'Follow up', 164),
      Space(8),
      Key('answer', 2, 'Back', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// The first button does it (Send, or Done): one press. Turn the crown to reach Cancel.
function Confirm(): UI {
  return Column({}, [
    Text({ str: confirmTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: confirmText, maxLines: 3 }).style(BODY),
    Space(8),
    Row({ align: 'center' }, [
      Key('confirm', 0, confirmYes, 164),
      Space(8),
      Key('confirm', 1, 'Cancel', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

// The last step of a request made through Claude: Confirm (or Send), Retry, Cancel.
function Offer(): UI {
  return Column({}, [
    Text({ str: confirmTitle, maxLines: 1 }).style(TITLE),
    Space(6),
    Text({ str: confirmText, maxLines: 3 }).style(BODY),
    Space(8),
    Row({ align: 'center' }, [
      Key('offer', 0, confirmYes, 164),
      Space(8),
      Key('offer', 1, offerAgain, 164),
      Space(8),
      Key('offer', 2, 'Cancel', 164),
    ]),
  ]).theme({ textColor: GREEN }).style(SCREEN)
}

export class GlassesScene extends UIScene {
  private lastPress = 0
  private lastTurn = { code: 0, at: 0 }

  // In highlight mode no button takes the glasses' own focus, so every crown event lands here:
  // a press runs the highlighted button, a turn moves the highlight.
  // In built-in focus mode only a press with nothing focused lands here; it runs the main button.
  protected override onInputEvent(event: InputEvent): void {
    if (!(event instanceof KeyEvent)) return
    const now = Date.now()
    const step = noteKey(event.code)
    if (step === 0) {                                  // the press
      if (event.repeat || now - this.lastPress < 500) return
      this.lastPress = now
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
    return Navigation({ controller: nav }, {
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
    }).style({ width: FULL, height: FULL })
  }
}
