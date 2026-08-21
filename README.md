# AirGradient GNOME Extension

GNOME Shell 50 panel extension for the same AirGradient local-server workflow
used by `airgradient-desktop`.

The extension is intentionally icon-only in the top bar. The icon color reflects
the current air-quality status. Clicking it opens a compact Shell popup with
gauges for AQI, CO2, particles, TVOC, NOx, temperature, humidity, trends, fetch
status, and a manual refresh action.

## Requirements

Hardware and network:

- An AirGradient monitor (ONE or Open Air) on the same local network, with the
  **local server** HTTP API enabled in the device's own settings.
- GNOME Shell 50. Supported versions are exactly those listed in the
  `shell-version` array in `metadata.json`; a newer Shell shows the extension as
  unsupported until a release adds that version.

Before installing, confirm the device answers — replace the address with your
own:

```sh
curl http://192.168.1.201/measures/current
```

You should get JSON containing keys such as `pm02`, `rco2`, `atmp`, `rhum`,
`tvocIndex`, and `noxIndex`. If that command fails, the extension cannot work
either, and the device address or its local-server setting is the thing to fix.

Development only (not needed to run the extension):

- GJS 1.88+ and `gnome-extensions`
- Node.js and npm for linting, formatting, and smoke tests
- `mutter-devkit` for nested Wayland shell testing

## Install

From [extensions.gnome.org](https://extensions.gnome.org), or from a release
zip:

```sh
gnome-extensions install --force airgradient@worxbend.dev.shell-extension.zip
gnome-extensions enable airgradient@worxbend.dev
```

On Wayland the Shell cannot be restarted in place, so log out and back in for a
freshly installed extension to appear.

Then open the preferences window and set the local-server URL — until that is
set, the panel icon stays untinted and the popup says so:

```sh
gnome-extensions prefs airgradient@worxbend.dev
```

## Shared Config

The extension reads and writes the desktop app config file:

```text
$XDG_CONFIG_HOME/airgradient-desktop/config.json
```

If `XDG_CONFIG_HOME` is not set, it falls back to:

```text
$HOME/.config/airgradient-desktop/config.json
```

The JSON shape is compatible with `airgradient-desktop`:

```json
{
  "server_url": "http://192.168.1.201",
  "refresh_interval_secs": 30,
  "notifications_enabled": true,
  "start_minimized": false
}
```

`server_url` is the base URL. The extension always fetches:

```text
<server_url>/measures/current
```

The preferences window accepts bare hosts such as `192.168.1.201`, normalizes
them to HTTP, strips path/query/fragment, and stores the normalized base URL.

This extension has no GSettings schema on purpose: every setting lives in the
shared JSON file so both applications stay in sync. That is why there is no
`schemas/` directory and no `glib-compile-schemas` build step.

Field behavior:

- `refresh_interval_secs` defaults to 30 and is silently **clamped** to 5-3600,
  never rejected — a hand-edited out-of-range value still yields a working
  extension.
- `notifications_enabled` defaults to true.
- `start_minimized` is meaningless for a Shell extension and exists only so
  saving from here does not destroy `airgradient-desktop`'s setting.

### Notification Behavior

Notifications are deliberately hard to trigger, because an air-quality alert
that cries wolf gets muted and then misses the reading that mattered:

- A condition must hold for **two consecutive readings** before it notifies, so
  a single sensor spike stays quiet.
- Once notified, that condition stays quiet for **20 minutes** unless it gets
  worse, in which case the escalation notifies immediately.
- When a condition clears, its cooldown is dropped, so a later spike alerts
  again straight away.
- A fetch that takes longer than **8 seconds** counts as a failure, and **three
  consecutive failures** (~90 seconds at the default interval) report the device
  as unreachable.

## Code Layout

- `extension.js`: Shell lifecycle and orchestration.
- `airgradientSensors.js`: payload parsing, thresholds, AQI fallback, trends.
- `airgradientAlerts.js`: notification policy and cooldown state.
- `airgradientPresentation.js`: popup view models and metric definitions.
- `airgradientHttpClient.js`: Soup/Gio HTTP adapter.
- `desktopConfig.js`: shared config shape, URL/interval rules, endpoint path
  (pure JavaScript, no GNOME imports).
- `desktopConfigStore.js`: GLib-backed reading and writing of that config file.
- `desktopConfigMonitor.js`: shared config file watcher.
- `airgradientPopup.js`: GNOME Shell popup and panel icon widgets.
- `prefs.js`: libadwaita preferences window for the shared config.

## Development

Install JavaScript tooling:

```sh
npm install
```

Run the smoke tests:

```sh
npm run smoke
```

They run under plain Node, with no GNOME Shell session required:

- `tests/sensors-smoke.mjs` - payload parsing, thresholds, trends, alert policy.
- `tests/config-smoke.mjs` - config normalization and config-path rules.
- `tests/presentation-smoke.mjs` - popup view models.

Run the full repo check:

```sh
npm run check
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for module boundaries,
dependency direction, and the testing strategy.

Format code:

```sh
npm run format
```

Pack a distributable extension bundle:

```sh
npm run pack
```

## CI/CD

GitHub Actions runs `npm run check` for branch pushes and pull requests.

Releases are published by the `Release` workflow. Push a version tag:

```sh
git tag v1.0.0
git push origin v1.0.0
```

Or run the workflow manually from GitHub Actions and provide a version such as
`1.0.0` or `v1.0.0`. The workflow validates the extension, packs it, creates the
tag for manual runs if needed, and uploads the extension zip to a GitHub Release.

### Publishing to extensions.gnome.org

GNOME does not offer an official API for automated uploads, and every release
still goes through manual review by GNOME staff regardless of how it's
submitted. To publish a new version there, download the
`airgradient@worxbend.dev.shell-extension.zip` asset from the GitHub Release
and upload it by hand at https://extensions.gnome.org/upload/. This
deliberately keeps GNOME account credentials out of CI.

Install the bundle for the current user:

```sh
npm run install:local
```

Start a nested GNOME Shell development session:

```sh
npm run dev:shell
```

Inside the nested session, enable the extension:

```sh
gnome-extensions enable airgradient@worxbend.dev
```

Open preferences:

```sh
npm run prefs
```

Watch preferences logs:

```sh
journalctl -f -o cat /usr/bin/gjs
```

## Troubleshooting

| Symptom                              | Likely cause                                                                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Panel icon has no color              | No successful fetch yet, or `server_url` is unset or wrong. Re-run the `curl` check above.                                                |
| Popup shows "Fetch failed"           | The device did not answer within the 8-second request timeout, or returned a non-2xx status.                                              |
| "Device is unreachable" notification | Three consecutive failed fetches. Check the device is powered on and on the same network.                                                 |
| Extension not listed at all          | The running Shell version is outside `shell-version` in `metadata.json`.                                                                  |
| Settings saved but nothing changed   | The config file is watched, not polled; check the path in the preferences window's "Shared Configuration" group is the one being written. |

Watch shell logs while debugging:

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```

## GNOME References

- https://gjs.guide/extensions/development/creating.html
- https://gjs.guide/extensions/development/preferences.html
- https://gjs.guide/extensions/development/targeting-older-gnome.html
- https://release.gnome.org/50/developers/
