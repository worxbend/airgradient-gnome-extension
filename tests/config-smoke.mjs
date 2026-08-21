// Covers the pure half of the shared-config module. The file-writing half
// lives in desktopConfigStore.js, which imports GLib and therefore cannot run
// here; this suite round-trips through node:fs instead to prove the on-disk
// JSON shape is what the desktop application expects.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
    DEFAULT_REFRESH_INTERVAL_SECS,
    MAX_REFRESH_INTERVAL_SECS,
    MIN_REFRESH_INTERVAL_SECS,
    configPathFrom,
    configsEqual,
    defaultConfig,
    endpointForServerUrl,
    normalizeRefreshInterval,
    normalizeServerUrl,
    normalizedConfig,
} from "../desktopConfig.js";

assert.equal(DEFAULT_REFRESH_INTERVAL_SECS, 30);
assert.equal(MIN_REFRESH_INTERVAL_SECS, 5);
assert.equal(MAX_REFRESH_INTERVAL_SECS, 3600);

assert.deepEqual(defaultConfig(), {
    server_url: null,
    refresh_interval_secs: 30,
    notifications_enabled: true,
    start_minimized: false,
});

// Config-path precedence: XDG_CONFIG_HOME wins, HOME/.config is the fallback
// most users actually hit, and "." is the last resort when neither is set.
assert.equal(
    configPathFrom("/tmp/xdg", "/home/u"),
    "/tmp/xdg/airgradient-desktop/config.json",
);
assert.equal(
    configPathFrom(null, "/home/u"),
    "/home/u/.config/airgradient-desktop/config.json",
);
assert.equal(configPathFrom("", ""), "airgradient-desktop/config.json");

assert.equal(normalizeServerUrl(""), null);
assert.equal(normalizeServerUrl("192.168.1.201"), "http://192.168.1.201");
assert.equal(
    normalizeServerUrl("HTTP://airgradient.local"),
    "http://airgradient.local",
);
assert.equal(
    normalizeServerUrl("http://airgradient.local///"),
    "http://airgradient.local",
);
assert.equal(
    normalizeServerUrl(
        " https://airgradient.local:8443/measures/current?x=1#readings ",
    ),
    "https://airgradient.local:8443",
);
assert.equal(normalizeServerUrl("ftp://airgradient.local"), null);
assert.equal(normalizeServerUrl("http://"), null);
assert.equal(normalizeServerUrl("http://air gradient.local"), null);

assert.equal(
    endpointForServerUrl("http://192.168.1.201/"),
    "http://192.168.1.201/measures/current",
);

// Out-of-range intervals are clamped, not rejected: a hand-edited config
// should still produce a working extension.
assert.equal(normalizeRefreshInterval(null), 30);
assert.equal(normalizeRefreshInterval("not a number"), 30);
assert.equal(normalizeRefreshInterval(1), 5);
assert.equal(normalizeRefreshInterval(9000), 3600);
assert.equal(normalizeRefreshInterval(12.4), 12);

assert.equal(configsEqual(defaultConfig(), defaultConfig()), true);
assert.equal(
    configsEqual(defaultConfig(), {
        ...defaultConfig(),
        server_url: "http://a",
    }),
    false,
);

// Unknown fields are dropped and missing ones are defaulted, so consumers
// never have to handle a partially populated config.
assert.deepEqual(
    normalizedConfig({
        server_url: "airgradient.local/measures/current",
        refresh_interval_secs: 2,
        notifications_enabled: false,
        start_minimized: true,
        ignored: "field",
    }),
    {
        server_url: "http://airgradient.local",
        refresh_interval_secs: 5,
        notifications_enabled: false,
        start_minimized: true,
    },
);

// A malformed file must degrade to defaults rather than throwing at startup.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "airgradient-config-"));

try {
    const configPath = configPathFrom(tempDir, null);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });

    const written = normalizedConfig({
        server_url: "192.168.1.201",
        refresh_interval_secs: 45,
    });
    fs.writeFileSync(configPath, `${JSON.stringify(written, null, 2)}\n`);
    assert.deepEqual(
        normalizedConfig(JSON.parse(fs.readFileSync(configPath, "utf8"))),
        written,
    );

    fs.writeFileSync(configPath, "{ broken");
    assert.throws(() => JSON.parse(fs.readFileSync(configPath, "utf8")));
    assert.deepEqual(normalizedConfig(undefined), defaultConfig());
} finally {
    fs.rmSync(tempDir, { force: true, recursive: true });
}

console.log("config smoke tests passed");
