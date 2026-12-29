# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [1.11.0] - 2026-12-29

### Added

- **Expose as audio receiver** (off by default): each box a second time, as an
  audio receiver for the remote in the iPhone's Control Center: play and pause,
  chapters left and right, the volume by the iPhone's buttons. To be paired on
  its own; its setup code is in the log.

## [1.10.1] - 2026-12-25

### Fixed

- **Keep awake**: the light ring no longer lights up every four minutes. The
  plugin writes the headphone volume limit back instead of the ring's brightness.

## [1.10.0] - 2026-12-24

### Changed

- **Statistics**: a tonie's chapters go by how often they were played, not by
  how long: a long chapter no longer leads for being long. A chapter counts once
  more than half of it was heard. Counted from this version on.

## [1.9.1] - 2026-12-23

### Fixed

- **Statistics**: a save still under way when Homebridge stops no longer writes
  over the last one, which lost the last moments listened to.

## [1.9.0] - 2026-12-23

### Added

- **Statistics**, a new tab in the settings: how long each tonie was listened
  to, the most heard first — today, over 7 and 30 days, and overall — and its
  most heard chapters on pointing at it. Counted from this version on.
- **Keep awake**, a new setting, off by default: keeps the box from switching
  itself off after five minutes without playing, only while charging or always.
- The log tells when the box goes online or offline, and after how long
  without playing.
- **Remember last chapter**, a new setting, off by default: a tonie goes on at the
  chapter it was last at, even if others were on the box since. The box itself
  remembers that only for the tonie last on it.

### Changed

- **Repeat is a switch in HomeKit** instead of a setting, one for each box, to
  change it at any time without a restart. It is off at first, also where the
  setting was on, and can be left out like the other controls. How many hours
  it runs stays a setting.

### Fixed

- **A tonie taken off is noticed**: the box tells it in a message the plugin
  did not understand, so *Tonie* and *Playback* stayed on.

## [1.8.3] - 2026-12-21

### Fixed

- **Repeat stops after its hours**: the box tells a tonie's end together with
  its first chapter, which counted as a chapter skipped at the box — so each
  end restarted repeat's hours, and the tonie never stopped.

## [1.8.2] - 2026-12-21

### Fixed

- **The volume no longer restarts repeat's hours**, at the box or from
  HomeKit: a child turning the volume down at night kept the story going
  past the hours set.

## [1.8.1] - 2026-12-21

### Changed

- **Repeat tells what restarts its hours**: with repeat on, the log names each
  interaction that counted — at the box (volume, play, a chapter skipped,
  another tonie) or from HomeKit — to see why a tonie played on.

## [1.8.0] - 2026-12-20

### Added

- **Repeat for 1 hour**: a new choice beside 2–5 hours. A tonie always
  plays through at least once, however long it is.

## [1.7.1] - 2026-12-20

### Fixed

- **Repeat stops when its hours are up**: a tonie that was started over is
  paused at that time. Before, it played on to its end first, up to a full
  run longer than set.

## [1.7.0] - 2026-12-19

### Added

- **Repeat for at most 2–5 hours** (3 unless set) after anyone last did
  something with the box — a command from HomeKit, a tonie put on, a chapter
  skipped, play or the volume at the box. Then the tonie stays at its end. The
  log tells each start over, and when repeat stops.

## [1.6.0] - 2026-12-19

### Added

- **Repeat**: a setting, off by default, that starts the tonie over each time
  it has played to its end — the chapter light at 100 %.

## [1.5.0] - 2026-12-02

### Changed

- **An offline box shows as *Not Responding*** — asleep, out of Wi-Fi, the
  cloud out of reach — rather than with the values it last reported, which were
  confusing. The sensor *Online* and the switch *Alarm* go on answering: the one
  for automations on the box going to sleep, the other set while it sleeps.

## [1.4.0] - 2026-12-02

### Added

- **The chapter light goes by time**: it moves on as the tonie plays — about
  every percent — and stays while it is paused. The chapter lengths are learned
  while listening, from the length the box tells of the chapter it plays, and
  kept in `toniebox2-chapter-lengths.json`; a chapter not heard yet counts as
  the average of those heard. No more is asked of the tonies cloud.
