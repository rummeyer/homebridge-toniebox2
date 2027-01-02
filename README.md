
<p align="center">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/icon.png" alt="" width="120" height="120">
</p>

<h1 align="center">homebridge-toniebox2</h1>

<p align="center">
  The <b>Toniebox 2</b> in the Apple Home app: its <b>volume</b>, <b>play and pause</b>, <b>how far the story is</b> and a jump to any chapter, the <b>sleep timer</b>, a <b>wake-up alarm</b>, the <b>tonie</b> on it and its <b>battery</b> &mdash; live, as the tonies app sees it. And its <b>settings</b>: highest volumes, light ring, night light.
</p>

<p align="center">
  <a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-toniebox2.json&style=flat" alt="Certified by Homebridge"></a>
  <a href="https://www.npmjs.com/package/homebridge-toniebox2"><img src="https://img.shields.io/npm/v/homebridge-toniebox2?label=npm" alt="npm"></a>
  <a href="https://www.npmjs.com/package/homebridge-toniebox2"><img src="https://img.shields.io/npm/dt/homebridge-toniebox2" alt="Downloads"></a>
  <a href="https://github.com/rummeyer/homebridge-toniebox2/actions/workflows/build.yml"><img src="https://github.com/rummeyer/homebridge-toniebox2/actions/workflows/build.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/rummeyer/homebridge-toniebox2/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue" alt="Licence"></a>
  <img src="https://img.shields.io/badge/homebridge-%E2%89%A5%202.0.0-purple" alt="Homebridge 2.0.0+">
  <img src="https://img.shields.io/badge/node-22%20%7C%2024%20%7C%2026-green" alt="Node 22, 24 or 26">
</p>

<p align="center">
  <a href="https://buymeacoffee.com/rummeyer"><img src="https://img.shields.io/badge/donate-Buy%20Me%20a%20Coffee-yellow" alt="Buy Me a Coffee"></a>
</p>

---

Sign in with your **tonies account**, and each of your Tonieboxen 2 — found
in the account, nothing else to enter — becomes an accessory in HomeKit: a
**light** whose brightness is the **volume**, a **light** whose brightness is
**how far the story is** — slide it to jump to a chapter — a **switch** that
plays and pauses, switches that **skip a chapter**, **start over**, **repeat**
the story, run the **sleep timer** or set the **wake-up alarm**, **sensors**
for the tonie on the box and for the box being online, and the **battery**. What the box does
— a tonie put on, the volume turned at its ears, the battery running low —
shows in the Home app within a second.

The plugin's own settings page sets what the tonies app sets: the **highest
volume** on speaker and headphones, the **light ring**, and the same at
**bedtime** with the **night light** — beside each, what the box has now —
and the **alarm**: its time, tone, volume and sunrise light.

And it does what the box does not do itself: it can **keep the box awake**, so
that HomeKit reaches it, have every tonie **go on at its last chapter**, and
show **how long each tonie was listened to**.

The plugin talks to the box the way the tonies app does: through the
**tonies cloud**, which the box stays connected to. Nothing to install on the
box, nothing to open up.

> **Unofficial.** This plugin is not made, endorsed or supported by
> tonies GmbH. "Toniebox" and "tonies" are trademarks of tonies GmbH. It uses
> the tonies cloud as the app does, with your own account; tonies may change
> it at any time.

## Contents

