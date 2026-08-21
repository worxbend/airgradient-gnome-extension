# Architecture

This extension follows a small Clean Architecture split. GNOME Shell is treated
as an outer framework adapter, not the center of the design.

## Dependency Direction

Arrows point from a module to the modules it imports. Nothing points back.

```text
extension.js
├── airgradientHttpClient.js ──── airgradientSensors.js
│                            └─── desktopConfig.js
├── airgradientPopup.js ───────── airgradientPresentation.js ── airgradientSensors.js
├── airgradientAlerts.js ──────── airgradientSensors.js
├── desktopConfigStore.js ─────── desktopConfig.js
└── desktopConfigMonitor.js ───── desktopConfigStore.js
```

`extension.js` never imports the presentation module and touches
`airgradientSensors.js` only for the panel-icon status. It hands the raw config
to `AirGradientHttpClient` and hands the parsed snapshot it gets back to
`AirGradientPopup` and `AlertMonitor`, so no domain rule has to be repeated in
the composition root.

The innermost modules are plain JavaScript and have no GNOME Shell imports:

- `airgradientSensors.js` owns domain behavior: payload parsing, thresholds,
  AQI fallback, and trends.
- `airgradientAlerts.js` owns notification policy: consecutive bad readings,
  cooldown, severity escalation, and offline alerts.
- `airgradientPresentation.js` turns snapshots into display view models:
  labels, colors, AQI copy, and the metric definitions table.
- `desktopConfig.js` owns the shared config shape, URL and interval
  normalization, the device endpoint path, and the config-path rules.

Outer adapter modules depend on GNOME APIs:

- `desktopConfigStore.js` reads the environment and the config file through
  GLib.
- `airgradientHttpClient.js` wraps Soup/Gio HTTP fetches and maps responses into
  parsed snapshots.
- `desktopConfigMonitor.js` wraps `Gio.FileMonitor` for shared config changes.
- `airgradientPopup.js` renders Shell `St` and `PopupMenu` widgets from view
  models.
- `extension.js` owns lifecycle orchestration: timers, refresh flow, config
  reloads, alert dispatch, and Shell enable/disable.

## Why The Config Module Is Split In Two

`desktopConfig.js` (pure) and `desktopConfigStore.js` (GJS) are two halves of
one concern. The pure half holds every rule — what a valid `server_url` looks
like, how an out-of-range interval is clamped, where the config file lives given
`XDG_CONFIG_HOME` and `HOME` — and takes the environment as function arguments
rather than reading it. The GJS half is the only place that calls
`GLib.getenv` and touches the filesystem.

The split exists so `tests/config-smoke.mjs` can exercise the rules under plain
Node with no GNOME Shell running. A single dual-runtime file would have to
detect GJS through the legacy `globalThis.imports` global, which GNOME Shell 45+
forbids and extensions.gnome.org reviewers reject.

## Request Lifecycle

`extension.js` holds at most one in-flight fetch as
`this._pendingRequest = { id, cancellable }`, or `null` when idle:

1. A refresh cancels any pending request, then stores a new one with an
   incremented serial `id`.
2. The HTTP callback compares its `id` against the pending one and drops the
   result if it does not match, so a slow reply can never overwrite a newer one.
3. A cancelled request reports `(null, null)` rather than an error — it is an
   expected outcome, not something to tell the user about.

`destroy()` cancels the pending request, removes the refresh timer, stops the
file monitor, and aborts the Soup session. GNOME requires an extension to leave
nothing behind, because it may be disabled and re-enabled repeatedly within one
session.

## Shared Config Contract

The extension deliberately uses the same JSON file as `airgradient-desktop`
rather than its own GSettings schema, so a URL typed in either application takes
effect in both:

```text
$XDG_CONFIG_HOME/airgradient-desktop/config.json
```

Fallback:

```text
$HOME/.config/airgradient-desktop/config.json
```

The stable JSON shape is:

```json
{
  "server_url": "http://192.168.1.201",
  "refresh_interval_secs": 30,
  "notifications_enabled": true,
  "start_minimized": false
}
```

`start_minimized` is preserved for compatibility even though a Shell extension
does not use it — dropping it would destroy the desktop app's setting whenever
the preferences window saves.

## Testing Strategy

Fast smoke tests cover the inner layers, and run under plain Node:

- `tests/sensors-smoke.mjs` verifies parsing, thresholds, trends, and alert
  policy.
- `tests/config-smoke.mjs` verifies config normalization and path rules.
- `tests/presentation-smoke.mjs` verifies view-model output for popup rendering.

The GNOME Shell adapter is validated by:

- `eslint` and `tsc` (with `@girs/gnome-shell` types) over the adapter modules.
- `gnome-extensions pack` to verify installable bundle composition.
- Manual nested Shell testing through `npm run dev:shell`.

Adapters are kept thin precisely because this is the layer that automated tests
cannot reach: any logic worth testing belongs in an inner module.
