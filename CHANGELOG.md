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
- The connection to the tonies cloud is a stub that says it is not there yet.