- While the story plays on, the chapter light does not go back when a length
  learned makes the estimate smaller: it stays until the place has caught up.
  It goes back only with the place — slid, a chapter back, the chapter started
  again (the box's *previous* does so, as a CD player), Start Over, another
  tonie.
- After a restart, the chapter light keeps what it showed until the box has
  told its chapter and the chapters are counted, rather than 1 % for a moment.
- *Next* and *Previous* show the chapter at once, from its beginning, rather
  than when the box tells it a second or two later.
- *Previous* starts the chapter again once more than 10 % of it has played,
  else goes to the chapter before — rather than the box's own, which goes back
  a chapter only within the first seconds.
- Slid, the chapter light jumps to the beginning of the chapter that place of
  the story is in — the box starts a chapter only from its beginning, the ms of
  its setPosition not heeded — and nothing within the chapter playing, which
  would start it again. 100 % stays played to the end; sliding to 100 % jumps
  to the last chapter.

## [1.3.3] - 2026-12-01

### Fixed

- **The chapter light shows 1 % in the first chapter, not 0 %**: the Home app
  does not show a light on at 0 % — it kept the 100 % of a tonie played to its
  end after Start Over, though the plugin had set 0 %. 100 % is still played to
  the end, for an automation.

### Added

- The playback is logged as it changes — the chapter, the place in it, playing
  or not, played to the end, and what the chapter light shows — one line each.

## [1.3.2] - 2026-12-01

### Fixed

- **Start Over puts the chapter light at 0 % at once**, as soon as the box has
  the command — not only when the box tells its new place seconds later, which
  could leave the light at the chapter played before.

## [1.3.1] - 2026-12-01

### Added

- **Donate**: the Homebridge UI shows the plugin's donation links (GitHub
  Sponsors, PayPal, Buy Me a Coffee), and the repository a Sponsor button —
  as the other plugins have them. Verified by Homebridge.

## [1.3.0] - 2026-11-30

### Changed

- **The chapter light starts at 0 %**: each chapter is shown where it
  starts — the first 0 %, chapter 8 of 14 50 %, the last 93 % — and 100 %
  only once the tonie has played to its end. An automation at 100 % no
  longer cuts off the last chapter. Sliding jumps to the chapter whose start
  is nearest.

## [1.2.0] - 2026-11-30

### Added

- **An occupancy sensor *Battery Low***, occupied while the battery is below
  10 % and not charging: the Home app starts automations from a sensor, not
  from a battery's status — a notification by Pushover, say. Exposed by
  default; *Expose the low-battery sensor* on the settings page.

### Changed

- The battery counts as low below 10 %, no longer 20 %.

## [1.1.3] - 2026-11-30

### Fixed

- `config.schema.json` as Homebridge's verification checks it: the account's
  fields required by a list at the object level, not `"required": true` on
  each, and a `name` property again — default *Toniebox 2*, not shown on the
  settings page.

## [1.1.2] - 2026-11-30

### Fixed

- **A failed command is the plugin's own to log**: no connection, a chapter
  count not known — logged as a warning and told to HomeKit as *not
  responding*, rather than thrown at Homebridge. A message from the cloud that
  cannot be handled, or a failed chapter lookup, is logged and does no harm.

## [1.1.1] - 2026-11-30

### Changed

- Code tidied: a volume and an alarm waiting for a sleeping box are sent the
  same way; the platform is tested too.

### Fixed

- A volume that failed to send no longer kept showing over the box's own.
- Without an account, accessories from before were removed but still set up.

## [1.1.0] - 2026-11-30

The wake-up alarm, and what a day with a real box showed: chapters counted
from 0, uneven volume steps, the sleep timer's length from the app.

### Added

