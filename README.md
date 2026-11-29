# homebridge-toniebox2

Homebridge plugin that brings the **Toniebox 2** into HomeKit: volume, play and
pause, next and previous chapter, and the battery.

> **Unofficial.** This plugin is not made, endorsed or supported by tonies GmbH.
> "Toniebox" and "tonies" are trademarks of tonies GmbH.

## Status

**Work in progress — not usable yet.** The HomeKit side is done and tested; the
connection to the tonies cloud is not implemented yet. Until it is, the plugin
adds your boxes to HomeKit and logs that they stay offline.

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
  "boxes": [
    { "name": "Kinderzimmer", "id": "…" }
  ],
  "skipButtons": true
}
```

Or set it up in the Homebridge UI.

## Protocol notes

The Toniebox 2 is controlled through the tonies cloud, not locally: MQTT 5 over
a WebSocket. Topics are prefixed with an identifier for the box.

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

Still open: signing in, the box prefix, the range of `level`, and the formats
of the state messages.

## Development

```sh
npm install
npm test
```

Node runs the TypeScript sources directly in the tests; `npm run build` writes
`dist/` for Homebridge.

## License

MIT
