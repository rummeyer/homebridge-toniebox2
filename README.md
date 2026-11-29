# homebridge-toniebox2

Homebridge plugin that brings the **Toniebox 2** into HomeKit: volume, play and
pause, next and previous chapter, and the battery.

> **Unofficial.** This plugin is not made, endorsed or supported by tonies GmbH.
> "Toniebox" and "tonies" are trademarks of tonies GmbH.

## Status

**Work in progress.** Signs in to your tonies account and connects to the
tonies cloud. The formats of the box's state messages are not documented yet;
the plugin logs each kind of message once, so they can be filled in.

## What it shows in HomeKit

| HomeKit | Toniebox 2 |
|---|---|
| Light *Lautstärke*, brightness | Volume 0–100 %. Off is silent; on again returns to the last volume. A light because the Home app has no usable volume control for speakers. |
| Switch *Wiedergabe* | Play / pause |
| Switches *Nächstes / Voriges Kapitel* | Skip a chapter; they turn back off on their own (can be switched off) |
| Battery | Level, low below 20 %, charging |

While a box is offline, HomeKit shows it as *not responding*.

## Configuration

```json
{
  "platform": "Toniebox2",
  "username": "you@example.com",
  "password": "…",
  "boxes": [
    { "name": "Kinderzimmer", "id": "6c:1d:eb:00:11:22" }
  ],
  "skipButtons": true
}
```

Or set it up in the Homebridge UI. The `id` is the box's MAC address — your
router's list of devices shows it — with or without separators.

## Protocol notes

The Toniebox 2 is controlled through the tonies cloud, not locally: MQTT 5 over
a WebSocket at `wss://ici.tonie.cloud:443/`. An app signs in with the account's
user ID (`uuid` from `GET /v2/me`) as user name and its access token as
password; the account login is OpenID Connect at `login.tonies.com`. An app
sees the boxes' topics below `external/`. The box itself is connected to the same broker. The box's MAC
address follows the first segment of a topic: `toniebox/volume/state` for the
box `6c1deb001122` is `toniebox/6c1deb001122/volume/state` —
[TeddyCloud](https://github.com/toniebox-reverse-engineering/teddycloud)'s
broker for the Toniebox 2 uses the same layout.

| Topic | Direction | Payload |
|---|---|---|
| `toniebox/app-control/volume` | to the box | `{ "level": … }` |
| `toniebox/app-control/playback` | to the box | `{ "action": "start" \| "pause" \| "next" \| "prev" \| "restart" }` |
| `toniebox/app-control/sleep` | to the box | sleep timer, format not known yet |
| `toniebox/volume/state` | from the box | |
| `toniebox/playback/state` | from the box | |
| `toniebox/online-state` | from the box | |
| `toniebox/metrics/battery` | from the box | |
| `toniebox/metrics/headphones` | from the box | |

The box's own settings give volume limits in percent (`max_volume: 100`,
`bedtime_max_volume: 75`); the plugin takes `level` to be a percentage as well,
which is not confirmed yet.

Still open: the formats of the state messages.

## Development

```sh
npm install
npm test
```

Node runs the TypeScript sources directly in the tests; `npm run build` writes
`dist/` for Homebridge.

## License

MIT
