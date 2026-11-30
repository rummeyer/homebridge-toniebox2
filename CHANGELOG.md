# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A settings page of its own**, in two tabs: *Settings* — the account, and
  what to expose to HomeKit — and *Box settings*, each beside the value the box
  has in the app.
- **Box settings** in the plugin's settings: the highest volume on speaker and
  headphones, the light ring, and the same at bedtime with the night light —
  given to every box at each start where it has others; empty ones left as in
  the tonies app. The *Sleep Timer*'s length: 5, 15, 30, 45 or 60 minutes.
- **Controls to choose**: *Chapter*, the skip switches, *Start Over*,
  *Sleep Timer* and *Online* can each be left unexposed;
  *Volume*, *Playback*, *Figure* and the battery are always there.
- The HomeKit side for the Toniebox 2: volume as a light, play and pause,
  next and previous chapter, battery. A box offline stays responsive with its
  last values, playback off; the sensor *Online* says it. A volume set
  meanwhile is sent once the box is back.
- The boxes found in the tonies account — nothing to enter but the account:
  each one an accessory, named as in the tonies app, known by its MAC; one no
  longer in the account removed. Names given in the Home app are kept.
- The topics and commands the box is controlled with; the box's MAC follows
  the first segment of a topic.
- Sign-in with the tonies account (OpenID Connect): a refresh token kept for the
  owner only, renewed before it runs out, a refused login never retried.
- The connection to the tonies cloud: MQTT 5 over WebSocket, the account's user
  ID and access token as login, every box subscribed; reconnects with a
  growing pause and a fresh token, at once after a long-standing connection.
- No break when the token runs out (every 5 minutes): shortly before, a new
  connection with a fresh token takes over once it stands — by the refresh
  token, not the password. The boxes count as offline only after 30 seconds
  without a connection.
- The box's state messages read as the box sends them: volume, playback,
  online, battery and charging, headphones; each kind logged once.
- Volume set in the box's own steps, the scale learned from its reports.
- A light *Chapter*: its brightness how far the story is, 100 % the last
  chapter; slid, it jumps to the chapter. The number of chapters comes from
  tonies-json, the open catalogue of all tonies, fetched once a week, and for
  a Creative-Tonie from the account's list of Creative-Tonies.
- A switch *Start Over*, starting the story over.
- A switch *Sleep Timer*: on starts the box's sleep timer for the length set
  in the tonies app, off stops it.
- An occupancy sensor *Figure*, occupied while a figure stands on the box, and
  one *Online*, free while the box is not — both to start
  automations, which a light or a switch cannot.