- **The wake-up alarm**, as the tonies app's: a switch *Alarm* sets it for the
  next alarm time — an automation each evening makes it daily — with its tone
  (Morning Glow, Birdsong Rhythm, Sound Hopper, Wake-up Call, Good Morning
  Beat — the German app's names beside them — or none), volume and sunrise
  light under *Box settings*. It shares the box's one timer with the *Sleep
  Timer*; an alarm set in the app shows on *Alarm* too. Switched on while the
  box sleeps, it is set as soon as the box wakes; more than 18 hours ahead —
  further than the box can count — it waits until it is near enough.

### Changed

- The occupancy sensor *Figure* is called **Tonie**; one still under the old
  name is renamed, one renamed in the Home app keeps its name.
- **Sliders show what the box does**: the *Chapter* light let go between
  chapters springs back to the chapter played, a volume to the step the box
  took.
- A content whose number of chapters cannot be found says so in the log.
- The settings page no longer names the boxes found.

### Fixed

- **Chapters one off**: the box counts them from 0, the app from 1. The
  *Chapter* light showed 0 % for the first chapter and one chapter short
  after it, and a jump landed one chapter later than asked.
- **The volume's steps are not evenly apart**: 5, 9, 14, 21, 30 %, then 10 %
  each. A volume set in HomeKit missed by up to a step — 30 % became 21 % —
  and showed a percentage the box did not have. Each step's percentage now
  comes from the box's reports.
- **The Sleep Timer's default length** is the one set in the tonies app, as
  the box reports it — not always 30 minutes. The settings page says
  *As in the app*.
- **A box setting could not be unticked**: Homebridge merges what the
  settings page saves into the config, so a setting the page removed stayed.
  It is now saved as empty.
- **The connection renewed four times instead of once** every five minutes:
  the token was renewed later than the connection, which reconnected with the
  old token every 10 seconds until a fresh one came. Only one sign-in each
  time, as before — but three needless connections.

## [1.0.0] - 2026-11-30

The first stable version: every control and box setting confirmed on a real
Toniebox 2. The same plugin as 0.1.0, now published by GitHub Actions.

### Changed

- Declared stable: from here on, settings and HomeKit controls change only in
  a new major version.
- Released from GitHub through npm trusted publishing, with no npm token
  anywhere.

## [0.1.0] - 2026-11-30

The first release: the Toniebox 2 in the Apple Home app, through the tonies
cloud as the tonies app talks to it.

### Added

- **The boxes of your tonies account**, nothing to enter but the account: each
  one an accessory, named as in the tonies app and known by its MAC; one no
  longer in the account is removed. Names given in the Home app are kept.
- **In HomeKit**: a light *Volume* — its brightness the volume, off silent —
  a switch *Playback*, a light *Chapter* — its brightness how far the story
  is, 100 % the last chapter; slid, it jumps there — switches *Next Chapter*,
  *Previous Chapter* and *Start Over* that turn back off on their own, a
  switch *Sleep Timer*, occupancy sensors *Figure* and *Online* to start
  automations, and the battery with its level, low and charging.
- **Controls to choose**: *Chapter*, the skip switches, *Start Over*, *Sleep
  Timer* and *Online* each with an *Expose …* box; *Volume*, *Playback*,
  *Figure* and the battery always there.
- **Box settings**, as the tonies app sets them: the highest volume on speaker
  and headphones, the light ring, and the same at bedtime with the night
  light. Ticked, given to every box at each start where it has another value;
  unticked, left as in the app. The *Sleep Timer*'s length: 5, 15, 30, 45 or
  60 minutes.
- **A settings page of its own**, in two tabs: *Settings* — the tonies account
  and what to expose — and *Box settings*, each beside the value the box has
  in the app.
- **Chapters counted** from tonies-json, the open catalogue of all tonies,
  fetched once a week, and for a Creative-Tonie from the account's list.
- **The volume in the box's own steps**, the scale learned from its reports.
- **A box asleep stays responsive** with its last values, playback off; only
  *Online* turns free. A volume set meanwhile is sent once the box is back.
- **Sign-in with the tonies account** (OpenID Connect): the password sent once,
  then a refresh token, kept for Homebridge only; a refused login never tried
  again on its own.
- **The live connection** to the tonies cloud: MQTT 5 over WebSocket, renewed
  before its five-minute token runs out with no break — a new connection takes
  over once it stands. Reconnects with a growing pause; a box counts as offline
  only after 30 seconds without a connection.

[1.7.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.7.0
[1.6.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.6.0
[1.3.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.3.0
[1.2.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.2.0
[1.1.3]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.1.3
[1.1.2]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.1.2
[1.1.1]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.1.1
[1.1.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.1.0
[1.0.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v1.0.0
[0.1.0]: https://github.com/rummeyer/homebridge-toniebox2/releases/tag/v0.1.0
