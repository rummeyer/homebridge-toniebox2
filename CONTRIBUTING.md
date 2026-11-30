# Contributing

## Getting set up

```bash
npm install
npm run build
npm test
```

The tests run TypeScript directly, which needs Node 22.18 or newer — the first
version to strip types without a flag. `npm` runs scripts with **its own** Node,
not whichever one is first on your `PATH`; check with `npm exec -- node -v`.
Node only strips types, so the sources use no TypeScript-only syntax such as
parameter properties in the modules the tests load.

The tests need no Toniebox and no tonies account: the cloud's MQTT broker and
API are faked, and the accessory and the platform run against the real HAP
library. `node --test --experimental-test-coverage test/*.test.ts` shows what
they reach.

## Working against a real box

Install the packed tarball into the Homebridge storage directory rather than
npm's global prefix, then restart the plugin's child bridge:

```bash
npm pack
# on the Homebridge host:
cd /var/lib/homebridge
sudo -u homebridge npm install /path/to/homebridge-toniebox2-*.tgz
```

Each kind of message a box sends is logged once at info level, every one at
debug level. Please keep real MACs, box names and tonie IDs out of issues and
commits; the README's examples use `6C:1D:EB:00:11:22` and "Kids Room".

The settings page is `homebridge-ui/public/index.html`; its lists of controls
and box settings must match `src/config.ts`, which a test checks.

## Releasing

Publishing runs from GitHub Actions using [npm trusted
publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is
stored in the repository and there is none to rotate.

**One-time setup on npmjs.com**, under the package's *Settings → Trusted
publisher*:

| Field | Value |
|---|---|
| Publisher | GitHub Actions |
| Organization or user | `rummeyer` |
| Repository | `homebridge-toniebox2` |
| Workflow filename | `publish.yml` |

That page only exists once the package does, so the very first version has to
go up another way — `npm publish` from a logged-in checkout. Every release
after it runs from Actions.

**To release:**

1. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
2. Commit, then tag: `git tag v1.0.0 && git push --follow-tags`.
3. Create a GitHub release for that tag.

The workflow checks the tag against `package.json` before publishing — a
mistagged release would otherwise put the wrong version under the right name,
and that cannot be undone.
