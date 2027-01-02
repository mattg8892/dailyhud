# DailyHUD

Texts, calls, tasks and Claude on RayNeo iO glasses.

**Status: early test version. Not released yet.**

DailyHUD has two parts:

- **Phone app** (Android 13 or newer recommended), in `app/`. It keeps your tasks and does the talking to other services.
- **Glasses app**, in `glasses-app/`. It runs in the RayNeo app and shows everything on the lens.

iPhone is not supported: it does not let an app see or answer other apps' notifications.

## What it does

- Shows new texts and lets you answer by voice. Text or call your starred contacts.
- Optional voice control, off until you turn it on: say "Hey Claude" (or wake words of your own) and what you want, or just say the button on screen.
- Optional talking back (a test, off until you turn it on): reads Claude's answers aloud in your Bluetooth headphones, with a voice that runs on the phone.
- Keeps a task list, added by voice or on the phone.
- Shows today's and tomorrow's calendar.
- Turn-by-turn directions, started by voice, by typing a place, or by dropping a pin on a map in the phone app, using **your own free TomTom API key**. Or the next turn from Google Maps.
- Pops up notifications from other apps you pick (none until you pick them).
- Answers questions with Claude, using **your own Anthropic API key**. Claude can suggest a text, a call, a task or a calendar event; nothing happens until you press.
- Controls Philips Hue lights by voice, through your own Hue Bridge on your home network. These change right away, without a press.

## Privacy

There is no DailyHUD server, account, ads or analytics. Tasks and your keys stay on your phone; the keys are encrypted with Android's Keystore.

Notifications from other apps and Google Maps directions go only to your glasses, never to Anthropic.

What leaves the phone:

| To | When | What |
|---|---|---|
| Anthropic | You ask Claude something | Your question and recent back-and-forth, open tasks, calendar through tomorrow, quick contact names, waiting texts, and, with a Hue Bridge connected, the names of your rooms, lights and scenes and what is on |
| Anthropic | A question depends on where you are and you did not name a place | Your rough location (within about 7 miles) |
| Anthropic | You dictate, with a key saved | The words, and quick contact names for spelling |
| Open-Meteo | Every 15 minutes while the glasses app runs, if you allow location | Your location rounded to about 7 miles, for the temperature |
| TomTom | You search, drop a pin, ask for directions, or leave the route | The place you asked for, where you are, your direction of travel, where you are going |
| Your Hue Bridge | You ask for a light, or start a question | The command, or a request for how the lights are. It stays on your home network |
| OpenFreeMap | The Go map is open | Which squares of map to load, for the area you are looking at |
| GitHub | About once a day, when you open the phone app | A request for the latest version number |

The glasses app keeps a short crash log on the phone: its own steps (which screen, mic on or off, errors), never your words, contacts or places. It is not sent anywhere; you can copy or clear it on the DailyHUD page in the RayNeo app.

With voice control on, the glasses' microphone stays open, except while Claude is answering. What it hears is turned into words by the recognizer on the phone itself, never an online one, and then dropped. Only what follows the wake words is sent to Anthropic, and then what is said until that conversation ends (with "that is all", or after a minute and a half of quiet).

Other speech is turned into words by your phone's own speech recognizer, which may use its maker's service. Texts and calls go through your phone and carrier as usual.

## Building

- Phone app: `gradle :app:testReleaseUnitTest :app:assembleRelease` (JDK 17). It comes out unsigned.
- Glasses app: in `glasses-app/`, `npm install`, then `npm run check`, `npm run sim` and `npm run build`.

Map: [OpenFreeMap](https://openfreemap.org) © [OpenMapTiles](https://www.openmaptiles.org/), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). Directions: © TomTom. The phone app's map is drawn by [MapLibre GL JS](https://maplibre.org) (BSD license, in `app/src/main/assets/map`).

Directions are an aid only. Follow the road, the signs and your car first.

DailyHUD is an independent project, not made or endorsed by RayNeo, Anthropic, TomTom or Philips Hue.
