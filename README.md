# DailyHUD

Texts, calls, tasks and Claude on RayNeo iO glasses.

**Status: early test version. Not released yet.**

DailyHUD has two parts:

- **Phone app** (Android 13 or newer recommended), in `app/`. It keeps your tasks and does the talking to other services.
- **Glasses app**, in `glasses-app/`. It runs in the RayNeo app and shows everything on the lens.

iPhone is not supported: it does not let an app see or answer other apps' notifications.

## What it does

- Shows new texts and lets you answer by voice. Text or call your starred contacts.
- Keeps a task list, added by voice or on the phone.
- Shows today's and tomorrow's calendar.
- Pops up notifications from other apps you pick (none until you pick them).
- Answers questions with Claude, using **your own Anthropic API key**. Claude can suggest a text, a call, a task or a calendar event; nothing happens until you press.

## Privacy

There is no DailyHUD server, account, ads or analytics. Tasks and your key stay on your phone; the key is encrypted with Android's Keystore.

Notifications from other apps and Google Maps directions go only to your glasses, never to Anthropic.

What leaves the phone:

| To | When | What |
|---|---|---|
| Anthropic | You ask Claude something | Your question and recent back-and-forth, open tasks, calendar through tomorrow, quick contact names, waiting texts |
| Anthropic | You dictate, with a key saved | The words, and quick contact names for spelling |
| Open-Meteo | Every 15 minutes while the glasses app runs, if you allow location | Your location rounded to about 7 miles, for the temperature |
| GitHub | About once a day, when you open the phone app | A request for the latest version number |

Speech is turned into words by your phone's own speech recognizer, which may use its maker's service. Texts and calls go through your phone and carrier as usual.

## Building

- Phone app: `gradle :app:testReleaseUnitTest :app:assembleRelease` (JDK 17). It comes out unsigned.
- Glasses app: in `glasses-app/`, `npm install`, then `npm run check`, `npm run sim` and `npm run build`.

DailyHUD is an independent project, not made or endorsed by RayNeo or Anthropic.