- [In the Home app](#in-the-home-app)
  - [As an audio receiver](#as-an-audio-receiver)
- [Requirements](#requirements)
- [Installation](#installation)
- [Setting up](#setting-up)
- [Settings](#settings)
  - [Box settings](#box-settings)
  - [The alarm](#the-alarm)
- [Statistics](#statistics)
- [How it works](#how-it-works)
- [Your account](#your-account)
- [Troubleshooting](#troubleshooting)
- [Protocol notes](#protocol-notes)
- [Development](#development)
- [Support](#support)
- [Licence](#licence)

## In the Home app

Each box of your account is an accessory of its own, named as it is in the
tonies app. Rename it, or any of its controls, in the Home app as you like: the
plugin never names them again.

| In HomeKit | |
|---|---|
| **Light *Volume*** | Its brightness is the volume, 0–100 %. Off is silent; on again returns to the last volume. Set, it snaps to the box's nearest step |
| **Light *Chapter*** | Its brightness is how far the story is, by time: it moves on as the tonie plays, and stays while it is paused. The chapter lengths are learned while listening — the box tells the length of the chapter it plays; a chapter not heard yet counts as long as those heard are on average, so the light gets exact once a story has been heard through; a length learned that makes the estimate smaller holds the light until the place has caught up, rather than sending it back. No more is asked of the cloud for it. At least 1 % (the Home app shows no light on at 0 %), at most 99 % while playing — 100 % only once the tonie has played to its end, so an automation at 100 % (start over, say) never cuts off the last chapter; the switch *Repeat* does so without one. Slide it to jump to the beginning of the chapter that place of the story is in — the box starts a chapter only from its beginning; within the chapter playing, nothing happens, rather than starting it again. 100 % jumps to the last chapter. Before a length is known it goes by chapters, each where it starts (chapter 8 of 14 50 %), and sliding jumps to the chapter nearest. On and off play and pause |
| **Switch *Playback*** | On while the box plays: a tonie on it, not paused, not at its end. Off pauses, on plays |
| **Switch *Repeat*** | While on, the tonie starts over each time it has played to its end, for at most the hours [set](#settings). It can be switched while the box is offline, and stays as it is over a restart |
| **Switch *Sleep Timer*** | On while the sleep timer runs. On starts it for the length set under [Box settings](#box-settings) — else the length set in the tonies app — off stops it |
| **Switch *Alarm*** | On while the wake-up alarm is set. On sets it for the next alarm time under [Box settings](#box-settings) — tonight's 7:00 tomorrow morning — off clears it. Only with an alarm time |
| **Occupancy sensor *Tonie*** | Occupied while a tonie stands on the box |
| **Occupancy sensor *Online*** | Occupied while the box is online, free while it is not |
| **Occupancy sensor *Battery Low*** | Occupied while the battery is below 10 % and not charging |
| **Switches *Next / Previous Chapter*, *Start Over*** | Skip a chapter forward or back, or start the story over, then turn back off on their own. *Previous* starts the chapter again once more than 10 % of it has played, else goes to the chapter before |
| **Battery** | Its level, *low* below 10 % unless charging, and whether it charges |

The volume is a light because the Home app has no volume control it shows for
a speaker of this kind; a light's slider does the job, in automations too.
The iPhone's remote does have one: see [As an audio receiver](#as-an-audio-receiver).

The box keeps its own limits: the **highest volume** — set in the tonies app
or under [Box settings](#box-settings) — and the bedtime one, hold whatever
HomeKit asks for.

While a box is offline — asleep, out of Wi-Fi, its battery empty — it shows
as *Not Responding* in the Home app, rather than the values it last reported,
which would be what it was, not what it is. Only the sensor **Online**, which
turns free then, the switch **Alarm**, which is set while the box sleeps and
given to it once it wakes, and the switch **Repeat** go on answering. A sleeping box cannot
be woken from afar, not by the tonies app either: press an ear. A short break
of the connection to the cloud, a minute's Wi-Fi hiccup, does not count: a box
counts as offline only after 30 seconds without a connection.

### As an audio receiver

With *Expose as audio receiver* ticked in the [settings](#settings), each box
is there a second time, as an audio receiver — the kind HomeKit has for
televisions and amplifiers. It works with the **remote in the iPhone's Control
Center**:

| On the remote | |
|---|---|
| Play/pause, or the middle | Plays and pauses |
| Left and right | The chapter before, the next chapter |
| Up and down, or the iPhone's volume buttons | The volume, a step of the box at a time |

Switched on it plays, switched off it pauses, by Siri too.

HomeKit wants such an accessory paired on its own: after the restart, in the
Home app *Add Accessory* → *More options*, choose the box, and enter the setup
code from the Homebridge log (*Please add […] manually in Home app*). A name
of its own keeps Siri from mixing it up with the box's other accessory. The
box's lights, switches and automations stay as they are.

Turned off again in the settings, it shows as *No Response*: remove it in the
Home app by hand, as Homebridge cannot.

### Ideas for automations

The **Tonie**, **Online** and **Battery Low** sensors are there to start
automations: the Home app can start one from a sensor, never from a light, a
switch or a battery's status.

- **A story starts**: a tonie put on in the evening — the room's light
  dimmed, the blinds down.
- **Bedtime**: at 19:30 the volume down to 20 % and the *Sleep Timer* on;
  the box switches itself off when it runs out.
- **A wake-up alarm every school day**: at 19:00 on Sunday to Thursday, the
  *Alarm* on — the box wakes the child at the alarm time the next morning.
- **The box went away**: *Online* turns free — a notification that it fell out of
  the Wi-Fi or its battery ran empty.
- **Quiet at night**: the house's *Good Night* scene sets the box to 10 %, so
  a tonie put on at night does not wake anyone.
- **Leaving home**: when the last person leaves, pause it.
- **Battery low**: when *Battery Low* detects, a notification — so the box is
  on its charger before the next evening. The Home app sends none of its own;
  a plugin such as
  [homebridge-pushover-notification](https://www.npmjs.com/package/homebridge-pushover-notification)
  makes one a switch to turn on.
- **Lights with the story**: while *Playback* is on in the evening, the
  child's night light on, dimmed; off again a while after it stops.

## Requirements

- **Homebridge 2** and **Node.js 22.18, 24 or 26**
- A **Toniebox 2**, set up in the tonies app, in Wi-Fi
- A **tonies account** with an email and a password. Signing in with Apple or
  Google is not supported; set a password for your account in the tonies app
  if you have none.
- Internet: the box and the plugin both reach the tonies cloud. The Toniebox 1
  is not supported — it has no live connection to be controlled through.

## Installation

In the Homebridge UI, under **Plugins**, search for `homebridge-toniebox2`
and install it. Or on the command line:

```bash
sudo npm install -g homebridge-toniebox2
```

Run it as a **child bridge**, so that a slow cloud never holds up the rest of
Homebridge: the plugin's bridge settings in the Homebridge UI, or `"_bridge"`
in config.json.

## Setting up

**1. Your account.** Open the plugin's settings in the Homebridge UI and enter
the **email and password** of your tonies account on the *Settings* tab. They
stay in Homebridge's config; the plugin signs in with them once, and from then
on with a token (see [Your account](#your-account)). Untick what you do not
want in HomeKit, and save.

**2. The Home app.** Restart the child bridge, and add it with its code or QR
code from the Homebridge UI. The plugin finds the boxes in your account and
says so in the log:

```
[Toniebox 2] Box in the account: "Kids Room", MAC 6C1DEB001122
[Toniebox 2] Added Kids Room.
```

Each one appears as an accessory. A box added to the account later appears
at the next restart; one no longer in it is removed.

```json
{
  "platform": "Toniebox2",
  "username": "you@example.com",
  "password": "…"
}
```

## Settings

The plugin has a settings page of its own in the Homebridge UI, in three
tabs: *Settings*, [Box settings](#box-settings) and [Statistics](#statistics).

**Settings** — your tonies account, and what each box shows in HomeKit:
*Volume*, *Playback*, *Tonie* and the battery always; the rest each with an
*Expose …* box. A control turned off disappears at the next restart, and its
automations with it.

Under *Playback*, **Keep awake** (off by default) keeps the box from
switching itself off, which it does five minutes after its last use and
after which it cannot be reached from HomeKit: **Only while charging**, or
**Always while on**, which uses more battery and stops below 10 % without a
charger. While the box is online and plays nothing, the plugin writes its
headphone volume limit back unchanged every four minutes; the box counts that
as use, and it neither sounds, lights up nor starts a tonie. A box already off
has to be woken at its ear first. After an idea of
[Storybox Plus](https://github.com/n-schilling/ha-storybox-plus).

**Remember last chapter** (off by default) has a tonie go on at the
chapter it was last at. The box itself remembers that only for the tonie last
on it; with others on it since, it starts from the beginning. The plugin
remembers it for every tonie, also over a restart, and jumps there a moment
after the tonie is put on: to the beginning of that chapter, as the box can
start one only there. A tonie played to its end starts at its beginning, and so
does a Creative-Tonie with something new on it. Only what is played while
Homebridge runs and the box is online is remembered. *Start Over* takes a tonie
back to its beginning.

The switch **Repeat** (off at first) starts the tonie over each time
it has played to its end — for a story to fall asleep to that does not stop.
It does so for at most **1 to 5 hours** (3 unless set) after anyone last did
something with the box: a command from HomeKit, *Repeat* switched on, a tonie
put on, a chapter skipped or play at the box. The volume does not count, at the
box or from HomeKit: a child turning it down at night does not keep the story
going. When that time is up, a tonie that was started over is paused where it
is, without playing to its end first.
A tonie already at its end when Homebridge starts is left as it is.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/settings-dark.png">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/settings-light.png" alt="The Settings tab: the tonies account with its email and password, and below it under HomeKit the boxes Expose the chapter light, Expose next and previous chapter, Expose start over, Expose repeat, Expose the sleep timer, Expose the alarm, Expose the online sensor, Expose the low-battery sensor and Expose as audio receiver, each ticked, with a line on what it adds; under Playback Keep awake, only while charging, Remember last chapter, ticked, and Repeat for at most 3 hours" width="760">
</picture>

In `config.json`:

| Setting | Default | |
|---|---|---|
| `username` | none | Your tonies account's email |
| `password` | none | Its password |
| `chapterLight` | `true` | The light *Chapter* |
| `skipButtons` | `true` | The switches *Next Chapter* and *Previous Chapter* |
| `restartButton` | `true` | The switch *Start Over* |
| `repeatSwitch` | `true` | The switch *Repeat* |
| `sleepTimer` | `true` | The switch *Sleep Timer* |
| `alarmSwitch` | `true` | The switch *Alarm*, with an alarm time set |
| `onlineSensor` | `true` | The occupancy sensor *Online* |
| `batterySensor` | `true` | The occupancy sensor *Battery Low* |
| `audioReceiver` | `false` | Each box a second time, [as an audio receiver](#as-an-audio-receiver) to pair on its own |
| `keepAwake` | `off` | `charging` or `always`: keeps the box from switching itself off after five minutes without playing |
| `rememberChapter` | `false` | A tonie goes on at the chapter it was last at, even if others were on the box since |
| `repeatHours` | `3` | 1–5: how long after the last interaction *Repeat* still starts it over |

Without an account there are no boxes, and the log says so.

### Box settings

The *Box settings* tab sets what the tonies app sets, for every box of the
account: tick a setting and slide it. Beside each, what the box has in the app
— as the plugin found it at its last start.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/box-settings-dark.png">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/box-settings-light.png" alt="The Box settings tab: under Everyday the maximum volume on speaker and on headphones and the light ring brightness, under Bedtime the maximum volumes and the night light brightness, each a tick box with a slider and its value, and below each what the box has in the app; the light ring ticked at 8 % while the app has 5 %; under Sleep Timer the length, 60 minutes; under Alarm the time 07:00, the tone Birdsong Rhythm, the volume at 60 % and the sunrise light ticked" width="760">
</picture>

- A **ticked** setting is given to each box every time the plugin starts,
  where the box has another value — so it wins over the app at the next
  restart. The log says what changed: `Settings for Kids Room:
  lightringBrightness 5 → 8.`
- An **unticked** one stays as set in the tonies app; the plugin never
  touches it.
- A box that sleeps takes the new settings when it wakes: they are kept in
  the tonies cloud.
- The values *In the app* are those the plugin found at its last start; one
  changed in the app since shows after the next restart.
- The **Sleep Timer**'s length goes with each start of the timer from HomeKit;
  the box itself is not changed. Left at *As in the app*, the length set in
  the tonies app applies, as the box reports it.

In `config.json`, a setting left out — or `null`, as the settings page
saves one unticked — is one left unticked:

| Setting | | |
|---|---|---|
| `maxVolume` | 0–100 % | The highest volume on the speaker |
| `maxHeadphoneVolume` | 0–100 % | The highest volume on headphones |
| `lightringBrightness` | 0–100 % | The light ring's brightness |
| `bedtimeMaxVolume` | 0–100 % | At bedtime: the highest volume on the speaker |
| `bedtimeMaxHeadphoneVolume` | 0–100 % | At bedtime: the highest volume on headphones |
| `bedtimeLightringBrightness` | 0–100 % | At bedtime: the night light's brightness |
| `sleepTimerMinutes` | 5, 15, 30, 45, 60 | How long the *Sleep Timer* switch runs; left out: the length set in the tonies app |

### The alarm

The tonies app's alarm is the sleep timer run until a time of day, when the
box sounds a tone and lights its ring — set once, for the next morning. The
switch *Alarm* sets it the same way, for the next alarm time set under *Box
settings*: switched on at 19:30, for 7:00 the next morning; switched on at
6:00, for 7:00 the same morning. An automation that switches it on each
evening makes it a daily alarm.

The box has one timer for both: setting the alarm ends a sleep timer, and
starting the *Sleep Timer* clears the alarm. While the alarm is set, *Sleep
Timer* is off. An alarm set in the tonies app shows on *Alarm* too: the
plugin sees the app's command, which says it is one.

A box that sleeps — and it does, on its charger too — cannot be reached: the
alarm switched on then is set the moment the box wakes, for its next alarm
time as of then. An evening automation thus sets it as soon as the box is
used at bedtime. Once set, the box stays awake until the alarm and rings by
its own clock.

The box takes an alarm at most 18 hours ahead — it counts the seconds in 16
bits, and more wrap round. One further away, the plugin keeps until it is
near enough.

| Setting | Default | |
|---|---|---|
| `alarmTime` | none | The alarm time, `07:00`. Without it there is no *Alarm* switch |
| `alarmTone` | `alarmLoop1.opus` | One of the tones below; `""` none — the light only |
| `alarmVolume` | `100` | The tone's volume, 0–100 % |
| `alarmLight` | `true` | The sunrise light: the light ring wakes too |

| `alarmTone` | Tone | In the German tonies app |
|---|---|---|
| `alarmLoop1.opus` | Morning Glow | Morgenglanz |
| `alarmLoop2.opus` | Birdsong Rhythm | Vogelgezwitscher-Rhythmus |
| `alarmLoop3.opus` | Sound Hopper | Klanghüpfer |
| `alarmLoop4.opus` | Wake-up Call | Aufwach-Ruf |
| `alarmLoop5.opus` | Good Morning Beat | Guten-Morgen-Beat |

The English names are translations of the German app's; tonies publishes no
list.

As the tonies guides say, the alarm — the app's *Sunrise Alarm* — needs the
box on its charger, so it works in the 3+ age mode only, and it does not sound
while a tonie still plays.

## Statistics

The settings page has a **Statistics** tab: how long each tonie was listened
to, the most heard first. Pointing at a tonie, or tapping it, shows its five
most played chapters and how often each was played — a long one does not lead
for being long. A chapter counts once more than half of it was heard, so one
skipped does not; a pause does not count it again, hearing it again does. The columns are **Today**, the last **7 days** and
**30 days**, today included, and **Overall**; a click on one sorts by it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/statistics-dark.png">
  <img src="https://raw.githubusercontent.com/rummeyer/homebridge-toniebox2/main/docs/screenshots/statistics-light.png" alt="The Statistics tab: a table of three tonies with their listening time today, over 7 days, over 30 days and overall, the most heard first, and a total; beside the first a bubble with its five most played chapters and how often each was played" width="760">
</picture>

It is counted by the plugin from what the box reports, all boxes together, and
from this plugin's installation on: the tonies cloud has no history. What plays
while Homebridge does not run or the box is out of Wi-Fi is missing. It is
kept on your Homebridge only. The titles come from
[tonies-json](https://github.com/toniebox-reverse-engineering/tonies-json), a
Creative-Tonie's from your account; a tonie not in it yet shows its ID.

## How it works

**Signing in.** The tonies account is a Keycloak one, at `login.tonies.com`:
the plugin signs in there with your email and password (OpenID Connect) and
gets an **access token**, good for five minutes, and a **refresh token**, by
which it gets the next access token without the password.

**The boxes.** With the access token it asks the tonies API for your
households and their boxes, once at each start: each box becomes an
accessory, known by its MAC, so it keeps its automations however it is
named. Until the answer comes, the boxes known from before work already.

**The live connection.** The tonies cloud speaks **MQTT 5** over a secure
WebSocket, at `ici.tonie.cloud`, and the box is connected to it all along. The
plugin signs in there with your account's user ID and the access token, and
subscribes to everything each of your boxes reports; commands — a volume, play,
pause, a chapter — it publishes as the app does.

**Five minutes at a time.** The cloud ends a connection when its token runs
out. Two minutes before, the plugin gets a fresh token; half a minute later it
opens a second connection with it, and lets the first one go once the second
stands — so there is no break, and *Online* never flickers. Should the
connection drop all the same, it comes back after 1 second, then after 5, 10,
20 … up to 5 minutes between tries.

**The chapters.** The box reports the chapter it plays — counted from 0,
where the app and HomeKit count from 1 — and the audio ID of its content, not
how many chapters there are. Those come from
[tonies-json](https://github.com/toniebox-reverse-engineering/tonies-json),
the open catalogue of all tonies: the plugin fetches it once a week, keeps
only the number of tracks per audio ID, and looks each content up there. A
**Creative-Tonie** is not in the catalogue: its chapters come from your
account's list of Creative-Tonies (`chaptersPresent`), matched by the tonie's
ID the box reports, and asked again when new recordings are put on it. A
content found in neither shows its chapter light at 1 % and cannot be jumped
in.

**The settings.** The tonies API lists each box with its settings — the
same percentages the app shows. At each start the plugin compares them with
those ticked on the *Box settings* tab and sends only the ones that differ,
as the app does; the cloud passes them on to the box. What it found is kept
in `toniebox2-boxes.json` in Homebridge's storage folder, for the settings
page to show: the page itself never signs in.

**The volume.** The box counts its volume in **steps** and reports both the
step and its percentage. The steps are not evenly apart: on a Toniebox 2 they
are 5, 9, 14, 21 and 30 %, then 10 % each up to 100 %. HomeKit shows the
percentage; a volume set in the Home app becomes the nearest step, and each
step's percentage is taken from the box's own reports as they come.

## Your account

The plugin is careful not to make your account look like an attack:

- **The password is sent once**: when the plugin first starts. After that it
  renews its token with the refresh token, every few minutes, and keeps the
  refresh token across restarts in `toniebox2-auth.json` in Homebridge's
  storage folder, readable by Homebridge only.
- **A refused login is never tried again** on its own — a wrong password, say.
  The log says so, and the plugin waits until Homebridge is restarted, with
  the password corrected.
- **Only when the refresh token is no longer taken** — after a long time
  offline — does it sign in with the password again, once.
- If the cloud refuses the live connection, the plugin stops trying too, until
  a restart.

Your email and password are only ever sent to `login.tonies.com`, as the
tonies app sends them.

## Troubleshooting

**`login refused (401)`** in the log: the email or the password is wrong, or
the account signs in with Apple or Google and has no password. Correct it in
the settings and restart the child bridge.

**`The account has no Toniebox 2`**: the box is set up in another tonies
account — a partner's, say. Sign in with that one, or invite your account to
its household in the tonies app.

**`Could not change the settings for …`**: the cloud refused a box setting;
the log has its answer. The box keeps what it had; the other settings and the
controls are not affected.

**The *Box settings* tab shows no values from the app**: the plugin has not
started with your account yet, or could not list the boxes. Restart the child
bridge and open the page again.

**The alarm did not ring**: was the box asleep when *Alarm* was switched on?
Then it is set only once the box wakes — press an ear and check the tonies
app. The box also needs its charger and the 3+ age mode, and a tonie still
playing keeps it silent.

**A setting comes back after unticking it**: an older settings page removed
it, which Homebridge does not save. Untick it again on the current page.

**`Subscribe error: Not authorized`**: the cloud does not let this account see
the box. Check in the tonies app that the box is in one of your households.

**The volume jumps a little**: the box has steps, not percentages — small
ones at the bottom, 10 % apart from 30 % up — so 25 % becomes 21 % or 30 %,
the nearest step.

***Online* stays free**: the box sleeps or is out of Wi-Fi — press an ear —
or the Homebridge machine cannot reach the tonies cloud. The log says `No connection
to the tonies cloud` in the latter case.

To see each message the box sends, turn on Homebridge's debug log: each kind
of message is shown once in the normal log, every one in the debug log.

## Protocol notes

What the plugin knows of the tonies cloud, for anyone building on it. Each
topic carries the box's MAC after its first segment, below `external/` for an
app: `external/toniebox/6C1DEB001122/volume/state`.

| Topic | Direction | Payload |
|---|---|---|
| `toniebox/app-control/volume` | to the box | `{ "level": 4 }` — a step |
| `toniebox/app-control/playback` | to the box | `{ "action": "start" \| "pause" \| "next" \| "prev" \| "restart" }`, or `{ "action": "setPosition", "chapter": 7, "ms": 0 }` — chapter 8, counted from 0 |
| `toniebox/app-control/sleep` | to the box | puts the box to sleep; not used yet |
| `toniebox/app-control/stl` | to the box | the sleep timer: `{ "state": "on", "duration": 1800 }` (seconds), or `{ "state": "off" }`. The alarm: `{ "state": "on", "oneTimeAlarm": true, "duration": 42180, "alarm": { "morningLight": true, "tone": "alarmLoop1.opus", "volume": 100 } }` — the seconds until it sounds, at most 65 535 |
| `toniebox/app-control/alarm-preview` | to the box | plays a tone: `{ "tone": "alarmLoop2.opus", "morningLight": false, "volume": 100 }`; `{ "tone": null }` stops it. Not used by the plugin |
| `toniebox/app-reply/alarm` | from the box | the tone playing: `{"tone":"alarmLoop2.opus"}` or `{"tone":null}` |
| `toniebox/volume/state` | from the box | `{"level":6,"hardwarePercentage":40}` — steps 1–5 are 5, 9, 14, 21, 30 %, then 10 % each |
| `toniebox/playback/state` | from the box | `{"tonie":"…","paused":false,"ended":false,"contentVersion":1673445177,"chapter":2,"chapterDuration":390.0,…}` — `chapter` counted from 0, `contentVersion` the audio ID of tonies-json |
| `toniebox/online-state` | from the box | `{"onlineState":"connected"}` |
| `toniebox/metrics/battery` | from the box | `{"percent":41,"status":"discharging",…}` |
| `toniebox/metrics/headphones` | from the box | `{"speaker":{"output":true},"connected":[]}` |
| `toniebox/app-reply/bedtime-state` | from the box | `{"stl":{"state":"off","defaultDuration":3600}}` — the sleep timer; `duration` and `until` while it runs, `alarm` as last set; `completed` once run out. `defaultDuration` is the length set in the tonies app |

| | |
|---|---|
| Sign-in | `POST https://login.tonies.com/auth/realms/tonies/protocol/openid-connect/token`, client `my-tonies` — `grant_type=password`, then `refresh_token` |
| The account | `GET https://api.tonie.cloud/v2/me` — its `uuid` |
| The boxes | `GET /v2/households`, then `GET /v2/households/{id}/tonieboxes` — with their settings: `maxVolume`, `maxHeadphoneVolume`, `lightringBrightness`, `bedtimeMaxVolume`, `bedtimeMaxHeadphoneVolume`, `bedtimeLightringBrightness` (percentages), and more |
| A box's settings | `PATCH /v2/households/{id}/tonieboxes/{box id}` with the fields to change |
| Creative-Tonies | `GET /v2/households/{id}/creativetonies` — each `id` as the box reports `tonie`, and `chaptersPresent` |
| The live connection | `wss://ici.tonie.cloud:443/`, MQTT 5, user name the account's `uuid`, password the access token |

The topic layout matches [TeddyCloud](https://github.com/toniebox-reverse-engineering/teddycloud)'s
broker for the Toniebox 2; the account sign-in is the one
[tonie-api](https://github.com/Wilhelmsson177/tonie-api) uses.

## Development

```bash
npm install
npm test
```

Node runs the TypeScript sources directly in the tests; `npm run build`
writes `dist/` for Homebridge. See [CONTRIBUTING.md](CONTRIBUTING.md) for
trying a change on a real box and for releasing.

## Support

Found a bug or have an idea? [Open an issue](https://github.com/rummeyer/homebridge-toniebox2/issues).
Please do not ask tonies for help with this plugin — it is not theirs.

If the plugin is useful to you, you can [buy me a coffee](https://buymeacoffee.com/rummeyer).

## Licence

MIT
