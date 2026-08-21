// GJS-only file access for the shared `airgradient-desktop` config.
//
// This is the outer half of the config module pair: it reads the environment
// and the filesystem through GLib, while `desktopConfig.js` holds the pure
// rules. The split exists so the normalization logic stays testable under
// plain Node — GNOME Shell 45+ extensions may not use the legacy
// `imports.gi` global that a single dual-runtime file would require.
import GLib from "gi://GLib";

import {
    configDirPathFrom,
    configPathFrom,
    defaultConfig,
    normalizedConfig,
} from "./desktopConfig.js";

function configDirPath() {
    return configDirPathFrom(
        GLib.getenv("XDG_CONFIG_HOME"),
        GLib.getenv("HOME"),
    );
}

/** Absolute path of the JSON file shared with the desktop application. */
export function getConfigPath() {
    return configPathFrom(GLib.getenv("XDG_CONFIG_HOME"), GLib.getenv("HOME"));
}

/**
 * Reads and normalizes the shared config, falling back to defaults.
 *
 * A missing file is the normal first-run case and stays silent. A file that
 * exists but cannot be parsed is logged once: without that, a half-written or
 * hand-edited config silently blanks the user's server URL and the next save
 * from the preferences window overwrites it.
 */
export function readDesktopConfig() {
    const path = getConfigPath();
    let raw;

    try {
        const [, contents] = GLib.file_get_contents(path);
        raw = new TextDecoder().decode(contents);
    } catch {
        return defaultConfig();
    }

    try {
        return normalizedConfig(JSON.parse(raw));
    } catch (error) {
        console.warn(
            `AirGradient: ignoring malformed config at ${path}: ${error.message}`,
        );
        return defaultConfig();
    }
}

/**
 * Normalizes, writes, and returns the stored config. The returned value is what
 * actually landed on disk, so callers should display that rather than the input
 * they supplied.
 */
export function writeDesktopConfig(config) {
    const nextConfig = normalizedConfig(config);

    // 0o700: the file may contain a private LAN address; keep it user-only.
    GLib.mkdir_with_parents(configDirPath(), 0o700);
    GLib.file_set_contents(
        getConfigPath(),
        `${JSON.stringify(nextConfig, null, 2)}\n`,
    );

    return nextConfig;
}
