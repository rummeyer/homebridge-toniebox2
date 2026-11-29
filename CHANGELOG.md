# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The HomeKit side for the Toniebox 2: volume as a light, play and pause,
  next and previous chapter, battery; *not responding* while a box is offline.
- Configuration of several boxes, in `config.json` or the Homebridge UI.
- The topics and commands the box is controlled with; the box's ID — its MAC
  address, any separators — follows the first segment of a topic.
- Sign-in with the tonies account (OpenID Connect): a refresh token kept for the
  owner only, renewed before it runs out, a refused login never retried.
- The connection to the tonies cloud: MQTT 5 over WebSocket, the account's user
  ID and access token as login, every box subscribed; reconnects with a
  growing pause and a fresh token, at once after a long-standing connection.
- State messages read under the usual field names; each kind is logged once,
  as its format is not documented yet.
